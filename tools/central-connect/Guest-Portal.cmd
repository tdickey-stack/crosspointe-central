@echo off
setlocal
cd /d "%~dp0" || exit /b 1
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 24, then reopen this launcher.
  pause
  exit /b 1
)
node.exe run-portal.mjs --setup
if errorlevel 1 pause
