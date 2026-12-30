@echo off
echo 正在停止所有 evolve.mjs 进化器进程...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name like 'node%'\" | Where-Object { $_.CommandLine -like '*evolve.mjs*' -and $_.CommandLine -notlike '*Get-CimInstance*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host ('已停止 PID ' + $_.ProcessId) }"
timeout /t 2 /nobreak >nul
