param(
  [Parameter(Mandatory = $true)][string]$WavFile,
  [Parameter(Mandatory = $true)][string]$OutFile,
  [string]$Lang = "zh-CN"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech

$culture = [System.Globalization.CultureInfo]::GetCultureInfo($Lang)
$rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine($culture)
$rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$rec.SetInputToWaveFile($WavFile)

$sb = New-Object System.Text.StringBuilder
while ($true) {
  $r = $rec.Recognize()
  if ($null -eq $r) { break }
  [void]$sb.Append($r.Text)
}
$rec.Dispose()

[System.IO.File]::WriteAllText($OutFile, $sb.ToString(), [System.Text.Encoding]::UTF8)
