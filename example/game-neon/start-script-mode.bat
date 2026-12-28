@echo off
title Neon Bastion - Script Mode Launcher
cd /d "%~dp0"

echo ============================================
echo   Neon Bastion - External Script Launcher
echo ============================================
echo.

echo [1/3] Starting bridge server (127.0.0.1:35600)...
powershell -NoProfile -Command "try { Invoke-RestMethod -Uri 'http://127.0.0.1:35600/health' -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  start "NeonBastion-Bridge" /min node "%~dp0game-bridge.mjs"
)

echo [2/3] Starting game static server (127.0.0.1:35556)...
powershell -NoProfile -Command "try { Invoke-RestMethod -Uri 'http://127.0.0.1:1819/tools/game/start' -Method Post -Body '{}' -ContentType 'application/json' -TimeoutSec 5 | Out-Null } catch {}"
powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://127.0.0.1:35556/' -UseBasicParsing -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  start "NeonBastion-Web" /min python -m http.server 35556 --bind 127.0.0.1 --directory "%~dp0"
)

timeout /t 2 /nobreak >nul

echo [3/3] Opening game in default browser...
start "" "http://127.0.0.1:35556/"

echo.
echo Done! Keep the game browser tab open.
echo When the bottom-right badge shows green (script connected), run your scripts.
echo Bridge URL : http://127.0.0.1:35600
echo Docs       : %~dp0SCRIPT_API.md
echo.
pause
