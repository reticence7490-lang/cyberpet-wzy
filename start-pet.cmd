@echo off
rem Double-click this file to start the desktop pet.
cd /d "%~dp0"

rem Never launch Electron in Node-only mode
set "ELECTRON_RUN_AS_NODE="

if not exist "node_modules\electron\dist\electron.exe" (
  echo electron.exe not found. Run: npm install
  pause
  exit /b 1
)

if not exist "dist\index.html" (
  echo dist\index.html not found. Run: npm run build
  pause
  exit /b 1
)

rem Start the offline speech engine (TTS + ASR) BEFORE electron.
rem It must not be a child of electron.exe: on machines with a HIPS such as
rem Huorong, electron and everything it spawns cannot touch the Windows voice
rem stack, so PowerShell there fails with "voice not installed". Started from
rem this script it is unrestricted, and the app talks to it through
rem data\engine\job-*.json files.
if exist "electron\scripts\engine.ps1" (
  wscript //nologo "electron\scripts\run-engine.vbs" "%CD%\electron\scripts\engine.ps1" "%CD%\data\engine"
)

rem --no-sandbox is REQUIRED on this machine: Chromium's sandbox cannot initialize
rem (Huorong HIPS blocks it), and electron.exe then dies with exit code -2147483645
rem BEFORE main.js runs - which looks exactly like "a window flashed and vanished".
start "" "node_modules\electron\dist\electron.exe" . --no-sandbox

rem Self-check: if it died, keep the window and show why.
timeout /t 3 /nobreak >nul
tasklist /fi "imagename eq electron.exe" | find /i "electron.exe" >nul
if errorlevel 1 (
  echo.
  echo ============================================================
  echo  CyberPet exited immediately.
  echo ============================================================
  echo  Logs:
  echo    1^) %CD%\app.log
  echo    2^) %APPDATA%\cyberpet\app.log
  echo    3^) %APPDATA%\cyberpet-crash.log
  echo.
  echo  --- app.log ---
  if exist "%CD%\app.log" (
    type "%CD%\app.log"
  ) else (
    echo  ^(not found^)
  )
  echo.
  echo  --- crash log ---
  if exist "%APPDATA%\cyberpet-crash.log" (
    type "%APPDATA%\cyberpet-crash.log"
  ) else (
    echo  ^(not found^)
  )
  echo.
  echo  Send the text above to the developer.
  pause
)
