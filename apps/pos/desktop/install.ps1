# Installs or updates Perus POS for the person signed in to Windows. No administrator is needed.
# Sales, settings and keys live in %LOCALAPPDATA%\PerusPOS and are never touched.
param([string]$Folder = (Join-Path $env:LOCALAPPDATA 'Programs\Perus POS'), [switch]$NoShortcuts, [switch]$NoStart)
$ErrorActionPreference = 'Stop'
$new = Join-Path $PSScriptRoot 'app'
if (-not (Test-Path (Join-Path $new 'Perus POS.exe'))) { throw 'Unpack the whole zip file first, then start the installer again.' }
$app = Join-Path $Folder 'app'
$exe = Join-Path $app 'Perus POS.exe'
$launcher = Join-Path $app 'launcher.mjs'

if (Test-Path $exe) {
  Write-Output 'Stopping the till...'
  $stopping = Start-Process $exe -ArgumentList "`"$launcher`" --stop" -PassThru -Wait
  if ($stopping.ExitCode -ne 0) { throw 'The till did not stop. Restart the computer and start the installer again.' }
  Start-Sleep -Milliseconds 700
}
Write-Output 'Copying...'
New-Item -ItemType Directory -Force $Folder | Out-Null
$old = Join-Path $Folder 'app.old'
if (Test-Path $old) { Remove-Item -Recurse -Force $old }
# Closing programs and virus scanners may hold the folder for a moment. Nothing has changed yet, so waiting is safe.
for ($i = 0; Test-Path $app; $i++) {
  try { Rename-Item $app $old }
  catch {
    if ($i -ge 40) {
      $using = @(Get-Process | Where-Object { $_.Path -like "$app\*" } | ForEach-Object { "$($_.ProcessName) ($($_.Id))" }) -join ', '
      throw "Windows still uses the program folder, so nothing was changed. Restart the computer and start the installer again. In use by: $(if ($using) { $using } else { 'unknown' }). $_"
    }
    Start-Sleep -Milliseconds 500
  }
}
try { Copy-Item -Recurse $new $app }
catch {
  # Put the version that worked back.
  if (Test-Path $app) { Remove-Item -Recurse -Force $app }
  if (Test-Path $old) { Rename-Item $old $app }
  throw
}
# A virus scanner may hold the old files for a moment. What is left is removed by the next update.
for ($i = 0; (Test-Path $old) -and $i -lt 20; $i++) {
  Remove-Item -Recurse -Force $old -ErrorAction SilentlyContinue
  if (Test-Path $old) { Start-Sleep -Milliseconds 500 }
}
Copy-Item (Join-Path $PSScriptRoot 'uninstall.ps1') $Folder -Force

if (-not $NoShortcuts) {
  $shell = New-Object -ComObject WScript.Shell
  $places = @(
    @{ In = [Environment]::GetFolderPath('Desktop'); Extra = '' },
    @{ In = [Environment]::GetFolderPath('Programs'); Extra = '' },
    # Starts the service at sign-in, without a window, so sales waiting to be sent go out.
    @{ In = [Environment]::GetFolderPath('Startup'); Extra = ' --service' })
  foreach ($p in $places) {
    $s = $shell.CreateShortcut((Join-Path $p.In 'Perus POS.lnk'))
    $s.TargetPath = $exe
    $s.Arguments = "`"$launcher`"$($p.Extra)"
    $s.WorkingDirectory = $app
    $s.IconLocation = Join-Path $app 'icon.ico'
    $s.Description = 'Perus point of sale'
    $s.Save()
  }
}
if (-not $NoStart) { Start-Process $exe -ArgumentList "`"$launcher`"" }
Write-Output 'Perus POS is installed.'
