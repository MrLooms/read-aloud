# Updates the live Read-Aloud server. Run it on the server computer, in PowerShell opened "as administrator":
#     powershell -ExecutionPolicy Bypass -File dev\update-server.ps1
# It (1) makes a backup, (2) downloads the newest files from GitHub, if this folder is connected to it,
# (3) restarts Read-Aloud only and (4) checks it is working again.
# If you copy new files in by hand instead, first run it with -BackupOnly, then copy, then run it normally.
# Needs dev\server-admin.txt (line 1 = admin email, line 2 = admin password; never committed).
param([switch]$BackupOnly)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$base = "http://127.0.0.1:8094"

# 1. backup
$adminFile = Join-Path $PSScriptRoot "server-admin.txt"
if (-not (Test-Path $adminFile)) { throw "dev\server-admin.txt is missing (admin email on line 1, password on line 2)." }
$lines = Get-Content $adminFile
$login = Invoke-RestMethod -Method Post -Uri "$base/api/collections/_superusers/auth-with-password" -ContentType "application/json" `
    -Body (@{ identity = $lines[0].Trim(); password = $lines[1].Trim() } | ConvertTo-Json)
$name = "before-update-$(Get-Date -Format 'yyyy-MM-dd_HH-mm-ss').zip"
Invoke-RestMethod -Method Post -Uri "$base/api/backups" -ContentType "application/json" -Headers @{ Authorization = $login.token } `
    -Body (@{ name = $name } | ConvertTo-Json) | Out-Null
Write-Host "1. Backup made: pb_data\backups\$name"
if ($BackupOnly) { exit 0 }

# Hand-made backups are not tidied up by the server, and they hold student data, so keep only the newest 5 of these.
Get-ChildItem (Join-Path $root "pb_data\backups") -Filter "before-update-*.zip" | Sort-Object LastWriteTime -Descending |
    Select-Object -Skip 5 | Remove-Item -Force

# 2. newest files
$connected = $false
if (Test-Path (Join-Path $root ".git")) { $connected = [bool](git remote) }
if ($connected) {
    $before = (git rev-parse --short HEAD)
    git pull --ff-only
    if ($LASTEXITCODE -ne 0) { throw "git pull did not work. The server was not restarted. Ask for help before trying again." }
    Write-Host "2. Files updated ($before -> $(git rev-parse --short HEAD))"
} else {
    Write-Host "2. This folder is not connected to GitHub, so the files here now are used."
}

# The scanned-book reader's packages, when the reader is installed (quick when nothing changed).
if ($connected -and (Get-ScheduledTask -TaskName "ReadAloudOcr" -ErrorAction SilentlyContinue)) {
    Push-Location (Join-Path $root "ocr")
    try { npm.cmd install --omit=dev --no-audit --no-fund | Out-Null } finally { Pop-Location }
    Write-Host "   Reader packages checked."
}

# 3 and 4. restart and check (stops only this folder's server)
& (Join-Path $PSScriptRoot "restart-server.ps1")
if ($LASTEXITCODE -ne 0) {
    Write-Host "Your data is safe in the backup above. See 'If something goes wrong' in SETUP.md." -ForegroundColor Red
    exit 1
}
Write-Host "Update done." -ForegroundColor Green
