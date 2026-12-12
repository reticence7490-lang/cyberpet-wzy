# CyberPet offline speech engine (TTS + ASR).
# Runs OUTSIDE the electron process tree on purpose: on some machines (HIPS
# policies such as Huorong) electron.exe and every child it spawns are denied
# access to the SAPI voice stack and to %TEMP% / %APPDATA%. A process started
# from the launcher script (start-pet.cmd) is not restricted, so it can speak.
#
# Protocol: file based jobs inside -Dir
#   job-<id>.json          {"kind":"tts","text":..,"voice":..,"pitch":18,"rate":8,"lang":"zh-CN","out":"<wav>"}
#   job-<id>.json          {"kind":"asr","wav":"<wav>","lang":"zh-CN","out":"<txt>"}
#   job-<id>.result.json   {"ok":true} | {"ok":false,"error":".."}
#   alive.txt              heartbeat, rewritten every idle tick
#   stop.flag              engine exits when present
param(
  [Parameter(Mandatory = $true)][string]$Dir,
  [int]$IdleMinutes = 30
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech

New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$aliveFile = Join-Path $Dir "alive.txt"
$stopFile = Join-Path $Dir "stop.flag"

# Another engine already serves this directory: leave it alone.
if (Test-Path -LiteralPath $aliveFile) {
  try {
    $age = (Get-Date) - (Get-Item -LiteralPath $aliveFile).LastWriteTime
    if ($age.TotalSeconds -lt 10) { exit 0 }
  } catch {}
}
Remove-Item -LiteralPath $stopFile -Force -ErrorAction SilentlyContinue

$script:synth = $null
$script:synthVoice = ""
$script:recEngine = $null
$script:recLang = ""

function Write-Alive {
  (Get-Date).ToUniversalTime().ToString("o") | Set-Content -LiteralPath $aliveFile -Encoding ASCII
}

function Write-Utf8([string]$filePath, [string]$value) {
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($filePath, $value, $utf8)
}

function Get-Synth([string]$voice) {
  if ($null -eq $script:synth -or $script:synthVoice -ne $voice) {
    if ($null -ne $script:synth) { try { $script:synth.Dispose() } catch {} }
    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
    try { $s.SelectVoice($voice) } catch {}
    $script:synth = $s
    $script:synthVoice = $voice
  }
  return $script:synth
}

function Do-Tts($spec) {
  $synth = Get-Synth ([string]$spec.voice)
  $pitch = [int]$spec.pitch
  $rate = [int]$spec.rate
  $ps = if ($pitch -lt 0) { "$pitch%" } else { "+$pitch%" }
  $rs = if ($rate -lt 0) { "$rate%" } else { "+$rate%" }
  $lang = [string]$spec.lang
  if ([string]::IsNullOrWhiteSpace($lang)) { $lang = "zh-CN" }
  $escaped = [System.Security.SecurityElement]::Escape([string]$spec.text)
  $ssml = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="' + $lang + '"><prosody pitch="' + $ps + '" rate="' + $rs + '">' + $escaped + '</prosody></speak>'
  try {
    $synth.SetOutputToWaveFile([string]$spec.out)
    $synth.SpeakSsml($ssml)
  } finally {
    try { $synth.SetOutputToNull() } catch {}
  }
}

function Do-Asr($spec) {
  $lang = [string]$spec.lang
  if ([string]::IsNullOrWhiteSpace($lang)) { $lang = "zh-CN" }
  if ($null -eq $script:recEngine -or $script:recLang -ne $lang) {
    if ($null -ne $script:recEngine) { try { $script:recEngine.Dispose() } catch {} }
    $culture = [System.Globalization.CultureInfo]::GetCultureInfo($lang)
    $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine -ArgumentList $culture
    $rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
    $script:recEngine = $rec
    $script:recLang = $lang
  }
  try {
    $script:recEngine.SetInputToWaveFile([string]$spec.wav)
    $result = $script:recEngine.Recognize()
    if ($null -ne $result) { Write-Utf8 ([string]$spec.out) ([string]$result.Text) }
    else { Write-Utf8 ([string]$spec.out) "" }
  } finally {
    try { $script:recEngine.SetInputToNull() } catch {}
  }
}

function Do-Voices($spec) {
  $lines = @()
  try {
    $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
    try {
      foreach ($v in $synth.GetInstalledVoices()) {
        $info = $v.VoiceInfo
        $lines += $info.Name + "|" + $info.Culture.Name + "|" + $info.Gender
      }
    } finally {
      try { $synth.Dispose() } catch {}
    }
  } catch {}
  Write-Utf8 ([string]$spec.out) ($lines -join "`r`n")
}

Write-Alive
$lastWork = Get-Date
while ($true) {
  if (Test-Path -LiteralPath $stopFile) { break }
  $jobs = @(
    Get-ChildItem -LiteralPath $Dir -Filter "job-*.json" -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -notlike "*.result.json" } |
      Sort-Object Name
  )
  if ($jobs.Count -eq 0) {
    Write-Alive
    if (((Get-Date) - $lastWork).TotalMinutes -gt $IdleMinutes) { break }
    Start-Sleep -Milliseconds 50
    continue
  }
  foreach ($job in $jobs) {
    $lastWork = Get-Date
    $base = $job.FullName.Substring(0, $job.FullName.Length - 5)
    $resultFile = $base + ".result.json"
    $payload = @{ ok = $false; error = "" }
    try {
      $spec = Get-Content -LiteralPath $job.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($spec.kind -eq "tts") { Do-Tts $spec; $payload.ok = $true }
      elseif ($spec.kind -eq "asr") { Do-Asr $spec; $payload.ok = $true }
      elseif ($spec.kind -eq "voices") { Do-Voices $spec; $payload.ok = $true }
      else { $payload.error = "unknown kind: " + [string]$spec.kind }
    } catch {
      $payload.error = $_.Exception.Message
    }
    try {
      $json = $payload | ConvertTo-Json -Compress
      Write-Utf8 $resultFile $json
    } catch {}
    Remove-Item -LiteralPath $job.FullName -Force -ErrorAction SilentlyContinue
  }
}

Remove-Item -LiteralPath $aliveFile -Force -ErrorAction SilentlyContinue
if ($null -ne $script:synth) { try { $script:synth.Dispose() } catch {} }
if ($null -ne $script:recEngine) { try { $script:recEngine.Dispose() } catch {} }
