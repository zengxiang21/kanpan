$root = "C:\Users\Administrator\.zcode\workspace\draft-ca856cf0-c06d-4726-b997-0898f0364349"
# 一把清掉所有 kanpan 相关进程（含相对路径 src/index.js 的 bash 孤儿、supervisor 及其子进程）
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ForEach-Object {
  if ($_.CommandLine -match 'run-server\.mjs|src[/\\]index\.js|server[/\\]src[/\\]index\.js') {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    Write-Output ("killed " + $_.ProcessId + " :: " + $_.CommandLine)
  }
}
Start-Sleep -Seconds 2
# 确认 8000 已释放
$listener = netstat -ano | Select-String ":8000\s.*LISTENING"
if ($listener) { Write-Output ("WARN 8000 still held: " + $listener) } else { Write-Output "8000 released" }
# 单个守护进程拉起
Start-Process -FilePath "node" -ArgumentList "scripts/run-server.mjs" -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput "$root\ctmp\supervisor.log" -RedirectStandardError "$root\ctmp\supervisor.err.log"
Start-Sleep -Seconds 7
Write-Output "--- after start ---"
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ForEach-Object {
  if ($_.CommandLine -match 'run-server\.mjs|src[/\\]index\.js') { Write-Output ("{0} :: {1}" -f $_.ProcessId, $_.CommandLine) }
}
netstat -ano | Select-String ":8000\s.*LISTENING"
