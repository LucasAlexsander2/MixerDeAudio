using System;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using MixerDeAudio.Audio;
using MixerDeAudio.Pc;
using MixerDeAudio.Services;
using MixerDeAudio.ViewModels;

namespace MixerDeAudio.Flyout;

/// <summary>Página de configurações dentro da janelinha (P1, D9). Criada só quando abre e solta ao voltar.</summary>
public sealed partial class SettingsView : UserControl
{
    internal SettingsViewModel Model { get; }

    /// <summary>Pedido de voltar à página principal (botão voltar ou Esc).</summary>
    public event Action? BackRequested;

    private readonly IntPtr _hwnd;

    internal SettingsView(SettingsStore store, DeviceTracker devices, Remote.RemoteServer? remote = null, IntPtr hwnd = default)
    {
        _hwnd = hwnd;
        Model = new SettingsViewModel(store, devices, remote, App.Updates, App.CurrentVersion);
        InitializeComponent();
        FavoriteList.ItemsSource = Model.Favorites;
        NotesList.ItemsSource = Model.NoteItems;
    }

    private void OnNewCodeClick(object sender, RoutedEventArgs e) => Model.NewCode();

    private void OnDisconnectClick(object sender, RoutedEventArgs e) => Model.Disconnect();

    private void OnForgetPhoneClick(object sender, RoutedEventArgs e)
    {
        if ((sender as FrameworkElement)?.Tag is string hash) Model.ForgetPhone(hash);
    }

    private void OnShortcutsFolderClick(object sender, RoutedEventArgs e) => Model.OpenShortcutsFolder();

    // ---- Stream Dock (Fase 19, D8): cadastro validado no PC ----

    private void OnDockRemoveClick(object sender, RoutedEventArgs e)
    {
        if ((sender as FrameworkElement)?.Tag is string id) Model.RemoveDock(id);
    }

    private void OnDockAddSiteClick(object sender, RoutedEventArgs e)
    {
        if (Model.AddDock(DockCatalog.TypeSite, DockSiteBox.Text)) DockSiteBox.Text = "";
    }

    private void OnDockAddKeyClick(object sender, RoutedEventArgs e)
    {
        if (Model.AddDock(DockCatalog.TypeKey, DockKeyBox.Text)) DockKeyBox.Text = "";
    }

    /// <summary>
    /// Escolhe o <c>.exe</c> ou <c>.lnk</c> e cadastra na hora (o seletor tira o foco da janelinha, que pode fechar; por isso
    /// o arquivo escolhido é cadastrado direto, sem passar por uma caixa de texto).
    /// </summary>
    private async void OnDockAddAppClick(object sender, RoutedEventArgs e)
    {
        try
        {
            var picker = new Windows.Storage.Pickers.FileOpenPicker();
            WinRT.Interop.InitializeWithWindow.Initialize(picker, _hwnd);
            picker.FileTypeFilter.Add(".exe");
            picker.FileTypeFilter.Add(".lnk");
            var file = await picker.PickSingleFileAsync();
            if (file is not null) Model.AddDock(DockCatalog.TypeApp, file.Path);
        }
        catch (Exception ex)
        {
            Log.Write($"ERRO dock: seletor de arquivo: {ex.Message}");
        }
    }

    private void OnUpdateCheckClick(object sender, RoutedEventArgs e) => Model.CheckNow();

    private void OnUpdateDownloadClick(object sender, RoutedEventArgs e) => Model.DownloadUpdate();

    private void OnUpdateRestartClick(object sender, RoutedEventArgs e) => Model.RestartToUpdate();

    private void OnBackClick(object sender, RoutedEventArgs e) => BackRequested?.Invoke();

    /// <summary>Solta os ouvintes do modelo ao voltar ou fechar.</summary>
    public void Release()
    {
        FavoriteList.ItemsSource = null;
        NotesList.ItemsSource = null;
        Model.Dispose();
    }
}
