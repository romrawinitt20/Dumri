@echo off
chcp 65001 >nul
cd /d "%~dp0"
node scripts\founder-release-lock.mjs setup
echo.
pause
