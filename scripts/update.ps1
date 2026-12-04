# 供 Windows 计划任务调用：隐藏窗口执行 update.bat，避免每周五 00:00 弹出黑框
$site = Split-Path -Parent $PSScriptRoot
$bat = Join-Path $site 'update.bat'
if (Test-Path $bat) {
  Start-Process -FilePath $bat -WindowStyle Hidden -Wait
}
