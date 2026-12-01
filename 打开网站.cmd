@echo off
rem ============================================================
rem  Softlore local preview launcher
rem
rem  IMPORTANT: keep this file ASCII-only.
rem  A .cmd file is parsed by cmd.exe using the system ANSI code page
rem  (GBK/936 on a Chinese Windows). Saving it as UTF-8 makes every
rem  Chinese character turn into mojibake, which cmd then tries to run
rem  as a command. ASCII has no such problem.
rem ============================================================
title Softlore - Local Preview
cd /d "%~dp0"

echo.
echo   ==========================================
echo     Softlore - local preview
echo   ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [ERROR] Node.js not found in PATH.
  echo   Install Node.js 20+ first.
  echo.
  pause
  exit /b 1
)

echo   Starting... the browser will open automatically.
echo   Close this window to stop the server.
echo.

node scripts\serve-local.mjs

if errorlevel 1 (
  echo.
  echo   [FAILED] See the error above.
  pause
)
