$ErrorActionPreference='Stop'
$base=Import-Csv "$PSScriptRoot\before.csv" -Header File,ICC,Width,Height,Ms,Hash
$after=Import-Csv "$PSScriptRoot\after.csv" -Header File,ICC,Width,Height,Ms,Hash
if($base.Count -ne 12 -or $after.Count -ne 12 -or (Compare-Object $base $after -Property File,ICC,Width,Height,Hash)){throw 'Pixel mismatch'}
"12/12 identical"
foreach($set in @($base,$after)){
    $set | Where-Object ICC -eq True | Measure-Object Ms -Average
}
