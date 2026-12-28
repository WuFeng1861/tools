@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "TOOL_PORT=3942"
start "" "http://127.0.0.1:3942"
node app.js
pause
