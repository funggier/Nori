@echo off
setlocal EnableExtensions
cd /d "%~dp0"
rem ---------------------------------------------------------
rem LAN example launcher for port 8898.
rem Replace the sample host/password for your own trusted private network.
set "NORI_HOST=192.168.1.162"
set "NORI_PORT=8898"
set "NORI_LAN_PASSWORD=1111111111111111"
rem ---------------------------------------------------------
rem Private Config overrides the example defaults above.
if exist "%~dp0Config\Local.cmd" call "%~dp0Config\Local.cmd"
rem ---------------------------------------------------------
set "NORI_CHATGPT_MCP_ENABLED=1"
rem ---------------------------------------------------------
rem ---set "NORI_WEB_BROWSER_ENGINE=chromium"
rem ---set "NORI_WEB_BROWSER_EXECUTABLE=Runtime\Browsers\chromium-1255\chrome-win64\chrome.exe"
rem set "NORI_WEB_BROWSER_HEADLESS=0"
rem ---------------------------------------------------------
set "NORI_AUTOMEMORY_TIMEOUT_MS=0"
rem ---------------------------------------------------------
set "NORI_OLLAMA_LOAD_TIMEOUT_MS=0"
rem ---------------------------------------------------------
rem set "NORI_TRUSTED_AGENT=1"
rem set "NORI_SEARXNG_PORT=8181"
rem ---------------------------------------------------------
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0scripts\Start-Nori.ps1"
pause
exit /b %ERRORLEVEL%
