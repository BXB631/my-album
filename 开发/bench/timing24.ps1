param([ValidateSet('FolderFast','FullRes')][string]$Viewer='FullRes')
Set-Location "$PSScriptRoot\.."
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
function Read-Labels { $script:buttons=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::Button)); ($buttons | ForEach-Object {$_.Current.Name}) -join ' ' }
function Invoke-ViewerButton($name){$b=$buttons | Where-Object {$_.Current.Name.StartsWith($name)} | Select-Object -First 1; if($b){$b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()}}
$file=(Get-ChildItem ..\我的相册\testmedia\202607\*7168.HEIC).FullName
$p=Start-Process dotnet -ArgumentList "exec $Viewer.exe $file" -WindowStyle Hidden -PassThru
$sw=[Diagnostics.Stopwatch]::StartNew()
do{Start-Sleep -Milliseconds 30;$p.Refresh()}while($p.MainWindowTitle -notlike '*7168*' -and $sw.ElapsedMilliseconds -lt 13000)
$sw.ElapsedMilliseconds;$p.MainWindowTitle;$p.MainWindowHandle
$root=[System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
Read-Labels
$files=(Get-ChildItem ..\我的相册\testmedia\202607 -File | Where-Object {$_.Extension -in '.HEIC','.PNG','.JPG','.JPEG'}).Name
$k=[Array]::IndexOf($files,[io.path]::GetFileName($file));$k
Start-Sleep 4
foreach($n in 14,-6){
$b=if($n -gt 0){'→'}else{'←'}
$results=@()
for($j=0;$j -lt [math]::Abs($n);$j++){
$sw.Restart();Invoke-ViewerButton $b;$k+=[math]::Sign($n)
while(!$root.Current.Name.Contains($files[$k]) -and $sw.ElapsedMilliseconds -lt 850){Start-Sleep -Milliseconds 20}
$t=$root.Current.Name
$ms=if($t.Contains($files[$k])){$sw.ElapsedMilliseconds}else{-1};$results+=$ms
if($sw.ElapsedMilliseconds -lt 850){Start-Sleep -Milliseconds (850-$sw.ElapsedMilliseconds)}
}
"$n : $results $t"}
Start-Sleep 4;$root.Current.Name
