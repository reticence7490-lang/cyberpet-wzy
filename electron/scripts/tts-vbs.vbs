Option Explicit
Dim args, textFile, outFile, voiceName, rate, fmt, text, fso, f, ssml, voice, fs
Set args = WScript.Arguments
textFile = args(0)
outFile = args(1)
voiceName = args(2)
rate = CInt(args(3))
fmt = CInt(args(4))
Set fso = CreateObject("Scripting.FileSystemObject")
Set f = fso.OpenTextFile(textFile, 1, False, -1)
text = f.ReadAll
f.Close
Set voice = CreateObject("SAPI.SpVoice")
On Error Resume Next
voice.Voice = voice.GetVoices("Name=" & voiceName, "").Item(0)
If Err.Number <> 0 Then WScript.Echo "selectvoice-err " & Hex(Err.Number) : Err.Clear
On Error GoTo 0
voice.Rate = rate
Set fs = CreateObject("SAPI.SpFileStream")
fs.Format.Type = fmt
fs.Open outFile, 3, False
Set voice.AudioOutputStream = fs
ssml = "<speak version=""1.0"" xmlns=""http://www.w3.org/2001/10/synthesis"" xml:lang=""zh-CN""><prosody rate=""+8%"" pitch=""+18%"">" & Replace(Replace(text, "&", "&amp;"), "<", "&lt;") & "</prosody></speak>"
On Error Resume Next
voice.Speak ssml, 1
WScript.Echo "speak-err " & Hex(Err.Number)
On Error GoTo 0
fs.Close
WScript.Echo "done"
