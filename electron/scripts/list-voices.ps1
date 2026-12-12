Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
foreach ($v in $synth.GetInstalledVoices()) {
  $info = $v.VoiceInfo
  Write-Output ("{0}|{1}|{2}" -f $info.Name, $info.Culture.Name, $info.Gender)
}
$synth.Dispose()
