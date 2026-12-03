@echo off
setlocal DisableDelayedExpansion
rem This short-lived shell is launched via ShellExecute (no inherited caller pipes).
rem Redirect the persistent Node child locally, preserving runtime logs without
rem keeping a PowerShell/automation deployment wrapper open.
if not defined NORI_LAUNCH_NODE exit /b 2
if not defined NORI_LAUNCH_ENTRY exit /b 2
if not defined NORI_LAUNCH_OUT exit /b 2
if not defined NORI_LAUNCH_ERR exit /b 2
"%NORI_LAUNCH_NODE%" "%NORI_LAUNCH_ENTRY%" 1>"%NORI_LAUNCH_OUT%" 2>"%NORI_LAUNCH_ERR%"
exit /b %ERRORLEVEL%
