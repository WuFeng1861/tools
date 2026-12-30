@echo off
title Start Neon Bastion Background Evolver
cd /d "%~dp0"
echo 正在后台无窗口启动常驻进化器（日志写入 strategies/evolve.log）...
if not exist strategies mkdir strategies
powershell -NoProfile -Command "$p = Get-CimInstance Win32_Process -Filter \"Name like 'node%'\" | Where-Object { $_.CommandLine -like '*evolve.mjs*' -and $_.CommandLine -notlike '*Get-CimInstance*' }; if ($p) { Write-Host ('进化器已在运行 (PID: ' + ($p.ProcessId -join ',') + ')，无需重复启动'); exit 0 } else { $proc = Start-Process -FilePath 'node' -ArgumentList 'evolve.mjs' -WorkingDirectory '%~dp0' -WindowStyle Hidden -RedirectStandardOutput 'strategies\\evolve.log' -RedirectStandardError 'strategies\\evolve.err.log' -PassThru; Write-Host ('后台进化器已启动 PID=' + $proc.Id) }"
echo.
timeout /t 3 /nobreak >nul
