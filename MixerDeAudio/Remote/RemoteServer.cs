using System;
using System.Collections.Generic;
using System.Linq;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.UI.Dispatching;
using MixerDeAudio.Audio;
using MixerDeAudio.Interop;
using MixerDeAudio.Pc;
using MixerDeAudio.Services;

namespace MixerDeAudio.Remote;

/// <summary>
/// Servidor HTTP/1.1 próprio e pequeno (Fase 6, D5 a D7, D10): um <see cref="TcpListener"/> em <c>0.0.0.0:8750</c> (ou
/// em <c>127.0.0.1</c> com <c>--celular-local</c>), sem ASP.NET e sem HttpListener (que pede administrador para escutar na
/// rede). Uma requisição por conexão com <c>Connection: close</c>; só o <c>/ws</c> e o <c>/tela/ws</c> viram WebSocket. Ligado e parado, fica
/// num <c>AcceptTcpClientAsync</c>, sem timer. A rede roda no pool de threads; o que mexe no áudio ou na configuração é
/// enfileirado na thread da tela.
/// </summary>
internal sealed class RemoteServer : IDisposable
{
    public const int FirstPort = RemoteRules.FirstPort;
    public const int LastPort = RemoteRules.LastPort;
    private static readonly TimeSpan PortWait = TimeSpan.FromSeconds(1); // espaço entre tentativas na porta salva (D12)
    private const int PortAttempts = 60; // 60 tentativas, uma por segundo: até 60 s (depois de ligar o PC a porta pode demorar a soltar)
    private static readonly TimeSpan ReclaimEvery = TimeSpan.FromSeconds(15); // numa porta provisória, volta à fixa assim que ela liberar
    private const int MaxOpenRequests = 32;
    private const string NewPageResource = "MixerDeAudio.Web/app/index.html";
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> AssetETags = new(); // D5/D21: só o ETag fica na memória
    private static readonly TimeSpan HeadTimeout = TimeSpan.FromSeconds(10);

    private readonly AudioHub _hub;
    private readonly SettingsStore _settings;
    private readonly DispatcherQueue _ui;
    private readonly bool _localOnly;
    private readonly PairingLimiter _limiter = new();
    private readonly PairingWindow _window = new(); // Fase 16, D3
    private readonly IpRequestCounter _openByIp = new(); // Fase 16, D7
    // Fase 16, D5 e 16b: criado só quando o servidor liga e descartado no Stop (desligado, o recurso não lê redes nem assina
    // eventos). Nulo também com --celular-local: só escuta o loopback.
    private volatile AllowedNetworks? _networks;
    private readonly Func<string, Task<bool>>? _confirm; // Fase 16, D4: pergunta no PC (thread da tela); a resposta volta por Task
    private int _pairing; // 1 enquanto um pareamento espera a confirmação no PC (D4)
    private long _lastHostLog;
    private readonly object _gate = new();
    private readonly List<RemoteSession> _sessions = new();
    private TcpListener? _listener;
    private CancellationTokenSource? _cts;
    private bool _busy;
    private bool _starting; // esperando a porta salva ficar livre (D12)
    private CancellationTokenSource? _startCts;
    private int _openRequests;
    private int _connections;
    private int _nextNumber;
    private int _screenBusy; // 1 enquanto há um canal /tela/ws aberto (Fase 10, D1: no máximo um por vez)

    /// <param name="localOnly"><c>--celular-local</c>: escuta só em 127.0.0.1 e liga os atalhos de teste da D8 (confirmação automática,
    /// janela de pareamento sempre aberta, código que não muda). Sem ele nada disso vale.</param>
    /// <param name="confirmPairing">Pergunta ao usuário no PC (recebe o nome do celular; <c>true</c> = permitiu). Chamada na thread da tela.</param>
    public RemoteServer(AudioHub hub, SettingsStore settings, DispatcherQueue ui, bool localOnly, Func<string, Task<bool>>? confirmPairing = null)
    {
        _hub = hub;
        _settings = settings;
        _ui = ui;
        _localOnly = localOnly;
        _confirm = confirmPairing;
    }

    private void OnNetworksChanged() => NetworksChanged?.Invoke();

    /// <summary>Descarta a leitura de redes (solta o evento do Windows). Chamado no <c>Stop</c>.</summary>
    private void DisposeNetworks()
    {
        var networks = _networks;
        _networks = null;
        if (networks is null) return;
        networks.Changed -= OnNetworksChanged;
        networks.Dispose();
    }

    /// <summary>Os IPs permitidos mudaram (rede nova, categoria mudou). Thread qualquer.</summary>
    public event Action? NetworksChanged;

    /// <summary>O código mudou (bloqueio ou pareamento aceito). Thread qualquer.</summary>
    public event Action? PairingChanged;

    /// <summary>IPs do PC por onde o celular pode chegar (D5); com <c>--celular-local</c>, só o loopback.</summary>
    public IReadOnlyList<IPAddress> AllowedAddresses =>
        _localOnly ? new[] { IPAddress.Loopback } : _networks?.Addresses ?? Array.Empty<IPAddress>();

    /// <summary>Sem rede permitida (Pública ou sem rede): o celular fica desligado (D5). Falso com o servidor parado.</summary>
    public bool NoAllowedNetwork => _networks is { } networks && networks.None;

    /// <summary>O pareamento está fechado pelo bloqueio global até as Configurações serem abertas de novo (D2).</summary>
    public bool PairingLocked => _limiter.GlobalLocked;

    /// <summary>As Configurações mostram a seção do celular: abre a janela de pareamento e reabre o que o bloqueio global fechou (D2, D3).</summary>
    public void OpenPairing()
    {
        _window.Open();
        _limiter.ReopenGlobal();
        _networks?.Refresh();
        PurgeExpired(); // Fase 16, D11: a validade também é lida ao abrir as Configurações
    }

    /// <summary>A seção sumiu: o pareamento ainda vale por 2 min (D3).</summary>
    public void ClosePairing() => _window.Close();

    public bool IsRunning => _listener is not null;
    /// <summary>Esperando a porta salva ficar livre (D12).</summary>
    public bool IsStarting => _starting;

    /// <summary>Porta em que está escutando; 0 se parado.</summary>
    public int Port { get; private set; }

    /// <summary>Celulares conectados agora.</summary>
    public int ConnectionCount => Volatile.Read(ref _connections);

    /// <summary>A quantidade de celulares conectados mudou (thread qualquer).</summary>
    public event Action? ConnectionsChanged;

    /// <summary>Um celular novo foi pareado, com o nome (Fase 16, D10). Thread qualquer.</summary>
    public event Action<string>? PhonePaired;

    /// <summary>Um celular conectou, com o nome (Fase 16, D10). Thread qualquer.</summary>
    public event Action<string>? PhoneConnected;

    /// <summary>A tela do PC começou (<c>true</c>) ou parou (<c>false</c>) de ser transmitida (Fase 16, D10). Thread qualquer.</summary>
    public event Action<bool>? ScreenSharingChanged;

    /// <summary>O servidor terminou de ligar (ou desistiu) depois de esperar pela porta (D12). Thread da tela.</summary>
    public event Action? StateChanged;

    /// <summary>Liga ou desliga conforme <c>CelularLigado</c> na configuração (D10). Thread da tela.</summary>
    public void Apply()
    {
        if (_busy) return;
        var want = _settings.Current.CelularLigado;
        if (want && !IsRunning && !_starting) Start();
        else if (!want && (IsRunning || _starting)) Stop();
    }

    private void Start()
    {
        _busy = true;
        try
        {
            // O código nasce na primeira vez que o recurso é ligado (D11)
            if (_settings.Current.CodigoCelular is null)
                _settings.Update(s => s with { CodigoCelular = RemoteRules.NewCode() });

            // D12: a porta salva primeiro. Se estiver ocupada (TIME_WAIT de um fechamento recente), espera até 10 s
            // sem travar a tela e só então passa às outras da faixa.
            var order = RemoteRules.PortOrder(RemoteRules.FirstPort); // porta fixa: a salva só vale para arquivos antigos, nunca é trocada
            if (TryBind(order[0])) return;
            _starting = true;
            _startCts = new CancellationTokenSource();
            _ = StartRetryAsync(order, _startCts.Token);
        }
        catch (Exception ex)
        {
            Log.Write($"ERRO celular: {ex.Message}");
        }
        finally
        {
            _busy = false;
        }
    }

    private bool TryBind(int port)
    {
        var address = _localOnly ? IPAddress.Loopback : IPAddress.Any;
        var listener = new TcpListener(address, port) { ExclusiveAddressUse = true };
        try
        {
            listener.Start(16);
        }
        catch (SocketException)
        {
            listener.Dispose();
            return false; // porta ocupada
        }
        if (!_localOnly && _networks is null)
        {
            var networks = new AllowedNetworks();
            networks.Changed += OnNetworksChanged;
            _networks = networks;
        }
        _listener = listener;
        Port = port;
        _cts = new CancellationTokenSource();
        Log.Write($"celular: servidor ligado em {address}:{port}");
        _ = AcceptLoopAsync(listener, _cts.Token);
        return true;
    }

    /// <summary>Continua na thread da tela (sem ConfigureAwait): tentativas 2 a 10 na porta salva, depois o resto da faixa.</summary>
    private async Task StartRetryAsync(IReadOnlyList<int> order, CancellationToken ct)
    {
        try
        {
            Log.Write($"celular: porta {order[0]} ocupada, tentando por ate {PortAttempts} s");
            for (var i = 1; i < PortAttempts; i++)
            {
                await Task.Delay(PortWait, ct);
                if (TryBind(order[0])) return;
            }
            for (var i = 1; i < order.Count; i++)
                if (TryBind(order[i]))
                {
                    Log.Write($"celular: usando a porta provisoria {order[i]}; a fixa {order[0]} segue ocupada");
                    await ReclaimFixedAsync(order[0], ct);
                    return;
                }
            Log.Write($"ERRO celular: nenhuma porta livre de {FirstPort} a {LastPort}");
        }
        catch (OperationCanceledException) { }
        catch (Exception ex)
        {
            Log.Write($"ERRO celular: {ex.Message}");
        }
        finally
        {
            if (!ct.IsCancellationRequested)
            {
                _starting = false;
                _startCts?.Dispose();
                _startCts = null;
            }
            StateChanged?.Invoke();
        }
    }

    /// <summary>Numa porta provisória: a cada 15 s confere se a fixa liberou; se sim, passa para ela (os celulares reconectam sozinhos).</summary>
    private async Task ReclaimFixedAsync(int fixedPort, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && IsRunning && Port != fixedPort)
        {
            await Task.Delay(ReclaimEvery, ct);
            if (!IsRunning || Port == fixedPort) return;
            var address = _localOnly ? IPAddress.Loopback : IPAddress.Any;
            var probe = new TcpListener(address, fixedPort) { ExclusiveAddressUse = true };
            try { probe.Start(); probe.Stop(); }
            catch (SocketException) { continue; }
            var keep = _startCts; // Stop() cancelaria este laço; solta o token antes
            _startCts = null;
            _starting = false;
            Stop();
            _startCts = keep;
            if (TryBind(fixedPort)) { Log.Write($"celular: voltou para a porta fixa {fixedPort}"); StateChanged?.Invoke(); }
            else if (TryBind(RemoteRules.FirstPort + 1)) { }
            return;
        }
    }

    private void Stop()
    {
        _busy = true;
        try
        {
            if (_starting)
            {
                _starting = false;
                try { _startCts?.Cancel(); } catch (ObjectDisposedException) { }
                _startCts?.Dispose();
                _startCts = null;
            }
            var listener = _listener;
            _listener = null;
            Port = 0;
            try { _cts?.Cancel(); } catch (ObjectDisposedException) { }
            try { listener?.Stop(); } catch { }
            CloseAllSessions();
            _cts?.Dispose();
            _cts = null;
            DisposeNetworks();
            if (listener is not null) Log.Write("celular: servidor desligado");
        }
        finally
        {
            _busy = false;
        }
    }

    public void Dispose()
    {
        if (IsRunning || _starting) Stop();
        DisposeNetworks();
    }

    /// <summary>
    /// "Gerar novo código" (D7): troca o código, apaga todas as chaves e fecha os WebSockets abertos. Thread da tela.
    /// </summary>
    public void RegenerateCode()
    {
        _settings.Update(s => s with { CodigoCelular = RemoteRules.NewCode(), ChavesCelular = new List<PairedPhone>() });
        CloseAllSessions();
        Log.Write("celular: novo codigo gerado");
    }

    private void CloseAllSessions()
    {
        RemoteSession[] all;
        lock (_gate) all = _sessions.ToArray();
        foreach (var s in all) s.Close();
    }

    // ---- Rede ----

    private async Task AcceptLoopAsync(TcpListener listener, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            TcpClient client;
            try
            {
                client = await listener.AcceptTcpClientAsync(ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException) { return; }
            catch (ObjectDisposedException) { return; }
            catch (SocketException) when (ct.IsCancellationRequested) { return; }
            catch (Exception ex)
            {
                Log.Write($"ERRO celular: {ex.Message}");
                try { await Task.Delay(200, ct).ConfigureAwait(false); } catch (OperationCanceledException) { return; }
                continue;
            }
            _ = HandleAsync(client, ct);
        }
    }

    private async Task HandleAsync(TcpClient client, CancellationToken serverCt)
    {
        var counted = false;
        var ipKey = "";
        var perIp = false; // a vaga por IP vale só fora do loopback (a máquina do próprio usuário)
        void ReleaseSlot()
        {
            if (!counted) return;
            counted = false;
            Interlocked.Decrement(ref _openRequests);
            if (perIp) _openByIp.Leave(ipKey);
        }
        try
        {
            using (client)
            {
                // Só rede local (D7): o resto é recusado sem resposta
                var remote = (client.Client.RemoteEndPoint as IPEndPoint)?.Address;
                if (!RemoteRules.IsPrivateNetwork(remote)) return;
                // Fase 16, D5: só se o IP do PC que o celular alcançou for de uma interface permitida (o loopback sempre passa)
                if (!_localOnly && !NetworkRules.LocalAllowed((client.Client.LocalEndPoint as IPEndPoint)?.Address, AllowedAddresses)) return;
                ipKey = IpKey(remote);
                perIp = remote is not null && !IPAddress.IsLoopback(remote.IsIPv4MappedToIPv6 ? remote.MapToIPv4() : remote);
                // Fase 16, D7: no máximo 8 abertas por IP, além das 32 de todas juntas
                if (perIp && !_openByIp.TryEnter(ipKey)) return;
                if (Interlocked.Increment(ref _openRequests) > MaxOpenRequests)
                {
                    Interlocked.Decrement(ref _openRequests);
                    if (perIp) _openByIp.Leave(ipKey);
                    return;
                }
                counted = true;
                client.NoDelay = true;
                var stream = client.GetStream();

                HttpHead? head;
                byte[] body;
                using (var headCts = CancellationTokenSource.CreateLinkedTokenSource(serverCt))
                {
                    headCts.CancelAfter(HeadTimeout);
                    var read = await ReadRequestAsync(stream, headCts.Token).ConfigureAwait(false);
                    if (read.Status != 0)
                    {
                        if (read.Status > 0) await WriteAsync(stream, read.Status, "text/plain; charset=utf-8", Array.Empty<byte>(), null, headCts.Token).ConfigureAwait(false);
                        return;
                    }
                    head = read.Head!;
                    body = read.Body;
                }

                // Fase 16, D1: o Host tem que ser um IP permitido do PC, 127.0.0.1, localhost ou [::1], com a porta atual
                var host = head.Header("Host");
                if (!RemoteRules.HostAllowed(host, AllowedAddresses, Port))
                {
                    LogHostRefused(host);
                    using var refuse = CancellationTokenSource.CreateLinkedTokenSource(serverCt);
                    refuse.CancelAfter(HeadTimeout);
                    await WriteAsync(stream, 421, "text/plain; charset=utf-8", Array.Empty<byte>(), null, refuse.Token).ConfigureAwait(false);
                    return;
                }

                var path = head.Path;
                var q = path.IndexOf('?');
                if (q >= 0) path = path.Substring(0, q);

                if (path == "/ws")
                {
                    // O WebSocket vive além do tempo do cabeçalho e não conta como requisição aberta
                    ReleaseSlot();
                    await HandleWebSocketAsync(client, stream, head, serverCt).ConfigureAwait(false);
                    return;
                }

                if (path == "/tela/ws")
                {
                    // Fase 10, D1: o canal da imagem vive além do tempo do cabeçalho e não conta como requisição aberta
                    ReleaseSlot();
                    await HandleScreenSocketAsync(stream, head, serverCt).ConfigureAwait(false);
                    return;
                }

                if (RemoteRules.IsUpload(head))
                {
                    // Fase 9d, D26: o corpo é lido em blocos direto para o disco, com prazo de 30 s sem dados (não os 10 s da leitura comum)
                    await ServeUploadAsync(stream, head, q >= 0 ? head.Path.Substring(q + 1) : null, body, serverCt).ConfigureAwait(false);
                    return;
                }

                if (RemoteRules.IsPair(head))
                {
                    // Fase 16, D4: o /parear tem prazo próprio (corpo até 10 s e confirmação no PC até 65 s), não os 10 s comuns
                    await PairAsync(stream, head, body, remote, serverCt).ConfigureAwait(false);
                    return;
                }

                using var cts = CancellationTokenSource.CreateLinkedTokenSource(serverCt);
                cts.CancelAfter(HeadTimeout);
                var ct = cts.Token;
                if (head.Method == "GET" && path == "/")
                    await ServePageAsync(stream, host, ct).ConfigureAwait(false);
                else if (head.Method == "GET" && (path == "/novo" || path == "/novo/"))
                    // Fase 17, D1: o endereço da prévia segue funcionando (atalhos da Tela de Início); sem corpo
                    await WriteAsync(stream, 301, "text/plain; charset=utf-8", Array.Empty<byte>(), new[] { "Location: /" }, ct).ConfigureAwait(false);
                else if (head.Method == "GET" && (path.StartsWith("/app/", StringComparison.Ordinal) || path.StartsWith("/fontes/", StringComparison.Ordinal)))
                    await ServeAssetAsync(stream, head, path, ct).ConfigureAwait(false);
                else if (head.Method == "GET" && path == "/sessao")
                    // Fase 10b, D11: só diz se o cookie é de um celular pareado; não exige o celular conectado (sem 409)
                    await WriteAsync(stream, Authenticate(head) is null ? 401 : 204, "text/plain; charset=utf-8", Array.Empty<byte>(), null, ct).ConfigureAwait(false);
                else if (head.Method == "GET" && path.StartsWith("/icone/", StringComparison.Ordinal))
                    await ServeIconAsync(stream, head, path.Substring("/icone/".Length), ct).ConfigureAwait(false);
                else
                    await WriteAsync(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("nao encontrado"), null, ct).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) when (ex is IOException or SocketException or ObjectDisposedException or WebSocketException) { }
        catch (Exception ex)
        {
            Log.Write($"ERRO celular: {ex.Message}");
        }
        finally
        {
            ReleaseSlot();
        }
    }

    private static string IpKey(IPAddress? ip) =>
        ip is null ? "?" : (ip.IsIPv4MappedToIPv6 ? ip.MapToIPv4() : ip).ToString();

    /// <summary>Uma linha no log por 10 s no máximo, para um ataque de Host não encher o arquivo.</summary>
    private void LogHostRefused(string? host)
    {
        var now = Environment.TickCount64;
        var last = Interlocked.Read(ref _lastHostLog);
        if (last != 0 && now - last < 10_000) return;
        Interlocked.Exchange(ref _lastHostLog, now);
        var shown = host is null ? "(sem Host)" : (host.Length > 60 ? host.Substring(0, 60) : host);
        Log.Write($"celular: Host recusado (421): {shown}");
    }

    private readonly record struct RequestRead(int Status, HttpHead? Head, byte[] Body);

    /// <summary>
    /// Lê o cabeçalho (máx. 8 KB) e o corpo (máx. 1 KB). Status 0 = ok; positivo = responder com ele; negativo = só fechar.
    /// No <c>POST /arquivo</c> (D26) o corpo não é lido: <c>Body</c> traz só os bytes que já vieram junto do cabeçalho.
    /// </summary>
    private static async Task<RequestRead> ReadRequestAsync(NetworkStream stream, CancellationToken ct)
    {
        var buffer = new byte[RemoteRules.MaxHeadBytes];
        var total = 0;
        var end = -1;
        while (end < 0)
        {
            if (total == buffer.Length) return new RequestRead(431, null, Array.Empty<byte>());
            var n = await stream.ReadAsync(buffer.AsMemory(total), ct).ConfigureAwait(false);
            if (n == 0) return new RequestRead(-1, null, Array.Empty<byte>());
            total += n;
            end = RemoteRules.FindHeadEnd(buffer.AsSpan(0, total));
        }
        var head = RemoteRules.ParseHead(Encoding.Latin1.GetString(buffer, 0, end));
        if (head is null) return new RequestRead(400, null, Array.Empty<byte>());
        if (RemoteRules.IsUpload(head)) return new RequestRead(0, head, buffer.AsSpan(end, total - end).ToArray());
        var length = RemoteRules.BodyLength(head);
        if (length < 0) return new RequestRead(413, null, Array.Empty<byte>());
        // Fase 16, D2: o corpo do /parear só é lido depois de reservar a tentativa; aqui vão só os bytes que já vieram junto
        if (RemoteRules.IsPair(head)) return new RequestRead(0, head, buffer.AsSpan(end, Math.Min(length, total - end)).ToArray());
        var body = new byte[length];
        var have = Math.Min(length, total - end);
        Buffer.BlockCopy(buffer, end, body, 0, have);
        while (have < length)
        {
            var n = await stream.ReadAsync(body.AsMemory(have), ct).ConfigureAwait(false);
            if (n == 0) return new RequestRead(-1, null, Array.Empty<byte>());
            have += n;
        }
        return new RequestRead(0, head, body);
    }

    private static string Reason(int status) => status switch
    {
        101 => "Switching Protocols",
        200 => "OK",
        204 => "No Content",
        301 => "Moved Permanently",
        304 => "Not Modified",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        409 => "Conflict",
        411 => "Length Required",
        413 => "Payload Too Large",
        421 => "Misdirected Request",
        429 => "Too Many Requests",
        431 => "Request Header Fields Too Large",
        503 => "Service Unavailable",
        507 => "Insufficient Storage",
        _ => "Error",
    };

    private static async Task WriteAsync(NetworkStream stream, int status, string contentType, byte[] body, string[]? extraHeaders, CancellationToken ct, string cacheControl = "no-store")
    {
        var sb = new StringBuilder();
        sb.Append("HTTP/1.1 ").Append(status).Append(' ').Append(Reason(status)).Append("\r\n");
        if (status != 304) // D6: 304 sem Content-Type e sem Content-Length
        {
            sb.Append("Content-Type: ").Append(contentType).Append("\r\n");
            sb.Append("Content-Length: ").Append(body.Length).Append("\r\n");
        }
        sb.Append("Connection: close\r\n");
        sb.Append("Cache-Control: ").Append(cacheControl).Append("\r\n");
        sb.Append("X-Content-Type-Options: nosniff\r\n");
        sb.Append("Referrer-Policy: no-referrer\r\n");
        sb.Append("X-Frame-Options: DENY\r\n"); // Fase 16, D6
        if (extraHeaders is not null)
            foreach (var h in extraHeaders) sb.Append(h).Append("\r\n");
        sb.Append("\r\n");
        await stream.WriteAsync(Encoding.ASCII.GetBytes(sb.ToString()), ct).ConfigureAwait(false);
        if (body.Length > 0) await stream.WriteAsync(body, ct).ConfigureAwait(false);
        await stream.FlushAsync(ct).ConfigureAwait(false);
    }

    // ---- GET / (Fase 17, D1) ----

    private static async Task ServePageAsync(NetworkStream stream, string? host, CancellationToken ct)
    {
        var bytes = await ReadResourceAsync(NewPageResource, ct).ConfigureAwait(false);
        if (bytes is null)
        {
            await WriteAsync(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("pagina indisponivel"), null, ct).ConfigureAwait(false);
            return;
        }
        await WriteAsync(stream, 200, "text/html; charset=utf-8", bytes, CspHeader(host), ct).ConfigureAwait(false);
    }

    /// <summary>Cabeçalho da política de conteúdo das páginas (Fase 16, D6), com o Host já validado.</summary>
    private static string[] CspHeader(string? host) => new[] { "Content-Security-Policy: " + RemoteRules.BuildCsp(host?.Trim()) };

    // ---- GET /app/* e /fontes/* (Fase 14, D1, D5, D6) ----

    private static async Task ServeAssetAsync(NetworkStream stream, HttpHead head, string path, CancellationToken ct)
    {
        var asset = WebAssets.Resolve(path);
        var bytes = asset is null ? null : await ReadResourceAsync(asset.Resource, ct).ConfigureAwait(false);
        if (asset is null || bytes is null)
        {
            await WriteAsync(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("nao encontrado"), null, ct).ConfigureAwait(false);
            return;
        }
        if (!AssetETags.TryGetValue(asset.Resource, out var etag))
        {
            etag = WebAssets.ETagFor(bytes);
            AssetETags[asset.Resource] = etag;
        }
        var extra = new[] { "ETag: " + etag };
        if (asset.CacheControl == WebAssets.NoCache && WebAssets.IfNoneMatchMatches(head.Header("If-None-Match"), etag))
        {
            await WriteAsync(stream, 304, asset.ContentType, Array.Empty<byte>(), extra, ct, asset.CacheControl).ConfigureAwait(false);
            return;
        }
        await WriteAsync(stream, 200, asset.ContentType, bytes, extra, ct, asset.CacheControl).ConfigureAwait(false);
    }

    private static async Task<byte[]?> ReadResourceAsync(string name, CancellationToken ct)
    {
        using var res = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
        if (res is null) return null;
        using var ms = new MemoryStream();
        await res.CopyToAsync(ms, ct).ConfigureAwait(false);
        return ms.ToArray();
    }

    // ---- POST /parear (D6, D7; Fase 16, D2 a D4) ----

    private static readonly TimeSpan PairConfirmTimeout = TimeSpan.FromSeconds(65);
    private const int PairPromptSeconds = 60;

    /// <summary>
    /// Ordem (Fase 16): Origin; um pedido por vez (409 "ocupado"); janela de pareamento (403 "fechado"); reserva atômica da
    /// tentativa por IP e global (429 "bloqueado"); SÓ ENTÃO lê o corpo (até 10 s); código errado (401); confirmação no PC
    /// por até 60 s, com prazo de 65 s (403 "recusado"). Aceito: o código muda. Com <c>--celular-local</c> a confirmação é
    /// automática, a janela fica sempre aberta e o código não muda (D8).
    /// </summary>
    private async Task PairAsync(NetworkStream stream, HttpHead head, byte[] prefetched, IPAddress? remote, CancellationToken serverCt)
    {
        const string json = "application/json; charset=utf-8";

        async Task Reply(int status, string text, string[]? extra = null)
        {
            using var rc = CancellationTokenSource.CreateLinkedTokenSource(serverCt);
            rc.CancelAfter(HeadTimeout);
            await WriteAsync(stream, status, json, Encoding.UTF8.GetBytes(text), extra, rc.Token).ConfigureAwait(false);
        }

        // Recusa antes de ler o corpo: responde e descarta o corpo (até 1 KB), senão o fechamento com bytes não lidos vira RST
        // e o celular perde a resposta
        async Task Refuse(int status, string text, string[]? extra = null)
        {
            await Reply(status, text, extra).ConfigureAwait(false);
            await DrainAsync(stream, RemoteRules.BodyLength(head) - prefetched.Length, serverCt).ConfigureAwait(false);
        }

        // A origem da página (quando o navegador a informa) tem que ser o próprio servidor
        var origin = head.Header("Origin");
        if (origin is not null && !RemoteRules.OriginMatchesHost(origin, head.Header("Host")))
        {
            await Refuse(403, "{\"ok\":false}").ConfigureAwait(false);
            return;
        }
        if (Volatile.Read(ref _pairing) != 0)
        {
            await Refuse(409, "{\"ok\":false,\"motivo\":\"ocupado\"}").ConfigureAwait(false);
            return;
        }
        if (!_localOnly && !_window.IsOpen)
        {
            await Refuse(403, "{\"ok\":false,\"motivo\":\"fechado\"}").ConfigureAwait(false);
            return;
        }

        var ip = IpKey(remote);
        var ticket = _limiter.TryBegin(ip); // D2: a tentativa é reservada ANTES de ler o corpo
        if (ticket.Gate != PairingGate.Allowed)
        {
            var extra = ticket.Gate == PairingGate.IpBlocked ? new[] { "Retry-After: " + Math.Max(1, ticket.RetryAfterSeconds) } : null;
            await Refuse(429, "{\"ok\":false,\"bloqueado\":true,\"motivo\":\"bloqueado\"}", extra).ConfigureAwait(false);
            return;
        }
        if (ticket.StartedBlock)
        {
            if (ticket.BlockSeconds > 0) Log.Write($"celular: pareamento bloqueado por {ticket.BlockSeconds} s");
            if (_limiter.GlobalLocked) Log.Write("celular: pareamento fechado (tentativas demais); abre ao abrir as Configuracoes");
            if (!_localOnly) await RotateCodeAsync("bloqueio").ConfigureAwait(false);
            else PairingChanged?.Invoke();
        }

        byte[]? body;
        using (var bodyCts = CancellationTokenSource.CreateLinkedTokenSource(serverCt))
        {
            bodyCts.CancelAfter(HeadTimeout);
            body = await ReadBodyAsync(stream, prefetched, RemoteRules.BodyLength(head), bodyCts.Token).ConfigureAwait(false);
        }
        if (body is null) return;

        string? given = null;
        try
        {
            using var doc = JsonDocument.Parse(body);
            if (doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("codigo", out var c) && c.ValueKind == JsonValueKind.String)
                given = c.GetString();
        }
        catch (JsonException) { }
        if (given is null)
        {
            await Reply(400, "{\"ok\":false}").ConfigureAwait(false);
            return;
        }

        if (!RemoteRules.CodeMatches(_settings.Current.CodigoCelular, given))
        {
            Log.Write($"celular: codigo errado de {remote}");
            await Reply(401, "{\"ok\":false}").ConfigureAwait(false);
            return;
        }

        // Fase 16, D11: o limite de celulares é conferido antes de perguntar no PC (os expirados já não contam)
        if (PhoneListRules.LimitReached(_settings.Current.ChavesCelular, DateTime.UtcNow))
        {
            _limiter.RegisterSuccess(ip);
            Log.Write("celular: pareamento recusado (limite de celulares)");
            await Reply(403, "{\"ok\":false,\"motivo\":\"limite\"}").ConfigureAwait(false);
            return;
        }

        // D4: um pedido por vez
        if (Interlocked.CompareExchange(ref _pairing, 1, 0) != 0)
        {
            await Reply(409, "{\"ok\":false,\"motivo\":\"ocupado\"}").ConfigureAwait(false);
            return;
        }
        var name = RemoteRules.PhoneName(head.Header("User-Agent"));
        try
        {
            bool allowed;
            if (_localOnly) allowed = true; // D8: só com --celular-local
            else if (_confirm is null) allowed = false;
            else
            {
                var confirm = _confirm;
                using var pairCts = CancellationTokenSource.CreateLinkedTokenSource(serverCt);
                pairCts.CancelAfter(PairConfirmTimeout);
                try
                {
                    var asked = await OnUi(() => confirm(name)).ConfigureAwait(false);
                    allowed = await asked.WaitAsync(pairCts.Token).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (!serverCt.IsCancellationRequested)
                {
                    allowed = false; // sem resposta no prazo
                }
            }
            if (!allowed)
            {
                Log.Write($"celular: pareamento recusado no PC ({name})");
                await Reply(403, "{\"ok\":false,\"motivo\":\"recusado\"}").ConfigureAwait(false);
                return;
            }

            _limiter.RegisterSuccess(ip);
            var key = RemoteRules.NewKey();
            var phone = new PairedPhone { Hash = RemoteRules.HashKey(key), Nome = name, UltimoUso = DateTime.UtcNow };
            await OnUi(() =>
            {
                // D4: depois de cada pareamento aceito o código muda (no modo de teste não, os roteiros pareiam várias vezes)
                _settings.Update(s => s with
                {
                    ChavesCelular = new List<PairedPhone>(PhoneListRules.RemoveExpired(s.ChavesCelular, DateTime.UtcNow, out _)) { phone },
                    CodigoCelular = _localOnly ? s.CodigoCelular : RemoteRules.NewCode(),
                });
                return true;
            }).ConfigureAwait(false);
            Log.Write($"celular: pareado ({name})");
            PairingChanged?.Invoke();
            PhonePaired?.Invoke(name);
            var cookie = $"Set-Cookie: {RemoteRules.CookieName}={key}; Max-Age=31536000; SameSite=Strict; Path=/; HttpOnly";
            await Reply(200, "{\"ok\":true}", new[] { cookie }).ConfigureAwait(false);
        }
        finally
        {
            Volatile.Write(ref _pairing, 0);
        }
    }

    /// <summary>Troca só o código (as chaves ficam) e avisa as Configurações. Qualquer thread.</summary>
    private async Task RotateCodeAsync(string why)
    {
        await OnUi(() =>
        {
            _settings.Update(s => s with { CodigoCelular = RemoteRules.NewCode() });
            return true;
        }).ConfigureAwait(false);
        Log.Write($"celular: codigo trocado ({why})");
        PairingChanged?.Invoke();
    }

    /// <summary>Corpo de <paramref name="length"/> bytes: os que já vieram junto do cabeçalho e o resto da conexão. Nulo se a conexão fechar antes.</summary>
    private static async Task<byte[]?> ReadBodyAsync(NetworkStream stream, byte[] prefetched, int length, CancellationToken ct)
    {
        var body = new byte[Math.Max(0, length)];
        var have = Math.Min(body.Length, prefetched.Length);
        Buffer.BlockCopy(prefetched, 0, body, 0, have);
        while (have < body.Length)
        {
            var n = await stream.ReadAsync(body.AsMemory(have), ct).ConfigureAwait(false);
            if (n == 0) return null;
            have += n;
        }
        return body;
    }

    /// <summary>O celular dono do cookie <c>mx</c>, se a chave for válida (compara o SHA-256 com o do config.json).</summary>
    private PairedPhone? Authenticate(HttpHead head)
    {
        var cookie = RemoteRules.GetCookie(head.Header("Cookie"));
        if (string.IsNullOrEmpty(cookie)) return null;
        var hash = RemoteRules.HashKey(cookie);
        foreach (var p in _settings.Current.ChavesCelular)
        {
            if (!string.Equals(p.Hash, hash, StringComparison.Ordinal)) continue;
            // Fase 16, D11: chave sem uso há mais de 30 dias expira
            if (PhoneListRules.IsExpired(p.UltimoUso, DateTime.UtcNow))
            {
                _ui.TryEnqueue(PurgeExpired);
                return null;
            }
            return p;
        }
        return null;
    }

    /// <summary>Tira da configuração os celulares sem uso há mais de 30 dias (menos o que está conectado agora). Thread da tela.</summary>
    public void PurgeExpired()
    {
        try
        {
            var now = DateTime.UtcNow;
            string? connected;
            lock (_gate) connected = _sessions.Count > 0 ? _sessions[0].KeyHash : null;
            bool Drop(PairedPhone p) => PhoneListRules.IsExpired(p.UltimoUso, now) && !string.Equals(p.Hash, connected, StringComparison.Ordinal);
            var expired = _settings.Current.ChavesCelular.Count(Drop);
            if (expired == 0) return;
            _settings.Update(s => s with { ChavesCelular = s.ChavesCelular.Where(p => !Drop(p)).ToList() });
            Log.Write($"celular: {expired} celular(es) expirado(s) (30 dias sem uso)");
            PairingChanged?.Invoke();
        }
        catch (Exception ex)
        {
            Log.Write($"ERRO celular: {ex.Message}");
        }
    }

    /// <summary>"Esquecer" (Fase 16, D11): tira a chave da configuração e fecha na hora a sessão dela (4000). Thread da tela.</summary>
    public void Forget(string hash)
    {
        _settings.Update(s => s with { ChavesCelular = PhoneListRules.Forget(s.ChavesCelular, hash) });
        RemoteSession[] mine;
        lock (_gate) mine = _sessions.Where(x => string.Equals(x.KeyHash, hash, StringComparison.Ordinal)).ToArray();
        foreach (var s in mine) s.Finish(RemoteProtocol.BuildDisconnected(), 4000, "desconectado");
        Log.Write("celular: celular esquecido");
        PairingChanged?.Invoke();
    }

    // ---- GET /icone/<id> ----

    private async Task ServeIconAsync(NetworkStream stream, HttpHead head, string id, CancellationToken ct)
    {
        if (Authenticate(head) is null)
        {
            await WriteAsync(stream, 401, "text/plain; charset=utf-8", Array.Empty<byte>(), null, ct).ConfigureAwait(false);
            return;
        }
        string? exe = null;
        if (RemoteProtocol.IsIconId(id))
        {
            exe = await OnUi(() =>
            {
                if (!_hub.IsActive) return null;
                foreach (var g in _hub.Sessions.Groups)
                    if (RemoteProtocol.IconId(g.Key) == id) return _hub.GroupIconKey(g.Key, g.ExePath);
                foreach (var m in _hub.Media)
                    if (m.Key is null && RemoteProtocol.IconId(RemoteSession.MediaKeyPrefix + m.Aumid) == id) return _hub.MediaIconKey(m.Aumid);
                return null;
            }).ConfigureAwait(false);
            // Fase 9c, D21: ícone de uma janela da última lista enviada ao celular (o mapa só existe com o grupo janelas ligado)
            exe ??= WindowList.IconPathFor(id);
        }
        var png = exe is null ? Array.Empty<byte>() : await AppIconCache.GetPngAsync(exe).ConfigureAwait(false);
        if (png.Length == 0)
        {
            await WriteAsync(stream, 404, "text/plain; charset=utf-8", Array.Empty<byte>(), null, ct).ConfigureAwait(false);
            return;
        }
        await WriteAsync(stream, 200, "image/png", png, null, ct, "private, max-age=3600").ConfigureAwait(false);
    }

    // ---- GET /tela/ws (Fase 10, D1 a D4, D9) ----

    /// <summary>Configuração atual do canal da tela (troca atômica da referência).</summary>
    private sealed record ScreenConfig(int Monitor, int Width, ScreenQuality Quality, double Cursor = 1.0, bool Pointer = false, bool PointerLive = false);

    /// <summary>Estado compartilhado entre o recebimento, o envio dos quadros e o laço do ponteiro de um canal da tela.</summary>
    private sealed class ScreenChannel
    {
        public ScreenConfig? Config;
        /// <summary>Acorda o laço dos quadros (configuração inicial ou "ok" recebido). Pode acumular: o laço sempre reconfere a condição.</summary>
        public readonly SemaphoreSlim Wake = new(0, int.MaxValue);
        /// <summary>Fase 18: um envio por vez no mesmo WebSocket (quadros e ponteiro).</summary>
        public readonly SemaphoreSlim SendLock = new(1, 1);
        /// <summary>Quadros enviados e ainda sem "ok" (Fase 18, D4a).</summary>
        public int InFlight;
        public bool Started;
        public string LastQuality = "normal";
        public long FirstFrameAt, LastFrameAt;
        public readonly object PointerGate = new();
        public Task? PointerTask;
        public Action? ConfigChanged;

        /// <summary>O "ok" de um quadro: libera um lugar (nunca abaixo de zero) e acorda o laço.</summary>
        public void Confirm()
        {
            int cur;
            do
            {
                cur = Volatile.Read(ref InFlight);
                if (cur <= 0) break;
            } while (Interlocked.CompareExchange(ref InFlight, cur - 1, cur) != cur);
            Wake.Release();
        }
    }

    /// <summary>0 se o celular ainda pode ver a tela; senão o status HTTP da recusa (409 outro celular, 403 grupo desligado).</summary>
    private int ScreenAccess(string phoneHash)
    {
        string? connected;
        lock (_gate) connected = _sessions.Count > 0 ? _sessions[0].KeyHash : null;
        if (!string.Equals(connected, phoneHash, StringComparison.Ordinal)) return 409;
        var cfg = _settings.Current;
        if (!cfg.CelularLigado || !RemoteTools.IsEnabled(cfg.FerramentasCelular, RemoteTools.Screen)) return 403;
        return 0;
    }

    /// <summary>
    /// Canal WebSocket da imagem da tela. 401 sem cookie válido; 409 se a chave não é a do celular conectado agora; 403 com o
    /// grupo "tela" desligado ou <c>Origin</c> diferente do <c>Host</c>; 400 se não é um pedido de WebSocket; 503 se já há um
    /// canal aberto. Depois do upgrade, só quadros binários (JPEG), um por vez (a página confirma com <c>{"ok":1}</c>).
    /// </summary>
    private async Task HandleScreenSocketAsync(NetworkStream stream, HttpHead head, CancellationToken serverCt)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(serverCt);
        cts.CancelAfter(HeadTimeout);
        var ct = cts.Token;
        const string text = "text/plain; charset=utf-8";
        var phone = Authenticate(head);
        if (phone is null)
        {
            await WriteAsync(stream, 401, text, Array.Empty<byte>(), null, ct).ConfigureAwait(false);
            return;
        }
        var denied = ScreenAccess(phone.Hash);
        if (denied != 0)
        {
            await WriteAsync(stream, denied, text, Array.Empty<byte>(), null, ct).ConfigureAwait(false);
            return;
        }
        if (!RemoteRules.IsWebSocketUpgrade(head))
        {
            await WriteAsync(stream, 400, text, Array.Empty<byte>(), null, ct).ConfigureAwait(false);
            return;
        }
        if (!RemoteRules.OriginMatchesHost(head.Header("Origin"), head.Header("Host")))
        {
            await WriteAsync(stream, 403, text, Array.Empty<byte>(), null, ct).ConfigureAwait(false);
            return;
        }
        if (Interlocked.CompareExchange(ref _screenBusy, 1, 0) != 0)
        {
            await WriteAsync(stream, 503, text, Array.Empty<byte>(), null, ct).ConfigureAwait(false);
            return;
        }
        WebSocket? socket = null;
        ScreenCapture? capture = null;
        var channel = new ScreenChannel();
        try
        {
            var accept = RemoteRules.ComputeWebSocketAccept(head.Header("Sec-WebSocket-Key")!);
            var response = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                           $"Sec-WebSocket-Accept: {accept}\r\n\r\n";
            await stream.WriteAsync(Encoding.ASCII.GetBytes(response), ct).ConfigureAwait(false);
            await stream.FlushAsync(ct).ConfigureAwait(false);
            cts.CancelAfter(Timeout.InfiniteTimeSpan);

            socket = WebSocket.CreateFromStream(stream, new WebSocketCreationOptions
            {
                IsServer = true,
                KeepAliveInterval = TimeSpan.FromSeconds(20),
            });
            capture = new ScreenCapture();
            Log.Write("celular: tela compartilhada");
            ScreenSharingChanged?.Invoke(true);
            using var loopCts = CancellationTokenSource.CreateLinkedTokenSource(serverCt);
            channel.ConfigChanged = () => EnsurePointerLoop(socket, channel, loopCts.Token);
            var receive = ScreenReceiveLoopAsync(socket, channel, loopCts);
            var send = ScreenSendLoopAsync(socket, capture, channel, phone.Hash, loopCts.Token);
            await Task.WhenAny(receive, send).ConfigureAwait(false);
            if (socket.State == WebSocketState.CloseReceived) await CloseScreenAsync(socket, 1000, "").ConfigureAwait(false);
            loopCts.Cancel();
            Task pointer;
            lock (channel.PointerGate) pointer = channel.PointerTask ?? Task.CompletedTask;
            try { await Task.WhenAll(receive, send, pointer).ConfigureAwait(false); }
            catch (Exception ex) when (ex is OperationCanceledException or IOException or SocketException or ObjectDisposedException or WebSocketException) { }
        }
        finally
        {
            if (capture is not null)
            {
                ScreenSharingChanged?.Invoke(false);
                var n = capture.Sent;
                var ms = n > 0 ? capture.TotalMs / n : 0;
                // Fase 18, D4c: depois do trecho de sempre (os roteiros antigos leem só ele) vêm a média de cada etapa e os quadros por segundo
                var span = n > 1 ? Stopwatch.GetElapsedTime(channel.FirstFrameAt, channel.LastFrameAt).TotalSeconds : 0;
                var qps = span > 0 ? (n - 1) / span : 0;
                var copy = n > 0 ? capture.CopyMs / n : 0;
                var cursor = n > 0 ? capture.CursorMs / n : 0;
                var jpeg = n > 0 ? capture.JpegMs / n : 0;
                var inv = System.Globalization.CultureInfo.InvariantCulture;
                Log.Write($"celular: tela encerrada ({n} quadros, {capture.Skipped} iguais, {ms:0} ms por quadro, {channel.LastQuality}) " +
                          $"etapas: copiar {copy.ToString("0.0", inv)} ms, cursor {cursor.ToString("0.0", inv)} ms, jpeg {jpeg.ToString("0.0", inv)} ms; {qps.ToString("0.0", inv)} quadros por segundo");
                capture.Dispose();
            }
            socket?.Dispose();
            channel.Wake.Dispose();
            channel.SendLock.Dispose();
            Interlocked.Exchange(ref _screenBusy, 0);
        }
    }

    /// <summary>Lê as mensagens de texto da página: configuração (tela, largura, qualidade) e "ok" (quadro desenhado).</summary>
    private static async Task ScreenReceiveLoopAsync(WebSocket socket, ScreenChannel channel, CancellationTokenSource loopCts)
    {
        var ct = loopCts.Token;
        var buffer = new byte[512];
        try
        {
            while (!ct.IsCancellationRequested && socket.State == WebSocketState.Open)
            {
                var filled = 0;
                var tooBig = false;
                ValueWebSocketReceiveResult r;
                do
                {
                    r = await socket.ReceiveAsync(buffer.AsMemory(filled), ct).ConfigureAwait(false);
                    if (r.MessageType == WebSocketMessageType.Close) return;
                    if (filled + r.Count >= buffer.Length) { tooBig = true; filled = 0; }
                    else filled += r.Count;
                } while (!r.EndOfMessage);
                if (tooBig || r.MessageType != WebSocketMessageType.Text) continue;
                var msg = ScreenStreamRules.Parse(buffer.AsSpan(0, filled));
                switch (msg.Kind)
                {
                    case StreamMessageKind.Config:
                    {
                        var q = ScreenRules.QualityFor(msg.Quality);
                        channel.LastQuality = q.Id;
                        Volatile.Write(ref channel.Config, new ScreenConfig(msg.Monitor, msg.Width, q, msg.Cursor, msg.Pointer, msg.PointerLive));
                        channel.ConfigChanged?.Invoke();
                        if (!channel.Started) { Volatile.Write(ref channel.Started, true); channel.Wake.Release(); }
                        break;
                    }
                    case StreamMessageKind.Ok:
                        if (Volatile.Read(ref channel.Started)) channel.Confirm();
                        break;
                }
            }
        }
        finally
        {
            loopCts.Cancel();
        }
    }

    /// <summary>
    /// Laço de captura: com lugar livre (menos de <see cref="ScreenStreamRules.MaxInFlight"/> quadros sem "ok") e o intervalo da
    /// qualidade vencido, captura; quadro igual ao anterior não vai e o laço tenta de novo depois do intervalo (D2 e D4). Sem
    /// ponteiro ao vivo e fora da qualidade Fluida, no máximo um quadro em trânsito, como sempre; com eles, dois (Fase 18, D4a).
    /// </summary>
    private async Task ScreenSendLoopAsync(WebSocket socket, ScreenCapture capture, ScreenChannel channel, string phoneHash, CancellationToken ct)
    {
        long lastStart = 0;
        while (!ct.IsCancellationRequested && socket.State == WebSocketState.Open)
        {
            var cfg = Volatile.Read(ref channel.Config);
            if (cfg is null || !ScreenStreamRules.CanSend(Volatile.Read(ref channel.InFlight), ScreenStreamRules.MaxInFlight(cfg.PointerLive, cfg.Quality.Id)))
            {
                await channel.Wake.WaitAsync(ct).ConfigureAwait(false);
                continue;
            }
            while (true)
            {
                ct.ThrowIfCancellationRequested();
                if (ScreenAccess(phoneHash) != 0)
                {
                    await CloseScreenAsync(socket, 4003, "recusado").ConfigureAwait(false);
                    return;
                }
                cfg = Volatile.Read(ref channel.Config)!;
                var since = lastStart == 0 ? TimeSpan.MaxValue : Stopwatch.GetElapsedTime(lastStart);
                if (!ScreenStreamRules.CanCapture(true, since, cfg.Quality.Interval))
                    await Task.Delay(ScreenStreamRules.RemainingDelay(since, cfg.Quality.Interval), ct).ConfigureAwait(false);
                lastStart = Stopwatch.GetTimestamp();
                var frame = await capture.CaptureAsync(cfg.Monitor, cfg.Width, cfg.Quality, cfg.Cursor).ConfigureAwait(false);
                if (frame.Failed)
                {
                    await CloseScreenAsync(socket, 4004, "indisponivel").ConfigureAwait(false);
                    return;
                }
                if (frame.Jpeg is null) continue; // igual ao anterior: não vai, tenta de novo no próximo intervalo
                // conta antes de mandar: o "ok" só pode vir depois do envio
                Interlocked.Increment(ref channel.InFlight);
                await channel.SendLock.WaitAsync(ct).ConfigureAwait(false);
                try
                {
                    // Fase 15c, D16 e D21: só com p:1 e junto do quadro (nenhum timer); sem p:1 o canal manda só o quadro, como sempre
                    if (cfg.Pointer && capture.LastPointer is { } ptr)
                        await socket.SendAsync(Encoding.UTF8.GetBytes(ScreenStreamRules.PointerMessage(ptr.X, ptr.Y)), WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
                    await socket.SendAsync(frame.Jpeg, WebSocketMessageType.Binary, true, ct).ConfigureAwait(false);
                }
                finally
                {
                    channel.SendLock.Release();
                }
                var now = Stopwatch.GetTimestamp();
                if (channel.FirstFrameAt == 0) channel.FirstFrameAt = now;
                channel.LastFrameAt = now;
                break;
            }
        }
    }

    /// <summary>Liga o laço do ponteiro ao vivo se a configuração pede <c>pv:1</c> e ele ainda não existe (Fase 18, D2 e D8).</summary>
    private static void EnsurePointerLoop(WebSocket socket, ScreenChannel channel, CancellationToken ct)
    {
        lock (channel.PointerGate)
        {
            var cfg = Volatile.Read(ref channel.Config);
            if (cfg is null || !cfg.PointerLive || channel.PointerTask is not null || ct.IsCancellationRequested) return;
            channel.PointerTask = Task.Run(() => ScreenPointerLoopAsync(socket, channel, ct), CancellationToken.None);
        }
    }

    private static async Task SendPointerTextAsync(WebSocket socket, ScreenChannel channel, string text, CancellationToken ct)
    {
        await channel.SendLock.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            await socket.SendAsync(Encoding.UTF8.GetBytes(text), WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
        }
        finally
        {
            channel.SendLock.Release();
        }
    }

    /// <summary>
    /// Ponteiro ao vivo (Fase 18, D2 e D8): só existe com <c>pv:1</c> e o canal aberto, e acaba com ele. Lê <c>GetCursorPos</c> a cada
    /// ~16 ms e manda <c>{"p":[x,y]}</c> (0 a 1 na tela escolhida) só se a posição mudou; fora da tela escolhida manda
    /// <c>{"p":null}</c> uma vez.
    /// </summary>
    private static async Task ScreenPointerLoopAsync(WebSocket socket, ScreenChannel channel, CancellationToken ct)
    {
        try
        {
            var screens = ScreenCapture.Monitors();
            var screensAt = Stopwatch.GetTimestamp();
            long lastSend = 0;
            var kind = 0; // 0 nada enviado, 1 posição, 2 escondido
            int lastX = 0, lastY = 0, lastMon = -1;
            while (!ct.IsCancellationRequested && socket.State == WebSocketState.Open)
            {
                var cfg = Volatile.Read(ref channel.Config);
                if (cfg is null || !cfg.PointerLive)
                {
                    lock (channel.PointerGate)
                    {
                        // confere de novo sob a trava: um pv:1 novo pode ter chegado agora
                        var again = Volatile.Read(ref channel.Config);
                        if (again is null || !again.PointerLive) { channel.PointerTask = null; return; }
                    }
                    continue;
                }
                if (Stopwatch.GetElapsedTime(screensAt).TotalSeconds >= 1)
                {
                    screens = ScreenCapture.Monitors();
                    screensAt = Stopwatch.GetTimestamp();
                }
                var delay = true;
                if (cfg.Monitor >= 0 && cfg.Monitor < screens.Count && NativeMethods.GetCursorPos(out var pt))
                {
                    var s = screens[cfg.Monitor];
                    var inside = ScreenStreamRules.InsideScreen(pt.X, pt.Y, s.Left, s.Top, s.Width, s.Height);
                    var changed = inside ? !(kind == 1 && pt.X == lastX && pt.Y == lastY && cfg.Monitor == lastMon) : kind != 2;
                    var since = lastSend == 0 ? TimeSpan.MaxValue : Stopwatch.GetElapsedTime(lastSend);
                    if (ScreenStreamRules.ShouldSendPointer(changed, since))
                    {
                        string text;
                        if (inside)
                        {
                            var f = ScreenStreamRules.PointerFraction(pt.X, pt.Y, s.Left, s.Top, s.Width, s.Height);
                            text = ScreenStreamRules.PointerMessage(f.X, f.Y);
                            kind = 1; lastX = pt.X; lastY = pt.Y; lastMon = cfg.Monitor;
                        }
                        else
                        {
                            text = ScreenStreamRules.PointerHiddenMessage;
                            kind = 2;
                        }
                        lastSend = Stopwatch.GetTimestamp();
                        await SendPointerTextAsync(socket, channel, text, ct).ConfigureAwait(false);
                    }
                    else if (changed)
                    {
                        // mudou, mas faltam menos de 2 ms para os 16: o relógio do Windows tem passo de ~15,6 ms, então espera aqui
                        var rest = ScreenStreamRules.PointerInterval - since;
                        if (rest > TimeSpan.Zero && rest < TimeSpan.FromMilliseconds(2))
                        {
                            SpinWait.SpinUntil(static () => false, rest);
                            delay = false;
                        }
                    }
                }
                if (delay) await Task.Delay(1, ct).ConfigureAwait(false);
            }
        }
        catch (Exception ex) when (ex is OperationCanceledException or IOException or SocketException or ObjectDisposedException or WebSocketException or InvalidOperationException)
        {
            // o canal fechou
        }
    }

    private static async Task CloseScreenAsync(WebSocket socket, int code, string reason)
    {
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            await socket.CloseOutputAsync((WebSocketCloseStatus)code, reason, cts.Token).ConfigureAwait(false);
        }
        catch
        {
            // a página já saiu
        }
    }

    // ---- POST /arquivo?nome=<nome> (Fase 9d, D20 e D26) ----

    /// <summary>
    /// Recebe um arquivo do celular. Ordem: 401 (sem cookie válido), 409 (a chave não é a do celular conectado agora), 403 (grupo
    /// desligado ou <c>Origin</c> diferente do <c>Host</c>), 411/400 (sem <c>Content-Length</c> ou vazio), 413 (acima do limite),
    /// 409 (já há um envio) e 507 (sem espaço). Resposta de erro não lê o corpo: o que o celular ainda manda é descartado (até 16 MB).
    /// </summary>
    private async Task ServeUploadAsync(NetworkStream stream, HttpHead head, string? query, byte[] prefetched, CancellationToken serverCt)
    {
        const string json = "application/json; charset=utf-8";
        const string fail = "{\"ok\":false}";
        var length = RemoteRules.UploadLength(head);

        async Task Reply(int status, string text)
        {
            using var c = CancellationTokenSource.CreateLinkedTokenSource(serverCt);
            c.CancelAfter(HeadTimeout);
            await WriteAsync(stream, status, json, Encoding.UTF8.GetBytes(text), null, c.Token).ConfigureAwait(false);
            // Fase 16, D7: sem cookie válido (401) fecha a conexão sem descartar o corpo (até 16 MB)
            if (status is not (200 or 401)) await DrainAsync(stream, length - prefetched.Length, serverCt).ConfigureAwait(false);
        }

        var phone = Authenticate(head);
        if (phone is null) { await Reply(401, fail).ConfigureAwait(false); return; }
        string? connected;
        lock (_gate) connected = _sessions.Count > 0 ? _sessions[0].KeyHash : null;
        if (!string.Equals(connected, phone.Hash, StringComparison.Ordinal)) { await Reply(409, fail).ConfigureAwait(false); return; }
        var cfg = _settings.Current;
        var origin = head.Header("Origin");
        if (!cfg.CelularLigado || !RemoteTools.IsEnabled(cfg.FerramentasCelular, RemoteTools.Transfer)
            || (origin is not null && !RemoteRules.OriginMatchesHost(origin, head.Header("Host"))))
        {
            await Reply(403, fail).ConfigureAwait(false);
            return;
        }
        if (length < 0) { await Reply(411, fail).ConfigureAwait(false); return; }
        if (length == 0) { await Reply(400, fail).ConfigureAwait(false); return; }

        var receiver = await OnUi(() => App.Pc.Files).ConfigureAwait(false);
        var result = await receiver.ReceiveAsync(stream, prefetched, length, FileNameRules.NameFromQuery(query), serverCt).ConfigureAwait(false);
        if (result.Status == 0) return; // o celular desistiu ou ficou 30 s sem mandar nada: não há quem responda
        if (result.Status != 200)
        {
            Log.Write($"celular: arquivo recusado ({result.Status})");
            await Reply(result.Status, fail).ConfigureAwait(false);
            return;
        }
        Log.Write($"celular: arquivo recebido ({result.Bytes} bytes)");
        var name = result.Name ?? "";
        var renamed = result.Renamed;
        await OnUi(() =>
        {
            // Fase 16, D12: executável ou script chega com .txt no fim, e o balão diz por quê
            App.Pc.Balloon(renamed ? $"Arquivo recebido: {name} (renomeado por segurança)" : $"Arquivo recebido: {name}", "Arquivo recebido");
            return true;
        }).ConfigureAwait(false);
        using var ms = new MemoryStream();
        using (var w = new Utf8JsonWriter(ms, new JsonWriterOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
        {
            w.WriteStartObject();
            w.WriteBoolean("ok", true);
            w.WriteString("nome", name);
            w.WriteNumber("bytes", result.Bytes);
            w.WriteEndObject();
        }
        await Reply(200, Encoding.UTF8.GetString(ms.GetBuffer(), 0, (int)ms.Length)).ConfigureAwait(false);
    }

    /// <summary>Descarta o que o celular ainda manda depois de uma resposta de erro (até 16 MB, 3 s sem dados), para o navegador ler a resposta.</summary>
    private static async Task DrainAsync(NetworkStream stream, long remaining, CancellationToken serverCt)
    {
        const long MaxDrain = 16L * 1024 * 1024;
        if (remaining <= 0) return;
        var left = Math.Min(remaining, MaxDrain);
        var buffer = new byte[16 * 1024];
        try
        {
            using var idle = CancellationTokenSource.CreateLinkedTokenSource(serverCt);
            while (left > 0)
            {
                idle.CancelAfter(TimeSpan.FromSeconds(3));
                var n = await stream.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, left)), idle.Token).ConfigureAwait(false);
                if (n == 0) break;
                left -= n;
            }
        }
        catch (Exception ex) when (ex is OperationCanceledException or IOException or SocketException or ObjectDisposedException) { }
    }

    // ---- GET /ws (D5, D6, D10) ----

    private async Task HandleWebSocketAsync(TcpClient client, NetworkStream stream, HttpHead head, CancellationToken serverCt)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(serverCt);
        cts.CancelAfter(HeadTimeout);
        var ct = cts.Token;
        const string text = "text/plain; charset=utf-8";
        if (!RemoteRules.IsWebSocketUpgrade(head))
        {
            await WriteAsync(stream, 400, text, Array.Empty<byte>(), null, ct).ConfigureAwait(false);
            return;
        }
        var phone = Authenticate(head);
        if (phone is null)
        {
            await WriteAsync(stream, 401, text, Array.Empty<byte>(), null, ct).ConfigureAwait(false);
            return;
        }
        if (!RemoteRules.OriginMatchesHost(head.Header("Origin"), head.Header("Host")))
        {
            await WriteAsync(stream, 403, text, Array.Empty<byte>(), null, ct).ConfigureAwait(false);
            return;
        }
        RemoteSession? session = null;
        var total = 0;
        try
        {
            var accept = RemoteRules.ComputeWebSocketAccept(head.Header("Sec-WebSocket-Key")!);
            var response = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                           $"Sec-WebSocket-Accept: {accept}\r\n\r\n";
            await stream.WriteAsync(Encoding.ASCII.GetBytes(response), ct).ConfigureAwait(false);
            await stream.FlushAsync(ct).ConfigureAwait(false);
            cts.CancelAfter(Timeout.InfiniteTimeSpan);

            var socket = WebSocket.CreateFromStream(stream, new WebSocketCreationOptions
            {
                IsServer = true,
                KeepAliveInterval = TimeSpan.FromSeconds(20),
            });
            // Fase 9, D3: um celular por vez, decidido dentro do lock. A recusa vem depois do upgrade (o navegador não lê
            // o status HTTP de um WebSocket recusado): a página recebe "ocupado" e o código 4009.
            RemoteSession? replaced = null;
            string? busyName = null;
            lock (_gate)
            {
                var current = _sessions.Count > 0 ? _sessions[0] : null;
                switch (SingleSessionPolicy.Decide(current is null ? null : current.KeyHash ?? "", phone.Hash))
                {
                    case SessionDecision.Accept:
                    case SessionDecision.Replace:
                        if (current is not null) { replaced = current; _sessions.Remove(current); }
                        session = new RemoteSession(this, _hub, socket, _ui, Interlocked.Increment(ref _nextNumber))
                        {
                            KeyHash = phone.Hash,
                            PhoneName = phone.Nome,
                        };
                        _sessions.Add(session);
                        break;
                    default:
                        busyName = current!.PhoneName;
                        break;
                }
                Volatile.Write(ref _connections, _sessions.Count);
            }
            if (session is null)
            {
                Log.Write("celular: outro celular recusado (ocupado)");
                await RefuseAsync(socket, busyName ?? "").ConfigureAwait(false);
                return;
            }
            if (replaced is not null)
            {
                Log.Write("celular: conexao antiga substituida (mesma chave)");
                replaced.Finish(RemoteProtocol.BuildDisconnected(), 4001, "substituida");
            }
            total = ConnectionCount;
            Log.Write($"celular conectado ({total} no total)");
            ConnectionsChanged?.Invoke();
            PhoneConnected?.Invoke(string.IsNullOrWhiteSpace(phone.Nome) ? "celular" : phone.Nome);
            _ui.TryEnqueue(() => TouchPhone(phone.Hash));
            await session.RunAsync().ConfigureAwait(false);
        }
        finally
        {
            if (session is not null)
            {
                bool removed;
                int left;
                lock (_gate)
                {
                    removed = _sessions.Remove(session);
                    left = _sessions.Count;
                    Volatile.Write(ref _connections, left);
                }
                if (removed)
                {
                    Log.Write($"celular desconectado ({left})");
                    ConnectionsChanged?.Invoke();
                }
            }
        }
    }

    /// <summary>Manda "ocupado" e fecha com 4009; espera um instante o fecho do celular para a mensagem chegar inteira.</summary>
    private static async Task RefuseAsync(WebSocket socket, string name)
    {
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            var bytes = Encoding.UTF8.GetBytes(RemoteProtocol.BuildBusy(name));
            await socket.SendAsync(bytes, WebSocketMessageType.Text, true, cts.Token).ConfigureAwait(false);
            await socket.CloseOutputAsync((WebSocketCloseStatus)4009, "ocupado", cts.Token).ConfigureAwait(false);
            var buffer = new byte[256];
            while (socket.State is WebSocketState.CloseSent or WebSocketState.Open)
            {
                var r = await socket.ReceiveAsync(buffer, cts.Token).ConfigureAwait(false);
                if (r.MessageType == WebSocketMessageType.Close) break;
            }
        }
        catch
        {
            // o celular já saiu
        }
        finally
        {
            socket.Dispose();
        }
    }

    /// <summary>Nome do celular conectado agora, ou nulo se não há nenhum.</summary>
    public string? ConnectedPhoneName
    {
        get
        {
            lock (_gate) return _sessions.Count > 0 ? _sessions[0].PhoneName : null;
        }
    }

    /// <summary>"Desconectar" (D4): manda "desconectado" e fecha com 4000. A chave continua pareada. Qualquer thread.</summary>
    public void DisconnectAll()
    {
        RemoteSession[] all;
        lock (_gate) all = _sessions.ToArray();
        if (all.Length == 0) return;
        Log.Write("celular: desconectado pelo PC");
        foreach (var s in all) s.Finish(RemoteProtocol.BuildDisconnected(), 4000, "desconectado");
    }

    /// <summary>Atualiza o "último uso" do celular na configuração. Thread da tela.</summary>
    private void TouchPhone(string hash)
    {
        try
        {
            _settings.Update(s => s with
            {
                ChavesCelular = s.ChavesCelular.ConvertAll(p => p.Hash == hash ? p with { UltimoUso = DateTime.UtcNow } : p),
            });
        }
        catch (Exception ex)
        {
            Log.Write($"ERRO celular: {ex.Message}");
        }
    }

    // ---- Thread da tela ----

    /// <summary>Executa na thread da tela e devolve o resultado (fora dela, enfileira).</summary>
    public Task<T> OnUi<T>(Func<T> work)
    {
        var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        void Run()
        {
            try { tcs.SetResult(work()); }
            catch (Exception ex) { tcs.SetException(ex); }
        }
        if (_ui.HasThreadAccess) Run();
        else if (!_ui.TryEnqueue(Run)) tcs.SetException(new InvalidOperationException("fila da tela encerrada"));
        return tcs.Task;
    }
}
