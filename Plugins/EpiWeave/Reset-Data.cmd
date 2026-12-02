@echo off
setlocal EnableExtensions
set "ROOT=%~dp0"
if not defined EPIWEAVE_DATA_DIR set "EPIWEAVE_DATA_DIR=%ROOT%..\..\Data\Global\EpiWeave"
if exist "%ROOT%..\..\Runtime\node.exe" (
  set "NODE=%ROOT%..\..\Runtime\node.exe"
) else if exist "%ROOT%..\..\Runtime\node\node.exe" (
  set "NODE=%ROOT%..\..\Runtime\node\node.exe"
) else (
  where node.exe >nul 2>nul
  if errorlevel 1 (
    echo Node.js 24+ is required. Use Nori with bundled runtime or add Node.js to PATH.
    exit /b 2
  )
  set "NODE=node.exe"
)
"%NODE%" "%ROOT%vendor\reset.mjs" %*
exit /b %ERRORLEVEL%