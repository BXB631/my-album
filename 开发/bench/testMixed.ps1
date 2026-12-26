$ErrorActionPreference = 'Stop'
& "$PSScriptRoot\..\build.ps1" -Target Mixed
Push-Location -LiteralPath "$PSScriptRoot\.."
try {
    dotnet exec '..\程序\VerifyPair.exe'
    if ($LASTEXITCODE) { throw 'Mixed media test failed' }
} finally { Pop-Location }
