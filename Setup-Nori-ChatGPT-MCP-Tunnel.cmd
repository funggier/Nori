@echo off
setlocal
set "ROOT=%~dp0"
if exist "%ROOT%Config\Local.cmd" call "%ROOT%Config\Local.cmd"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%scripts\Setup-Nori-ChatGPT-MCP-Tunnel.ps1" %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" pause
exit /b %RC%
