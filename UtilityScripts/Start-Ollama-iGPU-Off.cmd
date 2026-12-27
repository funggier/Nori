@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "OLLAMA_EXE="
for /f "delims=" %%I in ('where.exe ollama.exe 2^>nul') do if not defined OLLAMA_EXE set "OLLAMA_EXE=%%I"
if not defined OLLAMA_EXE if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" set "OLLAMA_EXE=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
if not defined OLLAMA_EXE goto missing

rem Never stop or reconfigure an already-running server.
"%OLLAMA_EXE%" ps >nul 2>&1
if not errorlevel 1 goto running

rem These settings apply only to this server process and its children.
set "OLLAMA_IGPU_ENABLE=0"
set "OLLAMA_VULKAN=0"
echo Starting Ollama with integrated GPU and Vulkan disabled.
echo Existing model path, host and other environment settings are inherited.
echo Press Ctrl+C to stop this server when it is safe to do so.
"%OLLAMA_EXE%" serve
set "RESULT=%ERRORLEVEL%"
echo Ollama exited with code %RESULT%.
if /I not "%~1"=="--no-pause" pause
exit /b %RESULT%

:running
echo Ollama already responds at the configured endpoint. Nothing was stopped or changed.
echo Quit the existing Ollama server when idle, then run this script again.
if /I not "%~1"=="--no-pause" pause
exit /b 2

:missing
echo Ollama executable was not found. Install Ollama or add it to PATH.
if /I not "%~1"=="--no-pause" pause
exit /b 3
