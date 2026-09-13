param(
  [ValidateSet('cpu', 'gpu')]
  [string]$Device = 'cpu',
  [string]$RuntimeDirectory = '',
  [int]$Port = 10095,
  [switch]$PrepareOnly,
  [switch]$Update
)

$ErrorActionPreference = 'Stop'
$scriptDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectDirectory = Split-Path -Parent $scriptDirectory
$runtimeDirectory = if ($RuntimeDirectory) { $RuntimeDirectory } else { Join-Path $projectDirectory '.runtime' }
$virtualEnvironment = Join-Path $runtimeDirectory 'funasr-venv'
$pythonExecutable = Join-Path $virtualEnvironment 'Scripts\python.exe'
$dependencyMarker = Join-Path $virtualEnvironment '.dependencies-ready'
$serverDirectory = Join-Path $runtimeDirectory 'server'
$serverScript = Join-Path $serverDirectory 'funasr-server.py'
$requirements = Join-Path $serverDirectory 'funasr-requirements.txt'
$sourceServerScript = Join-Path $scriptDirectory 'funasr-server.py'
$sourceRequirements = Join-Path $scriptDirectory 'funasr-requirements.txt'
$torchRelease = '2.11.0'
$torchBuild = if ($Device -eq 'gpu') { 'cu128' } else { 'cpu' }
$torchPackageVersion = if ($Device -eq 'gpu') { "$torchRelease+$torchBuild" } else { $torchRelease }
$torchRuntimeVersion = "$torchRelease+$torchBuild"
$torchIndexUrl = if ($Device -eq 'gpu') { 'https://download.pytorch.org/whl/cu128' } else { 'https://pypi.org/simple' }

function Assert-NativeSuccess {
  param([string]$Step)
  if ($LASTEXITCODE -ne 0) {
    throw "$Step failed with exit code $LASTEXITCODE."
  }
}

function Reset-PyTorchPackages {
  # A previous interrupted or incompatible install can leave files from several
  # PyTorch releases in site-packages. pip's uninstall step does not always
  # remove those shared files on Windows, so install the matched pair from a
  # known-clean package location.
  $sitePackages = Join-Path $virtualEnvironment 'Lib\site-packages'
  if (-not (Test-Path -LiteralPath $sitePackages)) {
    return
  }

  $sitePackagesPath = (Resolve-Path -LiteralPath $sitePackages).Path
  $fixedTargets = @('torch', 'torchgen', 'torchaudio')
  $metadataTargets = Get-ChildItem -LiteralPath $sitePackagesPath -Force |
    Where-Object { $_.Name -match '^(torch|torchaudio)-.+\.dist-info$' }
  $targets = @(
    $fixedTargets | ForEach-Object { Join-Path $sitePackagesPath $_ }
  ) + @(
    $metadataTargets | ForEach-Object { $_.FullName }
  )

  foreach ($target in $targets | Select-Object -Unique) {
    if (-not (Test-Path -LiteralPath $target)) {
      continue
    }

    $resolvedTarget = (Resolve-Path -LiteralPath $target).Path
    if (-not $resolvedTarget.StartsWith($sitePackagesPath, [System.StringComparison]::OrdinalIgnoreCase)) {
      throw "Refusing to reset a package outside the isolated runtime: $resolvedTarget"
    }
    Remove-Item -LiteralPath $resolvedTarget -Recurse -Force
  }
}

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
  throw 'Python was not found. Install Python 3.10 or later.'
}

if (-not (Test-Path -LiteralPath $sourceServerScript) -or -not (Test-Path -LiteralPath $sourceRequirements)) {
  throw "Bundled FunASR runtime files are missing under: $scriptDirectory"
}

New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null
New-Item -ItemType Directory -Path $serverDirectory -Force | Out-Null

Write-Host 'Stage: preparing isolated Python environment...'

Copy-Item -LiteralPath $sourceServerScript -Destination $serverScript -Force
Copy-Item -LiteralPath $sourceRequirements -Destination $requirements -Force

if (-not (Test-Path -LiteralPath $pythonExecutable)) {
  Write-Host 'Creating an isolated Python environment...'
  python -m venv $virtualEnvironment
  Assert-NativeSuccess 'Python virtual environment creation'
}

$requirementsHash = (Get-FileHash -LiteralPath $requirements -Algorithm SHA256).Hash
$markerContent = if (Test-Path -LiteralPath $dependencyMarker) { Get-Content -LiteralPath $dependencyMarker -Raw } else { '' }
$installedHash = if ($null -eq $markerContent) { '' } else { "$markerContent".Trim() }
$expectedMarker = "$requirementsHash|torch=$torchRuntimeVersion|torchaudio=$torchRuntimeVersion"
$importsReady = $false
if ((Test-Path -LiteralPath $pythonExecutable) -and $installedHash -eq $expectedMarker -and -not $Update) {
  & $pythonExecutable -c "import funasr, kaldi_native_fbank, modelscope, numpy, soundfile, torch, torchaudio, websockets; expected='$torchRuntimeVersion'; assert torch.__version__ == expected, (torch.__version__, expected); assert torchaudio.__version__ == expected, (torchaudio.__version__, expected)" 2>$null
  $importsReady = $LASTEXITCODE -eq 0
}

if ($Update -or -not $importsReady) {
  Write-Host 'Installing or repairing the FunASR runtime dependencies...'
  & $pythonExecutable -m pip install -r $requirements
  Assert-NativeSuccess 'FunASR dependency installation'
  Write-Host "Installing the matched PyTorch and torchaudio build ($torchPackageVersion)..."
  Reset-PyTorchPackages
  & $pythonExecutable -m pip install --upgrade --force-reinstall --no-deps "torch==$torchPackageVersion" "torchaudio==$torchPackageVersion" --index-url $torchIndexUrl
  Assert-NativeSuccess 'matched PyTorch and torchaudio installation'
  Write-Host 'Stage: verifying FunASR runtime imports...'
  & $pythonExecutable -c "import funasr, kaldi_native_fbank, modelscope, numpy, soundfile, torch, torchaudio, websockets; expected='$torchRuntimeVersion'; assert torch.__version__ == expected, (torch.__version__, expected); assert torchaudio.__version__ == expected, (torchaudio.__version__, expected)"
  Assert-NativeSuccess 'FunASR runtime import verification'
  Set-Content -LiteralPath $dependencyMarker -Value $expectedMarker -Encoding Ascii
}

if ($Device -eq 'gpu') {
  Write-Host 'Stage: checking selected GPU device...'
  $cudaReady = & $pythonExecutable -c "import torch; print('yes' if torch.cuda.is_available() else 'no')"
  Assert-NativeSuccess 'CUDA availability check'
  if ($cudaReady.Trim() -ne 'yes') {
    throw 'The matched CUDA PyTorch build was installed but CUDA is still unavailable. Update the NVIDIA driver or use CPU mode.'
  }
}

& $pythonExecutable -m py_compile $serverScript
Assert-NativeSuccess 'FunASR server syntax check'

if ($PrepareOnly) {
  Write-Host 'Downloading and validating the selected FunASR models...'
  & $pythonExecutable $serverScript '--device' $Device '--prepare-only'
  Assert-NativeSuccess 'FunASR model preparation'
  Write-Host 'The FunASR runtime is ready.'
  exit 0
}

Write-Host 'Starting FunASR. The first run downloads models...'
Write-Host "Interview Copilot endpoint: ws://127.0.0.1:$Port"
$serverArguments = @(
  $serverScript,
  '--host', '127.0.0.1',
  '--port', "$Port",
  '--device', $Device
)

& $pythonExecutable @serverArguments
Assert-NativeSuccess 'FunASR server process'
