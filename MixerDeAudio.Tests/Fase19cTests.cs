using System.Text.Json;
using MixerDeAudio.Audio;
using MixerDeAudio.Pc;
using MixerDeAudio.Remote;

namespace MixerDeAudio.Tests;

/// <summary>Fase 19c (D38, D39, D40): linha do tempo da mídia, comando buscar e temperatura da GPU na mensagem info.</summary>
public class Fase19cTests
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 22, 12, 0, 0, TimeSpan.Zero);

    // ---- buscar (D39) ----

    [Theory]
    [InlineData("{\"t\":\"buscar\",\"app\":\"midia:x!y\",\"s\":125.5}", 125.5)]
    [InlineData("{\"t\":\"buscar\",\"app\":\"k\",\"s\":0}", 0)]
    [InlineData("{\"t\":\"buscar\",\"app\":\"k\",\"s\":86400}", 86400)]
    public void Buscar_Valido_EhLido(string json, double esperado)
    {
        Assert.Equal(ParseStatus.Ok, RemoteProtocol.ParseCommand(json, out var c));
        var seek = Assert.IsType<MediaSeekCommand>(c);
        Assert.Equal(esperado, seek.Seconds);
        Assert.NotEmpty(seek.App);
        Assert.Null(RemoteCommandGroups.GroupOf(c!));
    }

    [Theory]
    [InlineData("{\"t\":\"buscar\",\"app\":\"k\",\"s\":-1}")]
    [InlineData("{\"t\":\"buscar\",\"app\":\"k\",\"s\":86401}")]
    [InlineData("{\"t\":\"buscar\",\"app\":\"k\",\"s\":\"10\"}")]
    [InlineData("{\"t\":\"buscar\",\"app\":\"k\"}")]
    [InlineData("{\"t\":\"buscar\",\"s\":10}")]
    [InlineData("{\"t\":\"buscar\",\"app\":\"\",\"s\":10}")]
    public void Buscar_Invalido(string json)
    {
        Assert.Equal(ParseStatus.InvalidFields, RemoteProtocol.ParseCommand(json, out var c));
        Assert.Null(c);
    }

    // ---- linha do tempo (D38) ----

    [Fact]
    public void Posicao_Tocando_Avanca()
        => Assert.Equal(40.0, MediaInfo.PositionNow(30, 200, true, T0, T0.AddSeconds(10)), 3);

    [Fact]
    public void Posicao_Pausado_NaoAvanca()
        => Assert.Equal(30.0, MediaInfo.PositionNow(30, 200, false, T0, T0.AddSeconds(10)), 3);

    [Fact]
    public void Posicao_CortaNaDuracao()
        => Assert.Equal(200.0, MediaInfo.PositionNow(195, 200, true, T0, T0.AddSeconds(60)), 3);

    [Fact]
    public void Posicao_NuncaNegativa_ESemInstanteNaoAvanca()
    {
        Assert.Equal(0.0, MediaInfo.PositionNow(-5, 200, false, null, T0));
        Assert.Equal(30.0, MediaInfo.PositionNow(30, 200, true, null, T0), 3);
        Assert.Equal(30.0, MediaInfo.PositionNow(30, 200, true, T0.AddSeconds(5), T0), 3); // relógio voltou: não retrocede
    }

    [Fact]
    public void Posicao_SemDuracao_SoNaoNegativa()
        => Assert.Equal(12.0, MediaInfo.PositionNow(10, 0, true, T0, T0.AddSeconds(2)), 3);

    [Fact]
    public void MediaInfo_PositionAtNow_UsaOsCampos()
    {
        var m = new MediaInfo("a", "t", "x", MediaStatus.Playing, false, false, true, null, 10, 100, true, T0);
        Assert.Equal(15.0, m.PositionAtNow(T0.AddSeconds(5)), 3);
    }

    [Fact]
    public void Estado_Midia_TemPosDurBuscar()
    {
        var estado = new RemoteState(Array.Empty<RemoteOutput>(), true, 10, false, new[]
        {
            new RemoteApp("0123456789abcdef", "k", "Player", 50, false, false, Array.Empty<RemoteRoute>(),
                new RemoteMedia("Faixa", "Art", true, true, true, true, 83.26, 215, true)),
            new RemoteApp("fedcba9876543210", "j", "Outro", 50, false, false, Array.Empty<RemoteRoute>(),
                new RemoteMedia("B", "", false, false, true, false)),
        });
        using var doc = JsonDocument.Parse(RemoteProtocol.BuildState(estado));
        var apps = doc.RootElement.GetProperty("apps");
        var m = apps[0].GetProperty("midia");
        Assert.Equal(83.3, m.GetProperty("pos").GetDouble(), 3);
        Assert.Equal(215, m.GetProperty("dur").GetDouble(), 3);
        Assert.True(m.GetProperty("buscar").GetBoolean());
        var n = apps[1].GetProperty("midia");
        Assert.Equal(0, n.GetProperty("pos").GetDouble());
        Assert.Equal(0, n.GetProperty("dur").GetDouble());
        Assert.False(n.GetProperty("buscar").GetBoolean());
    }

    // ---- temperatura (D40) ----

    [Fact]
    public void Info_TemTgpuETcpu()
    {
        using var com = JsonDocument.Parse(RemoteProtocol.BuildInfo(new PcInfoSnapshot(5, 1, 2, 3, null, false, 4, 5, 10, 58)));
        Assert.Equal(58, com.RootElement.GetProperty("tgpu").GetInt32());
        Assert.Equal(JsonValueKind.Null, com.RootElement.GetProperty("tcpu").ValueKind);
        using var sem = JsonDocument.Parse(RemoteProtocol.BuildInfo(new PcInfoSnapshot(5, 1, 2, 3, null, false, 4, 5)));
        Assert.Equal(JsonValueKind.Null, sem.RootElement.GetProperty("tgpu").ValueKind);
        Assert.Equal(JsonValueKind.Null, sem.RootElement.GetProperty("tcpu").ValueKind);
    }

    [Fact]
    public void GpuTemperature_ModoTeste_Devolve55SemCarregarNvml()
    {
        var logs = new List<string>();
        using var t = new GpuTemperature(PcInfoRules.TestGpuTemp, logs.Add);
        Assert.Equal(55, t.Read());
        Assert.Equal(55, t.Read());
        Assert.Empty(logs); // nenhuma tentativa de carregar a NVML
    }

    /// <summary>Manual (fora da bateria): só roda com MIXER_GPU_MANUAL=1. Lê a temperatura real e a escreve no arquivo de MIXER_GPU_MANUAL_OUT.</summary>
    [Fact]
    public void Manual_GpuTemperature_LeituraReal()
    {
        if (Environment.GetEnvironmentVariable("MIXER_GPU_MANUAL") != "1") return;
        var logs = new List<string>();
        using var t = new GpuTemperature(null, logs.Add);
        var v = t.Read();
        var saida = Environment.GetEnvironmentVariable("MIXER_GPU_MANUAL_OUT");
        if (!string.IsNullOrEmpty(saida)) File.WriteAllText(saida, $"tgpu={v?.ToString() ?? "null"} logs={string.Join("|", logs)}");
        Assert.NotNull(v);
    }
}
