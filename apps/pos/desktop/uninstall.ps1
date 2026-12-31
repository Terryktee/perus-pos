# Removes the program and its shortcuts. The sales and settings in %LOCALAPPDATA%\PerusPOS stay:
# they may hold sales that have not reached the cloud, and tax records that must be kept.
param([string]$Folder = $PSScriptRoot)
$ErrorActionPreference = 'Stop'
$app = Join-Path $Folder 'app'
$exe = Join-Path $app 'Perus POS.exe'
if (-not (Test-Path $exe)) { throw "Perus POS is not installed in $Folder" }
$stopping = Start-Process $exe -ArgumentList "`"$(Join-Path $app 'launcher.mjs')`" --stop" -PassThru -Wait
if ($stopping.ExitCode -ne 0) { throw 'The till did not stop. Restart the computer and try again.' }
Start-Sleep -Milliseconds 700
foreach ($place in 'Desktop', 'Programs', 'Startup') {
  $link = Join-Path ([Environment]::GetFolderPath($place)) 'Perus POS.lnk'
  if (Test-Path $link) { Remove-Item $link }
}
Remove-Item -Recurse -Force $app
Write-Output "Perus POS is removed. Its records are still in $(Join-Path $env:LOCALAPPDATA 'PerusPOS')."
