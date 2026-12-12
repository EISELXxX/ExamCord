@echo off
cd /d "%~dp0"
if not exist "apps\web\dist\index.html" (
    call npm.cmd run build
    if errorlevel 1 goto failed
)
call npm.cmd start
if errorlevel 1 goto failed
start "" "http://127.0.0.1:8024/"
exit /b 0
:failed
echo Orbit could not start. See README.md.
pause
exit /b 1
