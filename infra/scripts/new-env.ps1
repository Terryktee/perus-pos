# Makes infra\.env with fresh secrets. Usage: .\new-env.ps1 app.example.com api.example.com
param([Parameter(Mandatory)][string]$App, [Parameter(Mandatory)][string]$Api)
$ErrorActionPreference = 'Stop'
$folder = Split-Path $PSScriptRoot
$file = Join-Path $folder '.env'
if (Test-Path $file) { throw 'infra\.env exists already. Its keys are needed to read stored data, so it is left alone.' }
function New-Key([int]$size) {
  $bytes = New-Object byte[] $size
  $source = [Security.Cryptography.RandomNumberGenerator]::Create()
  $source.GetBytes($bytes)
  [Convert]::ToBase64String($bytes).Replace('+', '-').Replace('/', '_')
}
$values = @{ APP_DOMAIN = $App; API_DOMAIN = $Api; POSTGRES_PASSWORD = New-Key 30; DJANGO_SECRET_KEY = New-Key 48; FIELD_ENCRYPTION_KEYS = New-Key 32 }
$lines = Get-Content (Join-Path $folder '.env.example') | ForEach-Object {
  $name = ($_ -split '=')[0]
  if ($values.ContainsKey($name)) { "$name=$($values[$name])" } else { $_ }
}
[IO.File]::WriteAllText($file, ($lines -join "`n") + "`n")
Write-Output 'infra\.env is made. Fill in the mail settings, and keep a copy of the file somewhere safe.'
