[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'ChatGPT-MCP-Tunnel.psm1') -Force
$Paths = Get-NoriChatGPTTunnelPaths
Initialize-NoriChatGPTTunnelDirectories -Paths $Paths | Out-Null
$Existing = Get-NoriChatGPTTunnelProcess -Paths $Paths
if ($Existing) {
    Write-Host "[Nori] ChatGPT-MCP Tunnel already running (PID $($Existing.Process.ProcessId))."
    exit 0
}
if (Test-Path -LiteralPath $Paths.StateFile) {
    Write-Warning '[Nori] Removing stale Nori tunnel process state; no process was stopped.'
    Remove-Item -LiteralPath $Paths.StateFile -Force
}
if (-not (Test-Path -LiteralPath $Paths.ClientFile -PathType Leaf)) {
    throw 'TUNNEL_CLIENT_MISSING: Build the Portable package or install the pinned tunnel-client into Runtime\Tunnel.'
}
$ClientInfo = Get-NoriChatGPTTunnelClientVersion -ClientPath $Paths.ClientFile
$Settings = Get-NoriChatGPTTunnelSettings -Paths $Paths
$Endpoint = Get-NoriChatGPTMcpEndpoint -Paths $Paths
$Collision = Test-NoriChatGPTTunnelIdInUse -TunnelId ([string]$Settings.tunnel_id) -Paths $Paths
if ($Collision.in_use) {
    throw "TUNNEL_ID_ALREADY_ACTIVE: Tunnel ID is already used by tunnel-client PID $($Collision.process_id) at '$($Collision.executable)'. Stop that existing client first; Nori will not terminate another installation."
}
$Credential = Read-NoriChatGPTTunnelCredential -Paths $Paths
$Profile = Write-NoriChatGPTTunnelProfile -Paths $Paths -Settings $Settings -McpEndpoint $Endpoint
$PreviousApiKey = [Environment]::GetEnvironmentVariable('CONTROL_PLANE_API_KEY', 'Process')
$PreviousOrganization = [Environment]::GetEnvironmentVariable('CONTROL_PLANE_ORGANIZATION_ID', 'Process')
$Process = $null
try {
    $env:CONTROL_PLANE_API_KEY = $Credential.RuntimeApiKey
    $env:CONTROL_PLANE_ORGANIZATION_ID = [string]$Settings.organization_id
    $DoctorArgs = @('doctor','--profile-file',('"' + $Profile + '"'),'--control-plane.organization-id',[string]$Settings.organization_id,'--pid.file',('"' + $Paths.PidFile + '"'),'--explain')
    $DoctorOutput = & $Paths.ClientFile @DoctorArgs 2>&1
    $DoctorExit = $LASTEXITCODE
    ($DoctorOutput | Out-String) | Set-Content -LiteralPath $Paths.DoctorLog -Encoding UTF8
    if ($DoctorExit -ne 0) { throw "TUNNEL_DOCTOR_FAILED: tunnel-client doctor exited $DoctorExit. See $($Paths.DoctorLog)." }
    Set-Content -LiteralPath $Paths.StdoutLog -Value '' -NoNewline
    Set-Content -LiteralPath $Paths.StderrLog -Value '' -NoNewline
    $Arguments = @('run','--profile-file',('"' + $Profile + '"'),'--control-plane.organization-id',[string]$Settings.organization_id,'--pid.file',('"' + $Paths.PidFile + '"'))
    $Process = Start-Process -FilePath $Paths.ClientFile -WorkingDirectory $Paths.Base -ArgumentList $Arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput $Paths.StdoutLog -RedirectStandardError $Paths.StderrLog
    $Live = $null
    for ($Attempt = 0; $Attempt -lt 50; $Attempt++) {
        Start-Sleep -Milliseconds 100
        $Live = Get-CimInstance Win32_Process -Filter "ProcessId=$($Process.Id)" -ErrorAction SilentlyContinue
        if (-not $Live) { break }
        if ([string]::Equals([IO.Path]::GetFullPath([string]$Live.ExecutablePath), [IO.Path]::GetFullPath($Paths.ClientFile), [StringComparison]::OrdinalIgnoreCase) -and
            $Live.CommandLine.Replace('/','\').IndexOf($Profile.Replace('/','\'), [StringComparison]::OrdinalIgnoreCase) -ge 0) { break }
    }
    if (-not $Live -or -not $Live.ExecutablePath -or
        -not [string]::Equals([IO.Path]::GetFullPath([string]$Live.ExecutablePath), [IO.Path]::GetFullPath($Paths.ClientFile), [StringComparison]::OrdinalIgnoreCase) -or
        $Live.CommandLine.Replace('/','\').IndexOf($Profile.Replace('/','\'), [StringComparison]::OrdinalIgnoreCase) -lt 0) {
        throw 'TUNNEL_START_IDENTITY_FAILED: Started process identity could not be verified.'
    }
    $State = [ordered]@{
        process_id = [int]$Live.ProcessId
        created_utc = $Live.CreationDate.ToUniversalTime().ToString('o')
        executable = [IO.Path]::GetFullPath($Paths.ClientFile)
        profile = [IO.Path]::GetFullPath($Profile)
        tunnel_id = [string]$Settings.tunnel_id
        endpoint = $Endpoint
        version = $ClientInfo.version
        started_utc = [DateTimeOffset]::UtcNow.ToString('o')
    }
    [IO.File]::WriteAllText($Paths.StateFile, (($State | ConvertTo-Json -Depth 5) + [Environment]::NewLine), (New-Object Text.UTF8Encoding($false)))
    $Ready = $false
    for ($Attempt = 0; $Attempt -lt 60; $Attempt++) {
        $Owned = Get-NoriChatGPTTunnelProcess -Paths $Paths
        if (-not $Owned) { break }
        if (Test-Path -LiteralPath $Paths.HealthUrlFile -PathType Leaf) {
            $HealthBase = (Get-Content -LiteralPath $Paths.HealthUrlFile -Raw).Trim().TrimEnd('/')
            try {
                $Probe = Invoke-WebRequest -UseBasicParsing -Uri "$HealthBase/readyz" -TimeoutSec 2
                if ([int]$Probe.StatusCode -eq 200) { $Ready = $true; break }
            } catch {}
        }
        Start-Sleep -Milliseconds 500
    }
    if (-not $Ready) {
        $Owned = Get-NoriChatGPTTunnelProcess -Paths $Paths
        if ($Owned) { Stop-Process -Id ([int]$Owned.Process.ProcessId) -Force; Start-Sleep -Milliseconds 500 }
        Remove-Item -LiteralPath $Paths.StateFile -Force -ErrorAction SilentlyContinue
        throw "TUNNEL_READINESS_FAILED: Tunnel client did not become ready. Inspect $($Paths.StderrLog)."
    }
    $HealthExit = 2
    $HealthOutput = @()
    # The first control-plane long poll can take 30s plus its 5s deadline guardrail; leave startup margin before declaring failure.
    for ($Attempt = 0; $Attempt -lt 60; $Attempt++) {
        $HealthOutput = & $Paths.ClientFile health --json --url-file $Paths.HealthUrlFile --pid-file $Paths.PidFile --require-control-plane-poll 2>&1
        $HealthExit = $LASTEXITCODE
        ($HealthOutput | Out-String) | Set-Content -LiteralPath $Paths.HealthLog -Encoding UTF8
        if ($HealthExit -eq 0) { break }
        if ($HealthExit -ne 2) { break }
        Start-Sleep -Seconds 1
    }
    if ($HealthExit -ne 0) { throw "TUNNEL_CONTROL_PLANE_UNHEALTHY: tunnel-client health exited $HealthExit after startup retries. Inspect $($Paths.HealthLog) and $($Paths.StderrLog)." }
    Write-Host "[Nori] ChatGPT-MCP Tunnel STARTED (PID $($Live.ProcessId))."
    Write-Host "[Nori] Tunnel client: $($ClientInfo.version) / SHA-256 verified."
    Write-Host "[Nori] MCP target: $Endpoint"
    Write-Host '[Nori] Bound channel: main (Streamable HTTP).'
    Write-Host '[Nori] Health: readiness + control-plane poll PASS.'
}
catch {
    if ($Process) {
        try {
            $Candidate = Get-CimInstance Win32_Process -Filter "ProcessId=$($Process.Id)" -ErrorAction SilentlyContinue
            $CandidateMatches = $Candidate -and $Candidate.ExecutablePath -and
                [string]::Equals([IO.Path]::GetFullPath([string]$Candidate.ExecutablePath), [IO.Path]::GetFullPath($Paths.ClientFile), [StringComparison]::OrdinalIgnoreCase) -and
                $Candidate.CommandLine -and $Candidate.CommandLine.Replace('/','\').IndexOf($Profile.Replace('/','\\'), [StringComparison]::OrdinalIgnoreCase) -ge 0
            if ($CandidateMatches) {
                $StartedAt = $Process.StartTime.ToUniversalTime()
                $CandidateAt = $Candidate.CreationDate.ToUniversalTime()
                if ([Math]::Abs(($CandidateAt - $StartedAt).TotalSeconds) -le 3) {
                    Stop-Process -Id ([int]$Candidate.ProcessId) -Force -ErrorAction SilentlyContinue
                }
            }
        } catch {}
        Remove-Item -LiteralPath $Paths.StateFile -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $Paths.PidFile -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $Paths.HealthUrlFile -Force -ErrorAction SilentlyContinue
    }
    throw
}
finally {
    if ($null -eq $PreviousApiKey) { Remove-Item Env:CONTROL_PLANE_API_KEY -ErrorAction SilentlyContinue } else { $env:CONTROL_PLANE_API_KEY = $PreviousApiKey }
    if ($null -eq $PreviousOrganization) { Remove-Item Env:CONTROL_PLANE_ORGANIZATION_ID -ErrorAction SilentlyContinue } else { $env:CONTROL_PLANE_ORGANIZATION_ID = $PreviousOrganization }
    Remove-Variable Credential -ErrorAction SilentlyContinue
}