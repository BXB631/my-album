$fx = "$env:windir\Microsoft.NET\Framework64\v4.0.30319"
& "$fx\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /out:"$PSScriptRoot\AlbumMedia.exe" /lib:"$fx\WPF" /r:PresentationFramework.dll,PresentationCore.dll,WindowsBase.dll,System.Xaml.dll "$PSScriptRoot\Viewer.cs" "$PSScriptRoot\Live.cs" "$PSScriptRoot\Video.cs"
if ($LASTEXITCODE) {throw "Build failed"}






