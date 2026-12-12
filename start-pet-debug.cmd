@echo off
rem Safe-mode debug launcher.
rem  - keeps the console open
rem  - --debug-opaque : solid window instead of transparent (so you can SEE if the page renders)
rem  - --no-gpu       : software rendering (transparent windows often break on some GPU drivers)
rem  - --devtools     : opens devtools on the side
rem Everything is appended to launch.log.
cd /d "%~dp0"

rem Never launch Electron in Node-only mode
set "ELECTRON_RUN_AS_NODE="

set "LOGFILE=%~dp0launch.log"
if exist "%LOGFILE%" del /q "%LOGFILE%"

echo === CyberPet debug run (safe mode) === > "%LOGFILE%"
echo date: %DATE% %TIME% >> "%LOGFILE%"
echo ELECTRON_RUN_AS_NODE=[%ELECTRON_RUN_AS_NODE%] >> "%LOGFILE%"
echo userData: %APPDATA%\cyberpet >> "%LOGFILE%"
echo. >> "%LOGFILE%"

if not exist "node_modules\electron\dist\electron.exe" (
  echo [ERROR] electron.exe not found - run npm install first >> "%LOGFILE%"
  goto done
)
if not exist "dist\index.html" (
  echo [ERROR] dist\index.html not found - run npm run build first >> "%LOGFILE%"
  goto done
)

rem --no-sandbox: REQUIRED here. Chromium's sandbox cannot start on this machine
rem (Huorong HIPS blocks it), electron.exe then dies with -2147483645 before main.js runs.
"node_modules\electron\dist\electron.exe" . --no-sandbox --devtools --no-gpu --debug-opaque >> "%LOGFILE%" 2>&1
echo. >> "%LOGFILE%"
echo exit code: %ERRORLEVEL% >> "%LOGFILE%"

:done
echo.
echo ---- logs ----
echo 1) %LOGFILE%
echo 2) %APPDATA%\cyberpet\app.log
echo 3) %APPDATA%\cyberpet-crash.log   (only if it crashed)
echo.
type "%LOGFILE%"
echo.
pause
