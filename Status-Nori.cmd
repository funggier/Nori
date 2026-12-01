@echo off
setlocal EnableExtensions
cd /d "%~dp0"
if exist "%~dp0Config\Local.cmd" call "%~dp0Config\Local.cmd"
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0scripts\Status-Nori.ps1"
exit /b %ERRORLEVEL%
