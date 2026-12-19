# Run ONCE on the server computer, in a PowerShell window opened with "Run as administrator", from the project folder:
#     powershell -ExecutionPolicy Bypass -File dev\install-ocr.ps1
# Sets up reading scanned books: makes the secret key, installs the reader's packages (about 120 MB, from the internet, once),
# and makes the reader start with the computer. It listens on port 8095, on this computer only (never through the tunnel).
# It does not touch Skyfray, Beau Monde! or any other app.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
$npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
if (-not $node -or -not $npm) { throw "Node.js was not found. Install it from nodejs.org (the LTS version), then run this again." }

$mine = Get-ScheduledTask -TaskName "ReadAloudOcr" -ErrorAction SilentlyContinue
if (-not $mine -and (Get-NetTCPConnection -LocalPort 8095 -State Listen -ErrorAction SilentlyContinue)) {
    throw "Something else is already using port 8095. Nothing was installed."
}

# 1. the secret key shared with PocketBase (never committed)
& $node (Join-Path $PSScriptRoot "make-ocr-key.mjs")

# 2. the reader's packages
Push-Location (Join-Path $root "ocr")
try {
    & $npm install --omit=dev --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm install did not work. Check the internet connection and run this again." }
} finally { Pop-Location }
Write-Host "1. Packages installed."

# 3. start with the computer, restart if it stops
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$(Join-Path $root 'ocr\server.mjs')`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Stop-ScheduledTask -TaskName "ReadAloudOcr" -ErrorAction SilentlyContinue
Register-ScheduledTask -TaskName "ReadAloudOcr" -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName "ReadAloudOcr"
Write-Host "2. Reader task installed and started."

for ($i = 0; $i -lt 30; $i++) {
    try {
        if ((Invoke-WebRequest -Uri "http://127.0.0.1:8095/health" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200) {
            Write-Host "The scanned-book reader is running." -ForegroundColor Green
            break
        }
    } catch { }
    Start-Sleep -Seconds 1
    if ($i -eq 29) { Write-Host "The reader did not answer. See 'If something goes wrong' in SETUP.md." -ForegroundColor Red; exit 1 }
}

# PocketBase reads ocr-key.txt when a scan is sent, so no restart is needed. Restart anyway so the new files are used.
& (Join-Path $PSScriptRoot "restart-server.ps1")
