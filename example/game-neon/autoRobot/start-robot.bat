@echo off
chcp 65001 >nul
title Neon Bastion - Endless AutoRobot
cd /d "%~dp0"

echo ============================================================
echo   霓虹堡垒 - 无尽模式智能自动脚本 (Node.js)
echo ============================================================
echo.

REM 1) 检查桥接是否在运行（工具平台内置桥接或独立 game-bridge.mjs）
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:35600/health' -TimeoutSec 2; if ($r.ok) { exit 0 } } catch {}; exit 1"
if errorlevel 1 (
  powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:35556/health' -TimeoutSec 2; if ($r.ok) { exit 0 } } catch {}; exit 1"
  if errorlevel 1 (
    echo [提示] 未检测到运行中的桥接服务，正在启动独立桥接 game-bridge.mjs ...
    start "NeonBastion-Bridge" /min node "%~dp0..\game-bridge.mjs"
    timeout /t 2 /nobreak >nul
  )
)

REM 2) 确保游戏网页已打开
powershell -NoProfile -Command "try { $h = Invoke-RestMethod -Uri 'http://127.0.0.1:35600/health' -TimeoutSec 3; if ($h.online) { exit 0 } } catch {}; exit 1"
if errorlevel 1 (
  echo [提示] 游戏页面未连接桥接，尝试打开游戏网页 http://127.0.0.1:35556/ ...
  start "" "http://127.0.0.1:35556/"
  echo 请确保游戏网页保持打开，右下角「桥接服务」显示为绿色运行中。
)

echo 启动机器人（严格尊重建筑启用设置，按当前建筑属性训练策略运行）...
echo 按 Ctrl+C 可随时停止，进度会自动保存。
echo.
node robot.mjs --speed 5 %*
echo.
pause
