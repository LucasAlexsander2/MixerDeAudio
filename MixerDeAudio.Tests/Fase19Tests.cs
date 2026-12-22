using System.Text.Json;
using MixerDeAudio.Pc;
using MixerDeAudio.Remote;
using MixerDeAudio.Services;

namespace MixerDeAudio.Tests;

/// <summary>Fase 19a: protocolo do Stream Dock, catálogo de ações do PC e configuração.</summary>
public class Fase19Tests
{
    private const string Exe = @"C:\Programas\app.exe";

    private static bool Existe(string path) => path == Exe || path == @"C:\Programas\atalho.lnk";

    // ---- Parse do comando dock ----

    [Fact]
    public void Parse_DockValido_ComEmSemValor()
    {
        Assert.Equal(ParseStatus.Ok, RemoteProtocol.ParseCommand("{\"t\":\"dock\",\"acao\":\"vol\",\"v\":42}", out var c));
        Assert.Equal(new DockCommand("vol", 42), c);
        Assert.Equal(ParseStatus.Ok, RemoteProtocol.ParseCommand("{\"t\":\"dock\",\"acao\":\"app:12\"}", out c));
        Assert.Equal(new DockCommand("app:12", null), c);
    }

    [Theory]
    [InlineData("{\"t\":\"dock\"}")]
    [InlineData("{\"t\":\"dock\",\"acao\":\"\"}")]
    [InlineData("{\"t\":\"dock\",\"acao\":\"VOL\"}")]
    [InlineData("{\"t\":\"dock\",\"acao\":\"a b\"}")]
    [InlineData("{\"t\":\"dock\",\"acao\":\"C:\\\\x.exe\"}")]
    [InlineData("{\"t\":\"dock\",\"acao\":\"vol\",\"v\":101}")]
    [InlineData("{\"t\":\"dock\",\"acao\":\"vol\",\"v\":-1}")]
    [InlineData("{\"t\":\"dock\",\"acao\":\"vol\",\"v\":5.5}")]
    [InlineData("{\"t\":\"dock\",\"acao\":\"vol\",\"v\":\"7\"}")]
    [InlineData("{\"t\":\"dock\",\"acao\":123}")]
    public void Parse_DockInvalido_CamposInvalidos(string json) =>
        Assert.Equal(ParseStatus.InvalidFields, RemoteProtocol.ParseCommand(json, out _));

    [Fact]
    public void Parse_IdComMaisDe40Caracteres_Recusa()
    {
        var json = "{\"t\":\"dock\",\"acao\":\"" + new string('a', 41) + "\"}";
        Assert.Equal(ParseStatus.InvalidFields, RemoteProtocol.ParseCommand(json, out _));
        json = "{\"t\":\"dock\",\"acao\":\"" + new string('a', 40) + "\"}";
        Assert.Equal(ParseStatus.Ok, RemoteProtocol.ParseCommand(json, out _));
    }

    [Fact]
    public void Dock_PertenceAoGrupoDock() =>
        Assert.Equal(RemoteTools.Dock, RemoteCommandGroups.GroupOf(new DockCommand("pp", null)));

    // ---- Respostas e estado ----

    [Fact]
    public void BuildDockOk_Sucesso_SemErro()
    {
        using var doc = JsonDocument.Parse(RemoteProtocol.BuildDockOk("pp", true));
        var r = doc.RootElement;
        Assert.Equal("dock-ok", r.GetProperty("t").GetString());
        Assert.Equal("pp", r.GetProperty("acao").GetString());
        Assert.True(r.GetProperty("ok").GetBoolean());
        Assert.False(r.TryGetProperty("erro", out _));
    }

    [Fact]
    public void BuildDockOk_Erro_TrazOMotivo()
    {
        using var doc = JsonDocument.Parse(RemoteProtocol.BuildDockOk("xyz", false, "desconhecida"));
        Assert.False(doc.RootElement.GetProperty("ok").GetBoolean());
        Assert.Equal("desconhecida", doc.RootElement.GetProperty("erro").GetString());
    }

    [Fact]
    public void Estado_TrazPcDock_SemOAlvo()
    {
        var dock = new RemoteDock(true, true, new[] { new RemoteDockAction("app:1", "app", "Bloco") });
        var state = new RemoteState(Array.Empty<RemoteOutput>(), true, 50, false, Array.Empty<RemoteApp>(),
            new[] { RemoteTools.Dock }, false, new RemotePcState(Dock: dock));
        var json = RemoteProtocol.BuildState(state);
        using var doc = JsonDocument.Parse(json);
        var d = doc.RootElement.GetProperty("pc").GetProperty("dock");
        Assert.True(d.GetProperty("mic").GetProperty("disp").GetBoolean());
        Assert.True(d.GetProperty("mic").GetProperty("mudo").GetBoolean());
        var a = d.GetProperty("acoes")[0];
        Assert.Equal("app:1", a.GetProperty("id").GetString());
        Assert.Equal("app", a.GetProperty("tipo").GetString());
        Assert.Equal("Bloco", a.GetProperty("nome").GetString());
        Assert.False(a.TryGetProperty("alvo", out _));
        Assert.True(doc.RootElement.GetProperty("ferr").GetProperty("dock").GetBoolean());
    }

    [Fact]
    public void Estado_SemMicrofone_MudoFalso()
    {
        var state = new RemoteState(Array.Empty<RemoteOutput>(), true, 50, false, Array.Empty<RemoteApp>(),
            null, false, new RemotePcState(Dock: new RemoteDock(false, true, Array.Empty<RemoteDockAction>())));
        using var doc = JsonDocument.Parse(RemoteProtocol.BuildState(state));
        var mic = doc.RootElement.GetProperty("pc").GetProperty("dock").GetProperty("mic");
        Assert.False(mic.GetProperty("disp").GetBoolean());
        Assert.False(mic.GetProperty("mudo").GetBoolean());
    }

    // ---- Catálogo: ids ----

    [Fact]
    public void Catalogo_EmbutidosResolvem_DesconhecidoNao()
    {
        foreach (var id in new[] { "vol", "brilho", "mudo", "mic", "pp", "prox", "ant", "bloquear", "navegador" })
            Assert.Equal(DockKind.Builtin, DockCatalog.Resolve(id, null, out _));
        Assert.Equal(DockKind.Unknown, DockCatalog.Resolve("formatar", null, out _));
        Assert.Equal(DockKind.Unknown, DockCatalog.Resolve("app:1", Array.Empty<DockEntry>(), out _));
        Assert.Equal(DockKind.Unknown, DockCatalog.Resolve("C:\\x.exe", null, out _));
    }

    [Fact]
    public void Catalogo_CadastradoResolve()
    {
        Assert.True(DockCatalog.TryAdd(null, "app", Exe, "Meu app", out var list, out _, Existe));
        Assert.Equal(DockKind.Registered, DockCatalog.Resolve("app:1", list, out var e));
        Assert.Equal(Exe, e!.Alvo);
    }

    [Fact]
    public void Catalogo_UmToque()
    {
        foreach (var id in new[] { "pp", "prox", "ant", "bloquear", "navegador", "app:1", "site:3", "tecla:2" })
            Assert.True(DockCatalog.IsOneTouch(id), id);
        foreach (var id in new[] { "vol", "brilho", "mudo", "mic" })
            Assert.False(DockCatalog.IsOneTouch(id), id);
    }

    // ---- Catálogo: validação do cadastro ----

    [Theory]
    [InlineData(@"app.exe")]
    [InlineData(@"..\app.exe")]
    [InlineData(@"\app.exe")]
    [InlineData(@"C:app.exe")]
    [InlineData(@"C:\Programas\app.exe -x")]
    [InlineData("\"C:\\Programas\\app.exe\"")]
    [InlineData(@"C:\Programas\app.bat")]
    [InlineData(@"C:\Programas\naoexiste.exe")]
    [InlineData(@"\\?\C:\Programas\app.exe")]
    [InlineData("file:///C:/Programas/app.exe")]
    public void App_CaminhoInvalido_Recusa(string alvo) =>
        Assert.False(DockCatalog.ValidateTarget("app", alvo, out _, out _, Existe), alvo);

    [Fact]
    public void App_ExeELnkAbsolutosExistentes_Aceita()
    {
        Assert.True(DockCatalog.ValidateTarget("app", Exe, out var n, out _, Existe));
        Assert.Equal(Exe, n);
        Assert.True(DockCatalog.ValidateTarget("app", @"C:\Programas\atalho.lnk", out _, out _, Existe));
    }

    [Theory]
    [InlineData("file:///C:/Windows/system32/calc.exe")]
    [InlineData("javascript:alert(1)")]
    [InlineData("ftp://exemplo.com/x")]
    [InlineData("data:text/html,x")]
    [InlineData("exemplo.com")]
    [InlineData("https://")]
    [InlineData("http://user:senha@exemplo.com")]
    [InlineData("https://exemplo.com/a b")]
    [InlineData("")]
    public void Site_EsquemaOuHostInvalido_Recusa(string alvo) =>
        Assert.False(DockCatalog.ValidateTarget("site", alvo, out _, out _), alvo);

    [Fact]
    public void Site_HttpEHttps_Aceita()
    {
        Assert.True(DockCatalog.ValidateTarget("site", "https://exemplo.com/pagina?x=1", out var n, out _));
        Assert.Equal("https://exemplo.com/pagina?x=1", n);
        Assert.True(DockCatalog.ValidateTarget("site", "http://192.168.0.2:8080", out _, out _));
    }

    [Fact]
    public void Tecla_SoAceitaPeloInputRules()
    {
        Assert.True(DockCatalog.ValidateTarget("tecla", "CTRL+C", out var n, out _));
        Assert.Equal("ctrl+c", n);
        Assert.False(DockCatalog.ValidateTarget("tecla", "ctrl+alt+delete", out _, out _));
        Assert.False(DockCatalog.ValidateTarget("tecla", "format c:", out _, out _));
    }

    [Fact]
    public void TipoDesconhecido_Recusa() => Assert.False(DockCatalog.ValidateTarget("cmd", "dir", out _, out _));

    // ---- Catálogo: cadastro, ids e limite de 40 ----

    [Fact]
    public void TryAdd_GeraIdsSequenciaisPorTipo()
    {
        Assert.True(DockCatalog.TryAdd(null, "site", "https://a.com", "A", out var l, out _));
        Assert.True(DockCatalog.TryAdd(l, "site", "https://b.com", "", out l, out _));
        Assert.True(DockCatalog.TryAdd(l, "tecla", "f5", "", out l, out _));
        Assert.Equal(new[] { "site:1", "site:2", "tecla:1" }, l.Select(x => x.Id));
        Assert.Equal("b.com", l[1].Nome);
        l = DockCatalog.Remove(l, "site:1");
        Assert.True(DockCatalog.TryAdd(l, "site", "https://c.com", "C", out l, out _));
        Assert.Equal("site:3", l[^1].Id);
    }

    [Fact]
    public void TryAdd_Limite40()
    {
        List<DockEntry> l = new();
        for (var i = 0; i < DockCatalog.MaxEntries; i++)
            Assert.True(DockCatalog.TryAdd(l, "site", $"https://s{i}.com", "", out l, out _));
        Assert.False(DockCatalog.TryAdd(l, "site", "https://extra.com", "", out var after, out var erro));
        Assert.Equal(40, after.Count);
        Assert.NotEmpty(erro);
    }

    [Fact]
    public void TryAdd_NomeLongoEhCortado()
    {
        Assert.True(DockCatalog.TryAdd(null, "tecla", "f5", new string('x', 60), out var l, out _));
        Assert.Equal(DockCatalog.MaxNameLength, l[0].Nome.Length);
    }

    [Fact]
    public void TryAdd_AlvoInvalido_NaoMudaALista()
    {
        Assert.False(DockCatalog.TryAdd(null, "app", @"C:\x.exe", "", out var l, out _, _ => false));
        Assert.Empty(l);
    }

    // ---- Limite de taxa (D9) ----

    [Fact]
    public void LimiteDeTaxa_UmaAcaoACada500ms()
    {
        var r = new DockRateLimiter();
        Assert.True(r.TryAcquire(1000));
        Assert.False(r.TryAcquire(1200));
        Assert.False(r.TryAcquire(1499));
        Assert.True(r.TryAcquire(1500));
        Assert.False(r.TryAcquire(1600));
    }

    [Fact]
    public void LimiteDeTaxa_PrimeiraAcaoNoInicioDoRelogio() => Assert.True(new DockRateLimiter().TryAcquire(0));

    // ---- AppSettings ----

    [Fact]
    public void Configuracao_AcoesDock_IdaEVolta()
    {
        var s = AppSettings.Default with
        {
            AcoesDock = new List<DockEntry>
            {
                new() { Id = "app:1", Tipo = "app", Alvo = Exe, Nome = "App" },
                new() { Id = "site:1", Tipo = "site", Alvo = "https://a.com/", Nome = "A" },
            },
        };
        var again = AppSettings.Parse(s.Serialize());
        Assert.Equal(2, again.AcoesDock.Count);
        Assert.Equal(s.AcoesDock[0], again.AcoesDock[0]);
        Assert.Equal("site:1", again.AcoesDock[1].Id);
    }

    [Fact]
    public void Configuracao_ArquivoAntigoSemAcoesDock_Continua()
    {
        var s = AppSettings.Parse("{\"Versao\":1,\"FerramentasCelular\":[\"energia\"]}");
        Assert.Empty(s.AcoesDock);
        Assert.Equal(new[] { "energia" }, s.FerramentasCelular); // quem já tinha config não ganha o dock sozinho
    }

    [Fact]
    public void Configuracao_LixoNaListaDock_Sai()
    {
        var json = "{\"Versao\":1,\"AcoesDock\":[" +
                   "{\"Id\":\"app:1\",\"Tipo\":\"app\",\"Alvo\":\"C:\\\\a.exe\",\"Nome\":\"A\"}," +
                   "{\"Id\":\"app:1\",\"Tipo\":\"app\",\"Alvo\":\"C:\\\\b.exe\",\"Nome\":\"B\"}," +   // id repetido
                   "{\"Id\":\"site:1\",\"Tipo\":\"app\",\"Alvo\":\"C:\\\\c.exe\",\"Nome\":\"C\"}," +  // id não bate com o tipo
                   "{\"Id\":\"X Y\",\"Tipo\":\"site\",\"Alvo\":\"https://a.com\",\"Nome\":\"D\"}," +  // id inválido
                   "{\"Id\":\"cmd:1\",\"Tipo\":\"cmd\",\"Alvo\":\"dir\",\"Nome\":\"E\"}," +          // tipo desconhecido
                   "{\"Id\":\"tecla:1\",\"Tipo\":\"tecla\",\"Alvo\":\"\",\"Nome\":\"F\"}]}";         // alvo vazio
        var s = AppSettings.Parse(json);
        Assert.Single(s.AcoesDock);
        Assert.Equal("A", s.AcoesDock[0].Nome);
    }

    [Fact]
    public void Configuracao_MaisDe40Acoes_CortaEm40()
    {
        var many = Enumerable.Range(1, 55).Select(i => new DockEntry { Id = $"site:{i}", Tipo = "site", Alvo = "https://a.com", Nome = "s" }).ToList();
        Assert.Equal(40, (AppSettings.Default with { AcoesDock = many }).Normalized().AcoesDock.Count);
    }
}
