@echo off
call "%~dp0Reset-Data.cmd" --stats
exit /b %ERRORLEVEL%
