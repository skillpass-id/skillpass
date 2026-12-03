param(
    [switch]$Purge
)

$ErrorActionPreference = "Stop"

$BinDir = Join-Path $env:LOCALAPPDATA "SkillPass\bin"
$BinPath = Join-Path $BinDir "skillpass.exe"
$LegacyBinPath = Join-Path (Join-Path $env:LOCALAPPDATA "FilePass2\bin") "filepass2.exe"
$ConfigDir = Join-Path $env:USERPROFILE ".config\skillpass"
$LegacyConfigDir = Join-Path $env:USERPROFILE ".config\filepass2"

Get-Process -Name "skillpass" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-Process -Name "filepass2" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

if (Test-Path $BinPath) { Remove-Item -Path $BinPath -Force -ErrorAction SilentlyContinue }
if (Test-Path $LegacyBinPath) { Remove-Item -Path $LegacyBinPath -Force -ErrorAction SilentlyContinue }
if ($Purge) {
    if (Test-Path $ConfigDir) { Remove-Item -Path $ConfigDir -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path $LegacyConfigDir) { Remove-Item -Path $LegacyConfigDir -Recurse -Force -ErrorAction SilentlyContinue }
}

Write-Host ">>> SkillPass eltavolitva (a fajljaid erintetlenul megmaradtak)."
