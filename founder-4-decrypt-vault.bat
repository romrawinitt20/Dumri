@echo off
chcp 65001 >nul
cd /d "%~dp0"
node scripts\founder-release-lock.mjs restore-vault
echo.
pause
