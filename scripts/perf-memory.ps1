# Sample private working sets without collecting command lines, titles or account data.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateRange(1, 2147483647)][int]$RootProcessId,
  [Parameter(Mandatory)][string]$OutputPath,
  [ValidateRange(1, 3600)][int]$Samples = 120,
  [ValidateRange(1, 60)][int]$IntervalSeconds = 2
)
$ErrorActionPreference = "Stop"
$started = (Get-Process -Id $RootProcessId).StartTime
$clock = [Diagnostics.Stopwatch]::StartNew()
$rows = for ($i = 0; $i -lt $Samples; $i++) {
  $processes = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate
  $tree = @{ $RootProcessId = $started }
  do {
    $count = $tree.Count
    foreach ($item in $processes) {
      $parent = [int]$item.ParentProcessId
      if ($tree.ContainsKey($parent) -and $item.CreationDate -ge $tree[$parent]) {
        $tree[[int]$item.ProcessId] = $item.CreationDate
      }
    }
  } while ($tree.Count -gt $count)
  $counters = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Property IDProcess,WorkingSetPrivate |
    Where-Object { $tree.ContainsKey([int]$_.IDProcess) })
  if ((Get-Process -Id $RootProcessId).StartTime -ne $started -or
      $RootProcessId -notin $counters.IDProcess) { throw "Root process changed or counter unavailable" }
  [pscustomobject]@{
    elapsedMs = $clock.ElapsedMilliseconds
    processes = $tree.Count
    measured = $counters.Count
    privateBytesResident = [long](($counters | Measure-Object WorkingSetPrivate -Sum).Sum)
  }
  if ($i + 1 -lt $Samples) { Start-Sleep -Seconds $IntervalSeconds }
}
ConvertTo-Json -InputObject @($rows) | Out-File -LiteralPath $OutputPath -Encoding utf8 -NoClobber
