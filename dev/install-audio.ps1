# Run ONCE on the server computer, from the project folder, in a normal PowerShell window:
#     powershell -ExecutionPolicy Bypass -File dev\install-audio.ps1
# Sets up the speech listener used to line the audiobook up with the text: a private Python 3.12 environment in audio\.venv
# (about 3 GB of downloads, once, from the internet) with faster-whisper and the NVIDIA libraries it needs.
# It touches nothing else on the computer. The default "python" here can stay at 3.14.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# 1. Python 3.12 (the speech packages do not support 3.14 yet)
$py = $null
foreach ($candidate in @("C:\Program Files\Python312\python.exe", "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe")) {
    if (Test-Path $candidate) { $py = $candidate; break }
}
if (-not $py) {
    Write-Host "Python 3.12 was not found. Installing it with winget (it does not replace your other Python)..."
    winget install --id Python.Python.3.12 -e --scope user --accept-package-agreements --accept-source-agreements
    $py = "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe"
    if (-not (Test-Path $py)) { throw "Python 3.12 did not install. Install it from python.org (3.12.x) and run this again." }
}
Write-Host "1. Using $py"

# 2. a private environment
$venv = Join-Path $root "audio\.venv"
if (-not (Test-Path (Join-Path $venv "Scripts\python.exe"))) { & $py -m venv $venv; if ($LASTEXITCODE -ne 0) { throw "Could not make the environment." } }
$vpy = Join-Path $venv "Scripts\python.exe"
& $vpy -m pip install --upgrade pip --quiet
& $vpy -m pip install faster-whisper nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"
if ($LASTEXITCODE -ne 0) { throw "The packages did not install. Check the internet connection and run this again." }
Write-Host "2. Packages installed."

# 3. a quick check that the GPU is used (downloads the small speech model, about 250 MB, the first time)
$test = Join-Path $env:TEMP "ra-audio-check.py"
@'
import os, sys, glob
for base in sys.path:
    for d in glob.glob(os.path.join(base, "nvidia", "*", "bin")):
        try: os.add_dll_directory(d)
        except Exception: pass
        os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
import ctranslate2
n = ctranslate2.get_cuda_device_count()
print("GPUs usable by the speech listener:", n)
if n:
    from faster_whisper import WhisperModel
    WhisperModel("tiny.en", device="cuda", compute_type="float16")
    print("The speech model loads on the GPU.")
'@ | Set-Content -Encoding utf8 $test
& $vpy $test
Remove-Item $test -ErrorAction SilentlyContinue
Write-Host ""
Write-Host "Done. To try one recording:  audio\.venv\Scripts\python.exe audio\transcribe.py chapter01.mp3 out.json"
