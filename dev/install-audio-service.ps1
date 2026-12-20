# Run ONCE on the server computer, in a PowerShell window opened with "Run as administrator", from the project folder, AFTER dev\install-audio.ps1:
#     powershell -ExecutionPolicy Bypass -File dev\install-audio-service.ps1
# Makes the secret key, downloads the speech model into audio\.cache (about 1.5 GB, once), and makes the audiobook listener start with the
# computer. It listens on port 8093, on this computer only (never through the tunnel). It does not touch any other app.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "Node.js was not found. Install it from nodejs.org (the LTS version), then run this again." }
$vpy = Join-Path $root "audio\.venv\Scripts\python.exe"
if (-not (Test-Path $vpy)) { throw "Run dev\install-audio.ps1 first." }

$mine = Get-ScheduledTask -TaskName "ReadAloudAudio" -ErrorAction SilentlyContinue
if (-not $mine -and (Get-NetTCPConnection -LocalPort 8093 -State Listen -ErrorAction SilentlyContinue)) {
    throw "Something else is already using port 8093. Nothing was installed."
}

# 1. the secret key shared with PocketBase (never committed)
& $node (Join-Path $PSScriptRoot "make-audio-key.mjs")

# 2. the speech model, kept inside the project folder so the background task finds it (it does not run as you)
$env:HF_HOME = Join-Path $root "audio\.cache\hf"
$pre = Join-Path $env:TEMP "ra-audio-model.py"
@'
from faster_whisper.utils import download_model
print("Downloading the speech model (once)...")
download_model("medium.en")
print("Done.")
'@ | Set-Content -Encoding utf8 $pre
& $vpy $pre
if ($LASTEXITCODE -ne 0) { throw "The speech model did not download. Check the internet connection and run this again." }
Remove-Item $pre -ErrorAction SilentlyContinue
Write-Host "1. Key made and speech model ready."

# 3. start with the computer, restart if it stops
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$(Join-Path $root 'audio\server.mjs')`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Stop-ScheduledTask -TaskName "ReadAloudAudio" -ErrorAction SilentlyContinue
Register-ScheduledTask -TaskName "ReadAloudAudio" -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName "ReadAloudAudio"
Write-Host "2. Listener task installed and started."

for ($i = 0; $i -lt 30; $i++) {
    try {
        if ((Invoke-WebRequest -Uri "http://127.0.0.1:8093/health" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200) {
            Write-Host "The audiobook listener is running." -ForegroundColor Green
            break
        }
    } catch { }
    Start-Sleep -Seconds 1
    if ($i -eq 29) { Write-Host "The listener did not answer. See 'If something goes wrong' in SETUP.md." -ForegroundColor Red; exit 1 }
}
& (Join-Path $PSScriptRoot "restart-server.ps1")
