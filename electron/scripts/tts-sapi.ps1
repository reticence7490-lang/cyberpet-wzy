param(
  [Parameter(Mandatory = $true)][string]$TextFile,
  [Parameter(Mandatory = $true)][string]$OutFile,
  [string]$Voice = "Microsoft Huihui Desktop",
  [int]$Pitch = 18,
  [int]$Rate = 8
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech

$text = [System.IO.File]::ReadAllText($TextFile, [System.Text.Encoding]::UTF8)
if ([string]::IsNullOrWhiteSpace($text)) { throw "empty text" }

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try { $synth.SelectVoice($Voice) } catch { $void = $_ }
$synth.SetOutputToWaveFile($OutFile)

$escaped = [System.Security.SecurityElement]::Escape($text)
$pitchStr = "+" + $Pitch + "%"
if ($Pitch -lt 0) { $pitchStr = "" + $Pitch + "%" }
$rateStr = "+" + $Rate + "%"
if ($Rate -lt 0) { $rateStr = "" + $Rate + "%" }

$ssml = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN"><prosody pitch="' + $pitchStr + '" rate="' + $rateStr + '">' + $escaped + '</prosody></speak>'

try { $synth.SpeakSsml($ssml) } catch { $synth.Speak($text) }

$synth.Dispose()
