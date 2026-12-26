$fx = "$env:windir\Microsoft.NET\Framework64\v4.0.30319"
& "$fx\csc.exe" /nologo /target:exe /main:RunBench /platform:x64 /optimize+ /out:bench\large.exe /lib:"$fx\WPF" /r:PresentationFramework.dll,PresentationCore.dll,WindowsBase.dll,System.Xaml.dll Viewer.cs Live.cs bench\large.cs
if(!$LASTEXITCODE){dotnet exec --runtimeconfig Browse.runtimeconfig.json bench\large.exe}
