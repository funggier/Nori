@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "NORI_ROOT=%~dp0"
rem All paths are relative to this folder. Optional custom settings:
if exist "%~dp0Config\Local.cmd" call "%~dp0Config\Local.cmd"
if not defined NORI_DATA_DIR set "NORI_DATA_DIR=%~dp0Data"
if not defined NORI_HOST set "NORI_HOST=127.0.0.1"
if not defined NORI_PORT set "NORI_PORT=8787"
if not defined NORI_OLLAMA_URL set "NORI_OLLAMA_URL=http://127.0.0.1:11434"
set "NORI_NODE="
if exist "%~dp0Runtime\node.exe" set "NORI_NODE=%~dp0Runtime\node.exe"
if not defined NORI_NODE if exist "%~dp0Runtime\node\node.exe" set "NORI_NODE=%~dp0Runtime\node\node.exe"
if not defined NORI_NODE for %%I in (node.exe) do set "NORI_NODE=%%~$PATH:I"
if not defined NORI_NODE (
  echo [Nori] Node.js runtime not found.
  echo [Nori] For fully portable use the Nori-Portable ZIP package with Runtime\node.exe.
  echo [Nori] Or install Node.js 22+ for development.
  pause
  exit /b 1
)
echo [Nori] Root: %NORI_ROOT%
echo [Nori] Data: %NORI_DATA_DIR%
echo [Nori] UI: http://%NORI_HOST%:%NORI_PORT%
echo [Nori] Ollama: %NORI_OLLAMA_URL%
"%NORI_NODE%" "%~dp0src\server.js"
set "NORI_EXIT=%ERRORLEVEL%"
echo [Nori] Server exited with code %NORI_EXIT%.
pause
exit /b %NORI_EXIT%
