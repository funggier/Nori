[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'ChatGPT-MCP-Tunnel.psm1') -Force
$Paths = Get-NoriChatGPTTunnelPaths
if (-not (Test-Path -LiteralPath $Paths.SettingsFile -PathType Leaf)) {
    Write-Host '[Nori] ChatGPT-MCP Tunnel: NOT CONFIGURED'
    exit 1
}
$Settings = Get-NoriChatGPTTunnelSettings -Paths $Paths
$ClientInfo = $null
try { $ClientInfo = Get-NoriChatGPTTunnelClientVersion -ClientPath $Paths.ClientFile }
catch { Write-Warning $_.Exception.Message }
$Owned = Get-NoriChatGPTTunnelProcess -Paths $Paths
if (-not $Owned) {
    Write-Host '[Nori] ChatGPT-MCP Tunnel: STOPPED'
    if (Test-Path -LiteralPath $Paths.StateFile) { Write-Warning '[Nori] Stale/mismatched process state; no process was touched.' }
}
else {
    Write-Host "[Nori] ChatGPT-MCP Tunnel: RUNNING (PID $($Owned.Process.ProcessId))"
    if ($ClientInfo) { Write-Host "[Nori] Tunnel client: $($ClientInfo.version)" }
    if (Test-Path -LiteralPath $Paths.HealthUrlFile) {
        $HealthBase = (Get-Content -LiteralPath $Paths.HealthUrlFile -Raw).Trim().TrimEnd('/')
        foreach ($Name in @('healthz','readyz')) {
            try {
                $Probe = Invoke-WebRequest -UseBasicParsing -Uri "$HealthBase/$Name" -TimeoutSec 3
                Write-Host ('[Nori] ' + $Name + ': HTTP ' + [int]$Probe.StatusCode)
            } catch { Write-Warning "[Nori] $Name probe failed: $($_.Exception.Message)" }
        }
        $HealthOutput = & $Paths.ClientFile health --json --url-file $Paths.HealthUrlFile --pid-file $Paths.PidFile --require-control-plane-poll 2>&1
        if ($LASTEXITCODE -eq 0) { Write-Host '[Nori] Control-plane poll: PASS' }
        else { Write-Warning "[Nori] Control-plane poll: FAIL ($LASTEXITCODE)" }
    }
    else { Write-Warning '[Nori] Health URL is not available yet.' }
}
try {
    $Endpoint = Get-NoriChatGPTMcpEndpoint -Paths $Paths
    Write-Host "[Nori] Local ChatGPT-MCP endpoint: PASS ($Endpoint)"
}
catch { Write-Warning "[Nori] Local ChatGPT-MCP endpoint: $($_.Exception.Message)" }
Write-Host '[Nori] Startup policy: automatic when configured; Nori Core owns and stops this tunnel during shutdown.'
Write-Host '[Nori] Tunnel ID: configured (value hidden)'