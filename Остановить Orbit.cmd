@echo off
cd /d "%~dp0"
call npm.cmd stop
if errorlevel 1 pause
