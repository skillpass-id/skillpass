param(
    [switch]$Purge
)

$ErrorActionPreference = "Stop"

$BinDir = Join-Path $env:LOCALAPPDATA "FilePass2\bin"
$BinPath = Join-Path $BinDir "filepass2.exe"
$ConfigDir = Join-Path $env:USERPROFILE ".config\filepass2"

Get-Process -Name "filepass2" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

if (Test-Path $BinPath) { Remove-Item -Path $BinPath -Force -ErrorAction SilentlyContinue }
if ($Purge -and (Test-Path $ConfigDir)) {
    Remove-Item -Path $ConfigDir -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ">>> FilePass 2.0 eltavolitva (a fajljaid erintetlenul megmaradtak)."
