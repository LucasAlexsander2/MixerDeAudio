using System;
using System.Runtime.InteropServices;

namespace MixerDeAudio.Pc;

/// <summary>
/// Temperatura da GPU NVIDIA em °C (Fase 19c, D40) pela NVML (<c>nvml.dll</c>, que vem com o driver), carregada com
/// <see cref="NativeLibrary"/>: sem a DLL, sem GPU NVIDIA ou qualquer falha dá "sem leitura" (nulo), sem exceção e com uma
/// linha de log só. Com <paramref name="fixedValue"/> (modo <c>--teste-pc</c>) devolve esse valor e nunca carrega a NVML.
/// Só existe com o <c>info</c> assinado (criada e descartada junto com o <see cref="PcInfoReader"/>).
/// </summary>
internal sealed unsafe class GpuTemperature : IDisposable
{
    private readonly int? _fixed;
    private readonly Action<string>? _log;
    private nint _lib;
    private nint _device;
    private bool _tried;
    private bool _ready;
    private delegate* unmanaged[Cdecl]<nint, uint, uint*, int> _getTemperature;
    private delegate* unmanaged[Cdecl]<int> _shutdown;

    public GpuTemperature(int? fixedValue = null, Action<string>? log = null)
    {
        _fixed = fixedValue;
        _log = log;
    }

    /// <summary>°C da GPU 0 ou nulo se não há leitura.</summary>
    public int? Read()
    {
        if (_fixed is { } f) return f;
        if (!_tried)
        {
            _tried = true;
            try { _ready = Open(); }
            catch (Exception ex) { Fail($"excecao ({ex.GetType().Name})"); }
        }
        if (!_ready) return null;
        try
        {
            uint t = 0;
            return _getTemperature(_device, 0, &t) == 0 ? (int)t : null; // 0 = NVML_SUCCESS; sensor 0 = GPU
        }
        catch (Exception)
        {
            _ready = false; // sem novo log: a falha já aconteceu uma vez
            return null;
        }
    }

    private bool Open()
    {
        if (!NativeLibrary.TryLoad("nvml.dll", out _lib)) return Fail("nvml.dll nao encontrada");
        if (!NativeLibrary.TryGetExport(_lib, "nvmlInit_v2", out var init)
            || !NativeLibrary.TryGetExport(_lib, "nvmlDeviceGetHandleByIndex_v2", out var byIndex)
            || !NativeLibrary.TryGetExport(_lib, "nvmlDeviceGetTemperature", out var temp)
            || !NativeLibrary.TryGetExport(_lib, "nvmlShutdown", out var shutdown))
            return Fail("funcoes da NVML ausentes");
        _getTemperature = (delegate* unmanaged[Cdecl]<nint, uint, uint*, int>)temp;
        _shutdown = (delegate* unmanaged[Cdecl]<int>)shutdown;
        var rc = ((delegate* unmanaged[Cdecl]<int>)init)();
        if (rc != 0) return Fail($"nvmlInit falhou ({rc})");
        nint dev = 0;
        rc = ((delegate* unmanaged[Cdecl]<uint, nint*, int>)byIndex)(0, &dev);
        if (rc != 0) { _shutdown(); return Fail($"GPU 0 indisponivel ({rc})"); }
        _device = dev;
        return true;
    }

    private bool Fail(string reason)
    {
        _log?.Invoke($"temperatura da GPU: sem leitura ({reason})");
        return false;
    }

    public void Dispose()
    {
        if (_ready)
        {
            _ready = false;
            try { _shutdown(); } catch (Exception) { }
        }
        if (_lib != 0)
        {
            try { NativeLibrary.Free(_lib); } catch (Exception) { }
            _lib = 0;
        }
    }
}
