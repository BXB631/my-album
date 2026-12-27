param([ValidateSet('App','Design','Home','Video','Mixed','Loading','Settings')][string]$Target = 'App')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root '程序'
$bench = Join-Path $PSScriptRoot 'bench'
$src = Join-Path $PSScriptRoot 'src'
$fx = "$env:windir\Microsoft.NET\Framework64\v4.0.30319"
$compiler = "$fx\csc.exe"
$icon = "$app\gallery\assets\icon.ico"
$common = @('/nologo','/codepage:65001','/platform:x64','/optimize+',"/win32icon:$icon")
$refs = @("/lib:$fx\WPF", "/r:$PSScriptRoot\sdk\lib\net462\Microsoft.Web.WebView2.Core.dll", "/r:$PSScriptRoot\sdk\lib\net462\Microsoft.Web.WebView2.Wpf.dll",
    '/r:System.Drawing.dll,PresentationFramework.dll,PresentationCore.dll,WindowsBase.dll,System.Xaml.dll')
$sources = 'Live.cs','Video.cs','VideoSurface.cs','ViewerDesign.cs','ViewerEdges.cs','Filmstrip.cs','ViewerPage.cs','Home.cs','Preferences.cs' | ForEach-Object {Join-Path $src $_}
$sources += Join-Path $src 'FileActions.cs'
$sources += Join-Path $src 'LumeraShell.cs'
$viewer = Join-Path $src 'Viewer.cs'
$out = "$app\LumeraView.exe"
$mode = @('/target:winexe')
if ($Target -eq 'Mixed') {
    $mode = @('/target:exe','/main:VerifyPair')
    $sources += "$bench\VerifyPair.cs"
    $out = "$app\VerifyPair.exe"
} elseif ($Target -ne 'App') {
    if ($Target -eq 'Settings') { $common += '/define:SETTINGS_TEST'; $sources += "$bench\Transitions.cs","$bench\ViewerInteraction.cs","$bench\WindowCheck.cs" }
    $actions = @{
        Settings = 'StartHome(shell);CheckSettings();'
        Loading = 'StartHome(shell);CheckLoading();'
        Design = 'StartHome(shell);CheckDesign();'
        Home = 'StartHome(shell);CheckHome();'
        Video = 'viewerPanel.Visibility=Visibility.Visible;TestColor();'
    }
    $body = Get-Content -LiteralPath $viewer -Raw -Encoding utf8
    if (!$body.Contains('else StartHome(shell);')) {throw 'Viewer startup changed'}
    $viewer = "$bench\$Target.generated.cs"
    $body.Replace('else StartHome(shell);',('else {' + $actions[$Target] + '}')) |
        Set-Content -LiteralPath $viewer -Encoding utf8
    $sources += "$bench\$($Target)Check.cs"
    $out = "$app\$($Target)Check.exe"
}
& $compiler @common @mode "/out:$out" @refs $viewer @sources
if ($LASTEXITCODE) {throw "Build failed: $Target"}
if ($Target -eq 'App') {
    & $compiler @common /target:winexe /r:System.Windows.Forms.dll "/out:$root\拾光.exe" "$src\Launcher.cs"
    if ($LASTEXITCODE) {throw 'Launcher build failed'}
} else {
    Copy-Item -LiteralPath "$app\LumeraView.runtimeconfig.json" -Destination ([IO.Path]::ChangeExtension($out,'runtimeconfig.json')) -Force
}
