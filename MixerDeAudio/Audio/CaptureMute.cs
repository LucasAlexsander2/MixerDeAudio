using System;
using MixerDeAudio.Audio.CoreAudio;
using MixerDeAudio.Services;

namespace MixerDeAudio.Audio;

/// <summary>
/// Mudo do microfone padrão do PC (Fase 19, D7): lê e muda o mudo do endpoint de captura padrão e avisa quando ele muda
/// (pelo PC ou por outro app). Sem microfone, <see cref="TryRead"/> devolve falso. Seguro em qualquer thread; <see cref="Changed"/>
/// vem de uma thread de fundo do Windows. Só o <c>RealPc</c> usa, então nunca roda com <c>--teste-pc</c>.
/// </summary>
internal sealed class CaptureMute : IDisposable
{
    private readonly object _lock = new();
    private CoreEnumerator? _enumerator;
    private CoreDevice? _device;
    private CoreEndpointVolume? _volume;
    private string? _id;
    private bool _disposed;

    /// <summary>O mudo (ou o microfone padrão) mudou.</summary>
    public event Action? Changed;

    /// <summary>Lê o mudo. Falso se não há microfone (ou o Windows recusou).</summary>
    public bool TryRead(out bool muted)
    {
        muted = false;
        lock (_lock)
        {
            if (!Ensure()) return false;
            try { muted = _volume!.Mute; return true; }
            catch (Exception ex) { Log.Write($"ERRO microfone: {ex.Message}"); Drop(); return false; }
        }
    }

    /// <summary>Muda o mudo. Falso se não há microfone ou o Windows recusou.</summary>
    public bool TrySet(bool muted)
    {
        lock (_lock)
        {
            if (!Ensure()) return false;
            try { _volume!.Mute = muted; return true; }
            catch (Exception ex) { Log.Write($"ERRO microfone: {ex.Message}"); Drop(); return false; }
        }
    }

    // Reabre o endpoint se o microfone padrão trocou (ou sumiu); assina o aviso de mudança do endpoint atual
    private bool Ensure()
    {
        if (_disposed) return false;
        try
        {
            _enumerator ??= new CoreEnumerator();
            using var current = _enumerator.GetDefaultCaptureDevice();
            if (current is null) { Drop(); return false; }
            if (_volume is not null && string.Equals(_id, current.Id, StringComparison.Ordinal)) return true;
            Drop();
            var volume = current.OpenEndpointVolume();
            try { volume.Subscribe((_, _) => Changed?.Invoke()); }
            catch { volume.Dispose(); throw; }
            _volume = volume;
            _id = current.Id;
            return true;
        }
        catch (Exception ex)
        {
            Log.Write($"ERRO microfone: {ex.Message}");
            Drop();
            return false;
        }
    }

    private void Drop()
    {
        var v = _volume;
        _volume = null;
        _id = null;
        if (v is null) return;
        try { v.Unsubscribe(); } catch { /* o dispositivo pode já ter sumido */ }
        v.Dispose();
    }

    public void Dispose()
    {
        lock (_lock)
        {
            _disposed = true;
            Drop();
            _device?.Dispose();
            _device = null;
            _enumerator?.Dispose();
            _enumerator = null;
        }
    }
}
