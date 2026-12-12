@echo off
setlocal enabledelayedexpansion
rem Run unit tests with Electron's bundled Node (no system Node required)
set ELECTRON_RUN_AS_NODE=1
set ELECTRON=node_modules\electron\dist\electron.exe
pushd "%~dp0.."

echo === logic.test.js ===
"%ELECTRON%" tests\logic.test.js
if errorlevel 1 goto fail

echo.
echo === tools.test.js ===
"%ELECTRON%" tests\tools.test.js
if errorlevel 1 goto fail

echo.
echo === bootstrap.test.js ===
"%ELECTRON%" tests\bootstrap.test.js
if errorlevel 1 goto fail

echo.
echo ALL TESTS PASSED
popd
exit /b 0

:fail
echo.
echo SOME TESTS FAILED
popd
exit /b 1
