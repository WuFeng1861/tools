@echo off
title Neon Bastion - Strategy Manager
cd /d "%~dp0"

setlocal enabledelayedexpansion
if not "%~1"=="" (
  node strategy-cli.mjs %*
  pause
  exit /b 0
)

:menu
cls
echo ============================================================
echo   霓虹堡垒 - 策略库管理菜单
echo ============================================================
echo   1. 查看当前版本的 未实战 Top10 与 实战永久档案
echo   2. 查看所有属性/启停版本概览
echo   3. 查看当前机器人模式与正在使用的策略
echo   4. 指定一个策略去实战（输入 ID）
echo   5. 切回自动模式（优先最强实战策略 + 自动测试新策略）
echo   6. 删除一个策略（包括已实战的永久档案，永久删除不可恢复）
echo   7. 查看未实战榜中具体某个策略的详细参数
echo   0. 退出菜单
echo ============================================================
set /p choice=请输入选项编号: 

if "%choice%"=="1" ( node strategy-cli.mjs list & pause & goto menu )
if "%choice%"=="2" ( node strategy-cli.mjs versions & pause & goto menu )
if "%choice%"=="3" ( node strategy-cli.mjs status & pause & goto menu )
setlocal enabledelayedexpansion
if "%choice%"=="4" (
  set /p sid=请输入要实战的策略 ID（可只输前几位）: 
  node strategy-cli.mjs use !sid!
  endlocal
  pause
  goto menu
)
if "%choice%"=="5" ( node strategy-cli.mjs auto & pause & goto menu )
if "%choice%"=="6" (
  set /p did=请输入要永久删除的策略 ID（可只输前几位）: 
  node strategy-cli.mjs delete !did!
  endlocal
  pause
  goto menu
)
if "%choice%"=="7" ( node strategy-cli.mjs list & pause & goto menu )
if "%choice%"=="0" exit /b 0
goto menu
