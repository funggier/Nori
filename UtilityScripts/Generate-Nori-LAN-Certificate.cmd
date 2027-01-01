@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0.."
if "%~1"=="" (
 echo Usage: Generate-Nori-LAN-Certificate.cmd 192.168.1.165 [optional-local-dns-name]
 echo The certificate files are private to this installation. Client trust is manual.
 exit /b 1
)
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0Generate-Nori-LAN-Certificate.ps1" "%~1" "%~2"
exit /b %ERRORLEVEL%
