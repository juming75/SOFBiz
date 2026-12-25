# 用 Windows SAPI Microsoft Huihui Desktop 批量合成指定语料，作为 MOS 盲听的对照引擎。
# 用法（在 tts-local 目录）：
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/make_sapi_corpus.ps1 -Ids 03,05,08,09,11,15,17,19
param(
    [string]$Ids = "03,05,08,09,11,15,17,19",
    [string]$Corpus = (Join-Path $PSScriptRoot "..\corpus\carton-corpus.tsv"),
    [string]$OutDir = (Join-Path $PSScriptRoot "..\samples\sapi")
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $zh = $synth.GetInstalledVoices() |
        ForEach-Object { $_.VoiceInfo } |
        Where-Object { $_.Culture.Name -eq "zh-CN" } |
        Select-Object -First 1
    if ($null -eq $zh) { Write-Error "未找到 zh-CN SAPI 语音"; exit 3 }
    $synth.SelectVoice($zh.Name)
    Write-Host "Using voice: $($zh.Name)"

    $want = @{}
    foreach ($i in $Ids.Split(",")) { $want[$i.Trim()] = $true }

    foreach ($line in Get-Content -Encoding UTF8 $Corpus) {
        if (-not $line.Trim()) { continue }
        $parts = $line -split "`t", 2
        if ($parts.Count -lt 2) { continue }
        $id = $parts[0].Trim()
        $text = $parts[1].Trim()
        if (-not $want.ContainsKey($id)) { continue }
        $outFile = Join-Path $OutDir "$id.wav"
        $synth.SetOutputToWaveFile($outFile)
        $synth.Speak($text)
        Write-Host "OK $id -> $outFile"
    }
}
finally {
    $synth.Dispose()
}
