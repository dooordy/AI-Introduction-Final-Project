@echo off
setlocal
node "%~dp0native\install-transcription.mjs"
set "setup_result=%errorlevel%"
pause
exit /b %setup_result%
