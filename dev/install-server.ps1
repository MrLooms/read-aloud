# Run ONCE on the server computer, in a PowerShell window opened with "Run as administrator", from the project folder:
#     powershell -ExecutionPolicy Bypass -File dev\install-server.ps1 -BackupFolder "E:\ReadAloudBackups"
# Makes Read-Aloud start with the computer, restart if it stops, and listen on port 8094 (only on this computer).
# It does not touch Skyfray, Beau Monde! or any other app.
param([string]$BackupFolder = "")
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root "pocketbase.exe"
if (-not (Test-Path $exe)) { throw "pocketbase.exe is not in $root." }

$mine = Get-ScheduledTask -TaskName "ReadAloudServer" -ErrorAction SilentlyContinue
if (-not $mine -and (Get-NetTCPConnection -LocalPort 8094 -State Listen -ErrorAction SilentlyContinue)) {
    throw "Something else is already using port 8094. Nothing was installed."
}

$action = New-ScheduledTaskAction -Execute $exe -Argument "serve --http=127.0.0.1:8094" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName "ReadAloudServer" -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName "ReadAloudServer"
Write-Host "Server task installed and started."

if ($BackupFolder -ne "") {
    $copyScript = Join-Path $PSScriptRoot "backup-copy.ps1"
    $a2 = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$copyScript`" -To `"$BackupFolder`"" -WorkingDirectory $root
    $t2 = New-ScheduledTaskTrigger -Daily -At 4:30AM
    Register-ScheduledTask -TaskName "ReadAloudBackupCopy" -Action $a2 -Trigger $t2 -Principal $principal -Force | Out-Null
    Write-Host "Backup copy installed: every day at 4:30 AM to $BackupFolder"
} else {
    Write-Host "No backup folder given, so backups stay on this computer only. Run this again with -BackupFolder when you have a drive."
}

Start-Sleep -Seconds 5
try {
    $h = Invoke-WebRequest -Uri "http://127.0.0.1:8094/api/health" -UseBasicParsing -TimeoutSec 10
    Write-Host "The server is running (status $($h.StatusCode))."
} catch {
    Write-Host "The server did not answer yet. Wait a minute and open http://127.0.0.1:8094/ to check."
}
