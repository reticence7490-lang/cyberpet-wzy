' Launch the CyberPet speech engine fully detached and hidden.
' Args: 0 = engine.ps1 path, 1 = job directory
Option Explicit
Dim sh, engine, dir
Set sh = CreateObject("WScript.Shell")
engine = WScript.Arguments(0)
dir = WScript.Arguments(1)
sh.Run "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & engine & """ -Dir """ & dir & """", 0, False
