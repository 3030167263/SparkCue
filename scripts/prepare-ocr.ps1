param(
  [string]$RuntimeDirectory = '',
  [switch]$PrepareOnly,
  [switch]$Update
)

$ErrorActionPreference = 'Stop'
$scriptDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectDirectory = Split-Path -Parent $scriptDirectory
$runtimeDirectory = if ($RuntimeDirectory) { $RuntimeDirectory } else { Join-Path $projectDirectory '.runtime\ocr' }
$virtualEnvironment = Join-Path $runtimeDirectory 'ocr-venv'
$pythonExecutable = Join-Path $virtualEnvironment 'Scripts\python.exe'
$dependencyMarker = Join-Path $virtualEnvironment '.dependencies-ready'
$requirements = Join-Path $scriptDirectory 'ocr-requirements.txt'
$workerScript = Join-Path $scriptDirectory 'ocr-worker.py'

function Assert-NativeSuccess {
  param([string]$Step)
  if ($LASTEXITCODE -ne 0) {
    throw "$Step failed with exit code $LASTEXITCODE."
  }
}

if (-not (Test-Path -LiteralPath $pythonExecutable) -and -not (Get-Command python -ErrorAction SilentlyContinue)) {
  throw 'Python was not found. Install Python 3.9 or later.'
}

if (-not (Test-Path -LiteralPath $requirements) -or -not (Test-Path -LiteralPath $workerScript)) {
  throw "Bundled OCR runtime files are missing under: $scriptDirectory"
}

New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null
if (-not (Test-Path -LiteralPath $pythonExecutable)) {
  Write-Host 'Creating an isolated OCR Python environment...'
  python -m venv $virtualEnvironment
  Assert-NativeSuccess 'OCR Python virtual environment creation'
}

$requirementsHash = (Get-FileHash -LiteralPath $requirements -Algorithm SHA256).Hash
$workerHash = (Get-FileHash -LiteralPath $workerScript -Algorithm SHA256).Hash
$expectedMarker = "$requirementsHash-$workerHash-paddlepaddle-3.3.0"
$markerContent = if (Test-Path -LiteralPath $dependencyMarker) { Get-Content -LiteralPath $dependencyMarker -Raw } else { '' }
$installedMarker = if ($null -eq $markerContent) { '' } else { "$markerContent".Trim() }
$markerRequirementsHash = if ($installedMarker.Length -ge 64) { $installedMarker.Substring(0, 64) } else { '' }
$importsReady = $false
if (-not $Update) {
  # Paddle can emit a harmless Windows probe warning on stderr while importing successfully.
  # Start-Process keeps that warning from being promoted to a terminating PowerShell error.
  $importProbe = Start-Process -FilePath $pythonExecutable -ArgumentList @('-c', '"import paddle, paddleocr, pypdfium2, PIL"') -NoNewWindow -PassThru -Wait
  $importsReady = $importProbe.ExitCode -eq 0
}

if ($importsReady -and $installedMarker -ne $expectedMarker) {
  Write-Host 'An existing local OCR runtime was found. Verifying it and repairing its readiness marker without re-downloading dependencies...'
}

# A missing marker can be caused by an interrupted model-validation step, even after the
# Python environment and packages have already been installed.  Do not download hundreds
# of megabytes again in that situation.  A requirements-file change or an explicit update
# still performs the normal dependency refresh.
if ($Update -or -not $importsReady -or ($markerRequirementsHash -and $markerRequirementsHash -ne $requirementsHash)) {
  Write-Host 'Installing the local PaddleOCR runtime...'
  & $pythonExecutable -m pip install --upgrade pip
  Assert-NativeSuccess 'pip upgrade'
  & $pythonExecutable -m pip install 'paddlepaddle==3.3.0' -i 'https://www.paddlepaddle.org.cn/packages/stable/cpu/'
  Assert-NativeSuccess 'PaddlePaddle CPU installation'
  & $pythonExecutable -m pip install -r $requirements
  Assert-NativeSuccess 'PaddleOCR dependency installation'
}

& $pythonExecutable -m py_compile $workerScript
Assert-NativeSuccess 'OCR worker syntax check'

if ($PrepareOnly) {
  Write-Host 'Downloading and validating PP-OCRv5 mobile models...'
  & $pythonExecutable $workerScript '--prepare'
  Assert-NativeSuccess 'PaddleOCR model preparation'
  Set-Content -LiteralPath $dependencyMarker -Value $expectedMarker -Encoding Ascii
  Write-Host 'The local OCR runtime is ready.'
  exit 0
}

Set-Content -LiteralPath $dependencyMarker -Value $expectedMarker -Encoding Ascii
Write-Host 'The OCR runtime is installed. Use ocr-worker.py to process documents.'
