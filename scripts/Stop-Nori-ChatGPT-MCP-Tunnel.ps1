[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'ChatGPT-MCP-Tunnel.psm1') -Force
$Paths = Get-NoriChatGPTTunnelPaths
$Owned = Get-NoriChatGPTTunnelProcess -Paths $Paths
if (-not $Owned) {
    if (Test-Path -LiteralPath $Paths.StateFile) {
        Remove-Item -LiteralPath $Paths.StateFile -Force
        Write-Host '[Nori] Removed stale tunnel state; no unrelated process was stopped.'
    }
    else { Write-Host '[Nori] ChatGPT-MCP Tunnel is already stopped.' }
    exit 0
}
$Process = $Owned.Process
$Recheck = Get-NoriChatGPTTunnelProcess -Paths $Paths
if (-not $Recheck -or [int]$Recheck.Process.ProcessId -ne [int]$Process.ProcessId -or
    $Recheck.Process.CreationDate.ToUniversalTime().Ticks -ne $Process.CreationDate.ToUniversalTime().Ticks) {
    throw 'TUNNEL_PROCESS_IDENTITY_CHANGED: Refusing to stop a process whose identity changed.'
}
Stop-Process -Id ([int]$Process.ProcessId) -Force
$Stopped = $false
for ($Attempt = 0; $Attempt -lt 50; $Attempt++) {
    $Current = Get-CimInstance Win32_Process -Filter "ProcessId=$($Process.ProcessId)" -ErrorAction SilentlyContinue
    if (-not $Current -or $Current.CreationDate.ToUniversalTime().Ticks -ne $Process.CreationDate.ToUniversalTime().Ticks) { $Stopped = $true; break }
    Start-Sleep -Milliseconds 100
}
if (-not $Stopped) { throw "TUNNEL_STOP_FAILED: Verified tunnel-client PID $($Process.ProcessId) is still running." }
Remove-Item -LiteralPath $Paths.StateFile -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $Paths.PidFile -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $Paths.HealthUrlFile -Force -ErrorAction SilentlyContinue
Write-Host "[Nori] ChatGPT-MCP Tunnel STOPPED (verified PID $($Process.ProcessId))."
Write-Host '[Nori] Nori Core and unrelated tunnel-client processes were not stopped.'