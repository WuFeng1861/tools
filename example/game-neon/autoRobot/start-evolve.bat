@echo off
title Neon Bastion - Strategy Evolver
cd /d "%~dp0"
echo ============================================================
echo   霓虹堡垒 - 多核常驻自动进化器
echo   持续进化排兵布阵，自动适配你的建筑属性修改与启停开关
echo   按 Ctrl+C 停止进化器（已生成的策略永久保留在 strategies/ 目录）
echo ============================================================
echo.
if "%~1"=="" (
  node evolve.mjs
) else (
  node evolve.mjs %*
)
pause
