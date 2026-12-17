# Restarts Read-Aloud only (run as administrator). Use after changing files in pb_hooks or pb_migrations.
# It stops only the pocketbase.exe in THIS folder, so the other apps keep running.
$ErrorActionPreference = "Stop"
$exe = Join-Path (Split-Path -Parent $PSScriptRoot) "pocketbase.exe"

Stop-ScheduledTask -TaskName "ReadAloudServer" -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name = 'pocketbase.exe'" | Where-Object { $_.ExecutablePath -eq $exe } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep -Seconds 2
Start-ScheduledTask -TaskName "ReadAloudServer"

for ($i = 0; $i -lt 40; $i++) {
    try {
        if ((Invoke-WebRequest -Uri "http://127.0.0.1:8094/api/health" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200) {
            Write-Host "Read-Aloud is running." -ForegroundColor Green
            exit 0
        }
    } catch { }
    Start-Sleep -Seconds 1
}
Write-Host "Read-Aloud did NOT come back." -ForegroundColor Red
exit 1
