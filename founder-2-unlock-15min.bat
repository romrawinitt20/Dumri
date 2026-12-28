@echo off
chcp 65001 >nul
cd /d "%~dp0"
node scripts\founder-release-lock.mjs unlock --minutes 15
echo.
pause
