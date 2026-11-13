Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ForEach-Object {
  "{0}`t{1}" -f $_.ProcessId, ($_.CommandLine -replace '\s+', ' ')
}
