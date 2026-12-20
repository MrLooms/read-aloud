# Checks that Read-Aloud is set up and working on this computer. Safe to run any time: it changes nothing.
#   powershell -ExecutionPolicy Bypass -File dev\check-server.ps1
# Add -TestAi to also make one tiny real call to the AI (a few hundredths of a cent, sends only the word "ping").
param([switch]$TestAi)

$root = Split-Path -Parent $PSScriptRoot
$bad = 0
function Ok($m)   { Write-Host ("  ok    " + $m) -ForegroundColor Green }
function Bad($m)  { Write-Host ("  FAIL  " + $m) -ForegroundColor Red; $script:bad++ }
function Note($m) { Write-Host ("  --    " + $m) -ForegroundColor Yellow }
function Key($name) {
  $p = Join-Path $root $name
  if (-not (Test-Path $p)) { return $null }
  return (Get-Content $p -Raw).Trim()
}

Write-Host "Read-Aloud check, folder $root"
try { $v = (git -C $root log -1 --format="%h %s") ; Note "version: $v" } catch { }

Write-Host "`nServer"
foreach ($t in 'ReadAloudServer', 'ReadAloudOcr', 'ReadAloudAudio') {
  $task = Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue
  if ($task) { if ($task.State -eq 'Running') { Ok "task $t is running" } else { Bad "task $t exists but is $($task.State). Run dev\restart-server.ps1" } }
  elseif ($t -eq 'ReadAloudServer') { Bad "task $t not found. Run dev\install-server.ps1" }
  elseif ($t -eq 'ReadAloudAudio') { Note "task $t not found (audiobook matching is off until dev\install-audio-service.ps1 is run)" }
  else { Note "task $t not found (scanned books are off until dev\install-ocr.ps1 is run)" }
}
try { $h = Invoke-RestMethod -Uri 'http://127.0.0.1:8094/api/health' -TimeoutSec 5; Ok "PocketBase answers on port 8094" } catch { Bad "PocketBase does not answer on port 8094" }
try { $h = Invoke-RestMethod -Uri 'http://127.0.0.1:8095/health' -TimeoutSec 5; Ok "scanned-book reader answers on port 8095" } catch { Note "scanned-book reader does not answer on port 8095" }
try { $r = Invoke-WebRequest -Uri 'https://read.learningwithloomer.ca/api/health' -UseBasicParsing -TimeoutSec 10; Ok "public address answers (HTTP $($r.StatusCode))" } catch { Bad "public address read.learningwithloomer.ca does not answer. Check the Cloudflare tunnel" }

Write-Host "`nKeys"
try { $h = Invoke-RestMethod -Uri 'http://127.0.0.1:8093/health' -TimeoutSec 5; Ok "audiobook listener answers on port 8093" } catch { Note "audiobook listener does not answer on port 8093" }
$audioKey = Key 'audio-key.txt'
if ($audioKey -and $audioKey.Length -ge 32) { Ok "audio-key.txt is there" } else { Note "audio-key.txt missing or too short (audiobook off)" }
$ocrKey = Key 'ocr-key.txt'
if ($ocrKey -and $ocrKey.Length -ge 32) { Ok "ocr-key.txt is there" } else { Note "ocr-key.txt missing or too short (scanned books off)" }
$portal = Key 'portal-key.txt'
if ($portal -and $portal.Length -ge 32) { Ok "portal-key.txt is there" } else { Note "portal-key.txt missing or too short (portal password reset off)" }
$ai = Key 'ai-key.txt'
if (-not $ai) { Note "ai-key.txt not found at $root\ai-key.txt (AI clean-up off)" }
elseif ($ai.Length -lt 20) { Bad "ai-key.txt is there but looks too short. It should hold only the API key on one line" }
elseif ($ai -match '\s') { Bad "ai-key.txt has spaces or several lines in it. It should hold only the key" }
else { Ok "ai-key.txt is there ($($ai.Length) characters)" }

if ($TestAi) {
  Write-Host "`nAI test"
  if (-not $ai) { Bad "no ai-key.txt, nothing to test" }
  else {
    $body = @{ model = 'claude-haiku-5-5'; max_tokens = 16; thinking = @{ type = 'disabled' }; messages = @(@{ role = 'user'; content = 'ping' }) } | ConvertTo-Json -Depth 5
    try {
      $res = Invoke-RestMethod -Uri 'https://api.anthropic.com/v1/messages' -Method Post -TimeoutSec 60 -ContentType 'application/json' -Body $body -Headers @{ 'x-api-key' = $ai; 'anthropic-version' = '2026-10-21' }
      Ok "the AI answered with claude-haiku-5-5 (used $($res.usage.input_tokens) input and $($res.usage.output_tokens) output tokens)"
    } catch {
      $code = 0; try { $code = [int]$_.Exception.Response.StatusCode } catch { }
      if ($code -eq 401 -or $code -eq 403) { Bad "the AI key was not accepted (HTTP $code). Check the key" }
      elseif ($code -eq 400) { Bad "the AI refused the request (HTTP 400). Possibly no credit on the account, or a changed API: tell the developer. $($_.ErrorDetails.Message)" }
      elseif ($code -eq 429) { Bad "the AI says too many requests (HTTP 429). Wait and try again" }
      elseif ($code -gt 0) { Bad "the AI gave HTTP $code. $($_.ErrorDetails.Message)" }
      else { Bad "this computer could not reach api.anthropic.com. Check the internet connection" }
    }
  }
} else { Note "add -TestAi to check the AI key with one tiny real call" }

Write-Host ""
if ($bad) { Write-Host "$bad problem(s) found." -ForegroundColor Red; exit 1 } else { Write-Host "No problems found." -ForegroundColor Green }
