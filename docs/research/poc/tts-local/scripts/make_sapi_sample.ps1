# TTS PoC 兜底对照：使用 Windows 自带 SAPI 中文语音 Microsoft Huihui Desktop 合成。
# 这不是开源方案，仅用于验证"模型下载受限/离线内网"时的零安装兜底链路。
# 用法（Git Bash）：
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/make_sapi_sample.ps1
param(
    [string]$OutDir = (Join-Path $PSScriptRoot "..\samples\sapi")
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$outFile = Join-Path $OutDir "sapi-huihui-demo.wav"

Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $zh = $synth.GetInstalledVoices() |
        ForEach-Object { $_.VoiceInfo } |
        Where-Object { $_.Culture.Name -eq "zh-CN" } |
        Select-Object -First 1
    if ($null -eq $zh) {
        Write-Error "未找到 zh-CN SAPI 语音（Microsoft Huihui Desktop）"
        exit 3
    }
    Write-Host "Using voice: $($zh.Name) | $($zh.Culture.Name) | $($zh.Gender)"
    $synth.SelectVoice($zh.Name)
    $synth.Rate = 0
    $synth.Volume = 100
    $synth.SetOutputToWaveFile($outFile)
    $text = "欢迎来到 CarpAI 工业品直播厅。CTN-001 对口瓦楞纸箱，直播间单价 2.35 元一个；现在可领券码 LIVE9001，满 5000 元减 200 元。本回复由 AI 虚拟主播生成。"
    $synth.Speak($text)
    Write-Host "OK -> $outFile"
}
finally {
    $synth.Dispose()
}
