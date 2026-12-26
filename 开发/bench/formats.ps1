$fx = "$env:windir\Microsoft.NET\Framework64\v4.0.30319"
& "$fx\csc.exe" /nologo /target:exe /main:ProbeFormats /platform:x64 /optimize+ /out:bench\formats.exe /lib:"$fx\WPF" /r:PresentationFramework.dll,PresentationCore.dll,WindowsBase.dll,System.Xaml.dll Viewer.cs Live.cs bench\formats.cs
if(!$LASTEXITCODE){dotnet exec --runtimeconfig Browse.runtimeconfig.json bench\formats.exe}

