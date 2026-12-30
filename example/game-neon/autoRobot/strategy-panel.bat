@echo off
title Neon Bastion - Strategy Panel
cd /d "%~dp0"
echo ============================================================
echo   霓虹堡垒 · 策略库面板
echo   实时查看未实战 Top10 / 实战永久档案 / 命令速查
echo   启动后会自动打开浏览器: http://127.0.0.1:35700
echo   关闭本窗口或按 Ctrl+C 即停止面板（不影响进化器/机器人）
echo ============================================================
echo.
node strategy-panel.mjs --open
pause
