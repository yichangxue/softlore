@echo off
chcp 65001 >nul
title Softlore 本地预览
cd /d "%~dp0"

echo ============================================
echo   Softlore 本地预览
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 找不到 node，请先安装 Node.js
  pause
  exit /b 1
)

echo 正在启动……浏览器会自动打开。
echo 关闭这个窗口即可停止服务。
echo.

node scripts\serve-local.mjs

if errorlevel 1 (
  echo.
  echo [启动失败] 上面有错误信息。
  pause
)
