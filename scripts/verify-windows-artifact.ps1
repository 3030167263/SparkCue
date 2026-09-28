param(
  [string]$ExecutablePath = 'dist\SparkCue 0.5.5.exe',
  [string]$ExpectedVersion = '0.5.5',
  [switch]$AllowUnsignedTestBuild
)

$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
$candidate = if ([System.IO.Path]::IsPathRooted($ExecutablePath)) {
  $ExecutablePath
} else {
  Join-Path $projectDirectory $ExecutablePath
}
$file = Get-Item -LiteralPath $candidate -ErrorAction Stop
if ($file.Extension -ne '.exe') {
  throw "Expected an EXE file: $($file.FullName)"
}

$securityModule = Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1'
Import-Module -Name $securityModule -ErrorAction Stop
$signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
$stream = [System.IO.File]::OpenRead($file.FullName)
$sha = [System.Security.Cryptography.SHA256]::Create()
try {
  $hash = [System.BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
} finally {
  $sha.Dispose()
  $stream.Dispose()
}
Add-Type -AssemblyName System.Drawing
$icon = [System.Drawing.Icon]::ExtractAssociatedIcon($file.FullName)
try {
  $iconPresent = $null -ne $icon -and $icon.Width -gt 0 -and $icon.Height -gt 0
} finally {
  if ($null -ne $icon) { $icon.Dispose() }
}

$versionMatches = $file.VersionInfo.ProductVersion -eq $ExpectedVersion -and
  $file.VersionInfo.FileVersion -like "$ExpectedVersion*"
$signatureValid = $signature.Status -eq [System.Management.Automation.SignatureStatus]::Valid
$passed = $versionMatches -and $iconPresent -and ($signatureValid -or $AllowUnsignedTestBuild)

[pscustomobject]@{
  passed = [bool]$passed
  testBuildOnly = [bool]($AllowUnsignedTestBuild -and -not $signatureValid)
  executable = $file.FullName
  bytes = $file.Length
  sha256 = $hash
  expectedVersion = $ExpectedVersion
  productVersion = $file.VersionInfo.ProductVersion
  fileVersion = $file.VersionInfo.FileVersion
  versionMatches = [bool]$versionMatches
  iconExtracted = [bool]$iconPresent
  signatureStatus = "$($signature.Status)"
  signerSubject = if ($signature.SignerCertificate) { $signature.SignerCertificate.Subject } else { $null }
  signerThumbprint = if ($signature.SignerCertificate) { $signature.SignerCertificate.Thumbprint } else { $null }
} | ConvertTo-Json -Depth 4

if (-not $passed) { exit 1 }
