$ErrorActionPreference = "Stop"

Write-Host ">>> Stopping SkillPass Space..." -ForegroundColor Cyan
Get-Process -Name "skillpass-space", "filepass-commander-tauri" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500

$RunKeyPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
if (Test-Path $RunKeyPath) {
    Remove-ItemProperty -Path $RunKeyPath -Name "SkillPass Space" -ErrorAction SilentlyContinue
}

$InstallDir = Join-Path $env:LOCALAPPDATA "SkillPass Space"
$Uninstaller = Join-Path $InstallDir "uninstall.exe"
if (Test-Path $Uninstaller) {
    Write-Host ">>> Running uninstaller silently..." -ForegroundColor Cyan
    Start-Process -FilePath $Uninstaller -ArgumentList "/S" -Wait
}

if (Test-Path $InstallDir) {
    Remove-Item -LiteralPath $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
}

$StartMenuFolder = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\SkillPass Space"
if (Test-Path $StartMenuFolder) {
    Remove-Item -LiteralPath $StartMenuFolder -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Green
Write-Host " SkillPass Space uninstalled." -ForegroundColor Green
Write-Host " Synced files & user data were preserved."
Write-Host "=========================================================="
