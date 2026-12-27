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
    $launcher = Join-Path $root '拾光.exe'
    $source = Join-Path $src 'Launcher.cs'
    $existing = Get-Item -LiteralPath $launcher -ErrorAction SilentlyContinue
    if (!$existing -or (Get-Item -LiteralPath $source).LastWriteTimeUtc -gt $existing.LastWriteTimeUtc -or
        (Get-Item -LiteralPath $icon).LastWriteTimeUtc -gt $existing.LastWriteTimeUtc) {
        # Compile first, then overwrite in place to preserve the existing file's security label.
        $tempDir = New-Item -ItemType Directory -Path (Join-Path $bench ([Guid]::NewGuid().ToString()))
        $temp = Join-Path $tempDir.FullName '拾光.exe'
        try {
            & $compiler @common /target:winexe /r:System.Windows.Forms.dll "/out:$temp" $source
            if ($LASTEXITCODE) {throw 'Launcher build failed'}
            $bytes = [IO.File]::ReadAllBytes($temp)
            $mode = if ($existing) { [IO.FileMode]::Open } else { [IO.FileMode]::CreateNew }
            $output = [IO.File]::Open($launcher,$mode,[IO.FileAccess]::Write,[IO.FileShare]::None)
            try {
                $output.Write($bytes,0,$bytes.Length)
                $output.SetLength($bytes.Length)
            } finally { $output.Dispose() }
        } finally {
            if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp }
            [IO.Directory]::Delete($tempDir.FullName)
        }
    }
    $labels = & "$env:windir\System32\icacls.exe" $launcher
    if ($LASTEXITCODE) { throw 'Cannot verify launcher permissions' }
    if ($labels -match 'Low Mandatory Level|低强制级别|低完整性级别|S-1-16-4096\b') {
        throw "启动器为低完整性，无法正常调用桌面。请检查 $launcher 的完整性标记。"
    }
} else {
    Copy-Item -LiteralPath "$app\LumeraView.runtimeconfig.json" -Destination ([IO.Path]::ChangeExtension($out,'runtimeconfig.json')) -Force
}
