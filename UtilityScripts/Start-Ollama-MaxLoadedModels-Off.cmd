@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0.."
if exist "Config\Local.cmd" call "Config\Local.cmd"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Restart-Ollama-Parallel.ps1" -MaxLoadedModels Off
set "RESULT=%ERRORLEVEL%"
echo Ollama launcher exited with code %RESULT%.
if /I not "%~1"=="--no-pause" pause
exit /b %RESULT%
