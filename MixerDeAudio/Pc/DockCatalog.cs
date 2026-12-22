using System;
using System.Collections.Generic;
using System.IO;

namespace MixerDeAudio.Pc;

/// <summary>Uma ação cadastrada no PC para o Stream Dock (Fase 19, D8): id (<c>app:1</c>), tipo, alvo (caminho, URL ou tecla) e nome.</summary>
public sealed record DockEntry
{
    public string Id { get; init; } = "";
    /// <summary><c>app</c>, <c>site</c> ou <c>tecla</c>.</summary>
    public string Tipo { get; init; } = "";
    public string Alvo { get; init; } = "";
    public string Nome { get; init; } = "";
}

/// <summary>O que um id do catálogo é (Fase 19, D4).</summary>
public enum DockKind
{
    /// <summary>Id que o PC não conhece: ignorado com erro <c>desconhecida</c>.</summary>
    Unknown,
    Builtin,
    /// <summary>Cadastrada: <see cref="DockEntry.Tipo"/> diz se é app, site ou tecla.</summary>
    Registered,
}

/// <summary>
/// Catálogo de ações do Stream Dock (Fase 19, D4, D8 e D9). Lógica pura: o celular só manda o id; o PC procura aqui e
/// nunca executa texto vindo da rede. O cadastro (caminho, site, tecla) só nasce na janela do PC.
/// </summary>
public static class DockCatalog
{
    public const int MaxEntries = 40;
    public const int MaxNameLength = 24;
    public const int MaxTargetLength = 500;
    public const int MaxIdLength = 40;
    /// <summary>Intervalo mínimo entre duas ações de app ou site do mesmo celular (D9).</summary>
    public const int RateLimitMs = 500;

    public const string TypeApp = "app";
    public const string TypeSite = "site";
    public const string TypeKey = "tecla";

    // Embutidas (D4)
    public const string Volume = "vol";
    public const string Brightness = "brilho";
    public const string Mute = "mudo";
    public const string Mic = "mic";
    public const string PlayPause = "pp";
    public const string Next = "prox";
    public const string Previous = "ant";
    public const string Lock = "bloquear";
    public const string Browser = "navegador";

    private static readonly string[] Builtins = { Volume, Brightness, Mute, Mic, PlayPause, Next, Previous, Lock, Browser };
    private static readonly string[] OneTouchBuiltins = { PlayPause, Next, Previous, Lock, Browser };

    /// <summary>Formato do id (<c>^[a-z0-9:_-]{1,40}$</c>).</summary>
    public static bool IsValidId(string? id)
    {
        if (id is null || id.Length is < 1 or > MaxIdLength) return false;
        foreach (var c in id)
            if (!(c is >= 'a' and <= 'z' or >= '0' and <= '9' or ':' or '_' or '-')) return false;
        return true;
    }

    public static bool IsBuiltin(string? id) => id is not null && Array.IndexOf(Builtins, id) >= 0;

    public static bool IsValidType(string? tipo) => tipo is TypeApp or TypeSite or TypeKey;

    /// <summary>Ações de um toque: respondem com <c>dock-ok</c> (D5).</summary>
    public static bool IsOneTouch(string? id)
    {
        if (id is null) return false;
        if (Array.IndexOf(OneTouchBuiltins, id) >= 0) return true;
        return id.StartsWith("app:", StringComparison.Ordinal) || id.StartsWith("site:", StringComparison.Ordinal)
            || id.StartsWith("tecla:", StringComparison.Ordinal);
    }

    /// <summary>Procura o id: embutido, cadastrado ou desconhecido.</summary>
    public static DockKind Resolve(string? id, IReadOnlyList<DockEntry>? entries, out DockEntry? entry)
    {
        entry = null;
        if (!IsValidId(id)) return DockKind.Unknown;
        if (IsBuiltin(id)) return DockKind.Builtin;
        if (entries is not null)
            foreach (var e in entries)
                if (string.Equals(e.Id, id, StringComparison.Ordinal)) { entry = e; return DockKind.Registered; }
        return DockKind.Unknown;
    }

    /// <summary>
    /// Confere o alvo de um cadastro. App: caminho absoluto de um <c>.exe</c> ou <c>.lnk</c> que existe, sem argumentos. Site: só
    /// <c>http</c>/<c>https</c> com host. Tecla: nome aceito por <see cref="InputRules"/>. <paramref name="normalized"/> é o alvo
    /// que deve ser guardado (URL em forma canônica, tecla em minúsculas).
    /// </summary>
    public static bool ValidateTarget(string? tipo, string? alvo, out string normalized, out string error, Func<string, bool>? fileExists = null)
    {
        normalized = "";
        error = "";
        var target = alvo?.Trim() ?? "";
        if (target.Length == 0) { error = "Informe o alvo."; return false; }
        if (target.Length > MaxTargetLength) { error = "Alvo grande demais."; return false; }
        foreach (var c in target)
            if (char.IsControl(c)) { error = "Alvo com caracteres inválidos."; return false; }
        switch (tipo)
        {
            case TypeApp:
                if (target.Contains('"') || target.StartsWith(@"\\?\", StringComparison.Ordinal) || target.StartsWith(@"\\.\", StringComparison.Ordinal)
                    || !Path.IsPathFullyQualified(target))
                { error = "Use o caminho completo do programa (sem argumentos)."; return false; }
                var ext = Path.GetExtension(target);
                if (!string.Equals(ext, ".exe", StringComparison.OrdinalIgnoreCase) && !string.Equals(ext, ".lnk", StringComparison.OrdinalIgnoreCase))
                { error = "Só arquivos .exe ou .lnk."; return false; }
                if (!(fileExists ?? File.Exists)(target)) { error = "O arquivo não existe."; return false; }
                normalized = target;
                return true;
            case TypeSite:
                if (!Uri.TryCreate(target, UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps)
                    || string.IsNullOrEmpty(uri.Host) || !string.IsNullOrEmpty(uri.UserInfo) || target.Contains(' '))
                { error = "Use um endereço http:// ou https:// com o nome do site."; return false; }
                normalized = uri.AbsoluteUri;
                return true;
            case TypeKey:
                var key = target.ToLowerInvariant();
                if (!InputRules.TryKeyOrCombo(key, out _)) { error = "Tecla ou combinação não aceita."; return false; }
                normalized = key;
                return true;
            default:
                error = "Tipo desconhecido.";
                return false;
        }
    }

    /// <summary>Nome mostrado: o digitado (até 24 caracteres) ou, vazio, um derivado do alvo.</summary>
    public static string DefaultName(string tipo, string alvo)
    {
        string name = tipo switch
        {
            TypeApp => Path.GetFileNameWithoutExtension(alvo),
            TypeSite => Uri.TryCreate(alvo, UriKind.Absolute, out var u) ? u.Host : alvo,
            _ => alvo,
        };
        return LimitName(name);
    }

    private static string LimitName(string? name)
    {
        var n = (name ?? "").Trim();
        foreach (var c in n)
            if (char.IsControl(c)) { n = n.Replace(c.ToString(), ""); }
        return n.Length > MaxNameLength ? n[..MaxNameLength] : n;
    }

    /// <summary>
    /// Cadastra uma ação: valida o alvo, confere o limite de 40 e gera o próximo id (<c>app:1</c>, <c>app:2</c>…, sem reaproveitar números
    /// de ações removidas que ainda aparecem na lista).
    /// </summary>
    public static bool TryAdd(IReadOnlyList<DockEntry>? current, string? tipo, string? alvo, string? nome, out List<DockEntry> result,
        out string error, Func<string, bool>? fileExists = null)
    {
        result = new List<DockEntry>(current ?? Array.Empty<DockEntry>());
        if (result.Count >= MaxEntries) { error = $"No máximo {MaxEntries} ações."; return false; }
        if (!ValidateTarget(tipo, alvo, out var normalized, out error, fileExists)) return false;
        var number = 1;
        foreach (var e in result)
        {
            var colon = e.Id.IndexOf(':');
            if (colon > 0 && e.Id[..colon] == tipo && int.TryParse(e.Id[(colon + 1)..], out var n) && n >= number) number = n + 1;
        }
        var name = LimitName(nome);
        if (name.Length == 0) name = DefaultName(tipo!, normalized);
        if (name.Length == 0) name = tipo!;
        result.Add(new DockEntry { Id = $"{tipo}:{number}", Tipo = tipo!, Alvo = normalized, Nome = name });
        return true;
    }

    public static List<DockEntry> Remove(IReadOnlyList<DockEntry>? current, string id)
    {
        var result = new List<DockEntry>();
        foreach (var e in current ?? Array.Empty<DockEntry>())
            if (!string.Equals(e.Id, id, StringComparison.Ordinal)) result.Add(e);
        return result;
    }

    /// <summary>
    /// Leitura da configuração: descarta o que tem formato errado, repetido ou além de 40. Não confere se o arquivo existe (um
    /// pen drive ausente não apaga o cadastro); o alvo é conferido de novo na hora de abrir.
    /// </summary>
    public static List<DockEntry> Normalize(IEnumerable<DockEntry>? entries)
    {
        var result = new List<DockEntry>();
        if (entries is null) return result;
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var e in entries)
        {
            if (result.Count >= MaxEntries) break;
            if (e is null || !IsValidType(e.Tipo) || !IsValidId(e.Id) || !e.Id.StartsWith(e.Tipo + ":", StringComparison.Ordinal)) continue;
            if (string.IsNullOrWhiteSpace(e.Alvo) || e.Alvo.Length > MaxTargetLength || !ids.Add(e.Id)) continue;
            var name = LimitName(e.Nome);
            if (name.Length == 0) name = DefaultName(e.Tipo, e.Alvo);
            result.Add(e with { Alvo = e.Alvo.Trim(), Nome = name.Length == 0 ? e.Tipo : name });
        }
        return result;
    }
}

/// <summary>Limite de 1 ação de app ou site a cada 500 ms por celular (Fase 19, D9). Um por sessão; thread da tela.</summary>
public sealed class DockRateLimiter
{
    private long _lastMs = long.MinValue;

    /// <summary>Verdadeiro (e marca o instante) se já passaram 500 ms desde a última ação aceita.</summary>
    public bool TryAcquire(long nowMs)
    {
        if (_lastMs != long.MinValue && nowMs - _lastMs < DockCatalog.RateLimitMs) return false;
        _lastMs = nowMs;
        return true;
    }
}
