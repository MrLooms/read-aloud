# Copies the newest nightly backup (made by the server at 3:00 AM into pb_data\backups) to another folder.
#     powershell -ExecutionPolicy Bypass -File dev\backup-copy.ps1 -To "E:\ReadAloudBackups"
# Backups hold student data. Use a drive that stays at school, not a personal cloud account.
param([Parameter(Mandatory = $true)][string]$To, [int]$Keep = 30)
$ErrorActionPreference = "Stop"

$from = Join-Path (Split-Path -Parent $PSScriptRoot) "pb_data\backups"
if (-not (Test-Path $from)) { Write-Host "No backups folder yet."; exit 0 }
if (-not (Test-Path $To)) { New-Item -ItemType Directory -Path $To | Out-Null }

$newest = Get-ChildItem -Path $from -Filter *.zip | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($null -eq $newest) { Write-Host "No backup files yet."; exit 0 }
# The "ra-" prefix means the tidy-up below can only ever delete this app's copies, even in a shared folder.
$dest = Join-Path $To ("ra-" + $newest.Name)
if (-not (Test-Path $dest)) { Copy-Item -Path $newest.FullName -Destination $dest; Write-Host "Copied $($newest.Name) to $To" }
Get-ChildItem -Path $To -Filter "ra-*.zip" | Sort-Object LastWriteTime -Descending | Select-Object -Skip $Keep | Remove-Item -Force
