param([string]$OutputDirectory = (Join-Path $PSScriptRoot '../work/0.5.17/asr-codeswitch'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$samples = @(
  @{ id = 'chinese-base'; voice = 'Microsoft Huihui Desktop'; language = 'zh'; text = '你能介绍一下最近做的项目，以及你在项目中负责的工作吗？'; terms = @() },
  @{ id = 'english-base'; voice = 'Microsoft Zira Desktop'; language = 'en'; text = 'Please explain how you reduce response latency and verify the result.'; terms = @('response', 'latency', 'verify') },
  @{ id = 'code-switch-api'; voice = 'Microsoft Huihui Desktop'; language = 'mixed'; text = '这个项目使用 Python 和 API，并且通过 A B testing 验证效果。'; terms = @('python', 'api', 'abtesting') },
  @{ id = 'code-switch-rag'; voice = 'Microsoft Huihui Desktop'; language = 'mixed'; text = '我们用 RAG 和 prompt engineering 改善回答效果，你会如何衡量 precision 和 recall？'; terms = @('rag', 'promptengineering', 'precision', 'recall') }
)
foreach ($sample in $samples) {
  $speech = [System.Speech.Synthesis.SpeechSynthesizer]::new()
  try {
    $speech.SelectVoice($sample.voice)
    $speech.Rate = 0
    $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
    $speech.SetOutputToWaveFile((Join-Path $OutputDirectory "$($sample.id).wav"), $format)
    $speech.Speak($sample.text)
  } finally { $speech.Dispose() }
}
$samples | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $OutputDirectory 'samples.json') -Encoding utf8NoBOM
Write-Output 'Created four local synthetic speech samples. No microphone or cloud service used.'
