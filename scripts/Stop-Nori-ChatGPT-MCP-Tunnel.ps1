[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'ChatGPT-MCP-Tunnel.psm1') -Force
$Paths = Get-NoriChatGPTTunnelPaths
$ExpectedClient = [IO.Path]::GetFullPath($Paths.ClientFile)
$ExpectedProfile = [IO.Path]::GetFullPath($Paths.ProfileFile)

# Stop any still-running PowerShell launcher for this exact installation before
# scanning tunnel-client processes. This fences late startup races after Core exit.
$StartScript = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'Start-Nori-ChatGPT-MCP-Tunnel.ps1')).Replace('/','\')
$StartupProcesses = @(
    Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
        $_.Name -in @('powershell.exe','pwsh.exe') -and
        ([string]$_.CommandLine).Replace('/','\').IndexOf($StartScript, [StringComparison]::OrdinalIgnoreCase) -ge 0
    }
)
foreach ($StartupProcess in $StartupProcesses) {
    $StartupPid = [int]$StartupProcess.ProcessId
    $StartupCreated = $StartupProcess.CreationDate.ToUniversalTime().Ticks
    $LiveStartup = Get-CimInstance Win32_Process -Filter "ProcessId=$StartupPid" -ErrorAction SilentlyContinue
    if ($LiveStartup -and $LiveStartup.CreationDate.ToUniversalTime().Ticks -eq $StartupCreated) {
        Stop-Process -Id $StartupPid -Force -ErrorAction SilentlyContinue
    }
    for ($Attempt = 0; $Attempt -lt 30; $Attempt++) {
        $LiveStartup = Get-CimInstance Win32_Process -Filter "ProcessId=$StartupPid" -ErrorAction SilentlyContinue
        if (-not $LiveStartup -or $LiveStartup.CreationDate.ToUniversalTime().Ticks -ne $StartupCreated) { break }
        Start-Sleep -Milliseconds 100
    }
    if ($LiveStartup -and $LiveStartup.CreationDate.ToUniversalTime().Ticks -eq $StartupCreated) {
        throw "TUNNEL_STARTUP_PROCESS_STOP_FAILED: Startup launcher PID $StartupPid is still running."
    }
}


function Test-NoriTunnelCandidate([object]$Candidate) {
    if (-not $Candidate) { return $false }
    $Executable = [string]$Candidate.ExecutablePath
    if ([string]::IsNullOrWhiteSpace($Executable)) { return $false }
    try { $Executable = [IO.Path]::GetFullPath($Executable) }
    catch [ArgumentException] { return $false }
    catch [NotSupportedException] { return $false }
    if (-not [string]::Equals($Executable, $ExpectedClient, [StringComparison]::OrdinalIgnoreCase)) { return $false }
    $CommandLine = ([string]$Candidate.CommandLine).Replace('/','\')
    return ($CommandLine.IndexOf($ExpectedProfile.Replace('/','\'), [StringComparison]::OrdinalIgnoreCase) -ge 0)
}

# Prefer the recorded PID + creation-time identity. If the state file is stale
# or missing, discover only a process whose executable AND profile both belong
# to this exact portable installation.
$Owned = $null
try { $Owned = Get-NoriChatGPTTunnelProcess -Paths $Paths }
catch { Write-Warning ('[Nori] Tunnel state could not be trusted; using exact executable/profile discovery: ' + $_.Exception.Message) }

$Candidates = @(
    Get-CimInstance Win32_Process -Filter "Name='tunnel-client.exe'" -ErrorAction SilentlyContinue |
    Where-Object { Test-NoriTunnelCandidate $_ }
)
if ($Owned) {
    $RecordedProcess = $Owned.Process
    $RecordedCandidate = @($Candidates | Where-Object { [int]$_.ProcessId -eq [int]$RecordedProcess.ProcessId } | Select-Object -First 1)
    if (-not $RecordedCandidate.Count -or $RecordedCandidate[0].CreationDate.ToUniversalTime().Ticks -ne $RecordedProcess.CreationDate.ToUniversalTime().Ticks) {
        throw 'TUNNEL_PROCESS_IDENTITY_CHANGED: Recorded tunnel PID no longer matches its executable/profile identity.'
    }
}

$RootProcesses = @($Candidates | Sort-Object ProcessId -Unique)
if (-not $RootProcesses.Count) {
    foreach ($File in @($Paths.StateFile, $Paths.PidFile, $Paths.HealthUrlFile)) {
        if (Test-Path -LiteralPath $File -PathType Leaf) { Remove-Item -LiteralPath $File -Force }
    }
    Write-Host '[Nori] ChatGPT-MCP Tunnel is already stopped; stale runtime markers reconciled.'
    exit 0
}

# Every candidate has both this installation's exact executable and exact
# profile path. Stop all duplicates, not just the PID in the latest state file.
# Snapshot all descendants while verified roots are alive; PID + creation-time
# checks prevent terminating unrelated processes after PID reuse.
$All = @(Get-CimInstance Win32_Process -ErrorAction Stop)
$Tree = New-Object System.Collections.Generic.List[object]
$Frontier = New-Object System.Collections.Generic.List[object]
$Seen = New-Object 'System.Collections.Generic.HashSet[int]'
foreach ($RootProcess in $RootProcesses) {
    [void]$Seen.Add([int]$RootProcess.ProcessId)
    $RootEntry = [pscustomobject]@{ Process = $RootProcess; Depth = 0 }
    $Tree.Add($RootEntry)
    $Frontier.Add($RootEntry)
}
while ($Frontier.Count -gt 0) {
    $Next = New-Object System.Collections.Generic.List[object]
    foreach ($Entry in $Frontier) {
        foreach ($Child in @($All | Where-Object {
            [int]$_.ParentProcessId -eq [int]$Entry.Process.ProcessId -and
            $_.CreationDate.ToUniversalTime().Ticks -ge $Entry.Process.CreationDate.ToUniversalTime().Ticks
        })) {
            $ChildId = [int]$Child.ProcessId
            if ($Seen.Add($ChildId)) {
                $ChildEntry = [pscustomobject]@{ Process = $Child; Depth = ([int]$Entry.Depth + 1) }
                $Tree.Add($ChildEntry)
                $Next.Add($ChildEntry)
            }
        }
    }
    $Frontier = $Next
}

foreach ($Entry in @($Tree | Where-Object { $_.Depth -gt 0 } | Sort-Object Depth -Descending)) {
    $Live = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$Entry.Process.ProcessId)" -ErrorAction SilentlyContinue
    if ($Live -and $Live.CreationDate.ToUniversalTime().Ticks -eq $Entry.Process.CreationDate.ToUniversalTime().Ticks) {
        Stop-Process -Id ([int]$Entry.Process.ProcessId) -Force -ErrorAction SilentlyContinue
    }
}
foreach ($RootProcess in $RootProcesses) {
    $LiveRoot = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$RootProcess.ProcessId)" -ErrorAction SilentlyContinue
    if ($LiveRoot -and $LiveRoot.CreationDate.ToUniversalTime().Ticks -eq $RootProcess.CreationDate.ToUniversalTime().Ticks) {
        try {
            $TaskKillPath = Join-Path $env:SystemRoot 'System32\taskkill.exe'
            if (Test-Path -LiteralPath $TaskKillPath -PathType Leaf) {
                [void](Start-Process -FilePath $TaskKillPath -ArgumentList @('/PID',[string]$RootProcess.ProcessId,'/T','/F') -PassThru -Wait -WindowStyle Hidden -ErrorAction Stop)
            }
        } catch {}
    }
}
for ($Attempt = 0; $Attempt -lt 60; $Attempt++) {
    $Remaining = @()
    foreach ($Entry in $Tree) {
        $Live = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$Entry.Process.ProcessId)" -ErrorAction SilentlyContinue
        if ($Live -and $Live.CreationDate.ToUniversalTime().Ticks -eq $Entry.Process.CreationDate.ToUniversalTime().Ticks) {
            $Remaining += $Entry
            if ($Entry.Depth -gt 0) {
                Stop-Process -Id ([int]$Entry.Process.ProcessId) -Force -ErrorAction SilentlyContinue
            }
            else {
                Stop-Process -Id ([int]$Entry.Process.ProcessId) -Force -ErrorAction SilentlyContinue
            }
        }
    }
    if (-not $Remaining.Count) { break }
    Start-Sleep -Milliseconds 100
}
$Remaining = @($Tree | Where-Object {
    $Entry = $_
    $Live = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$Entry.Process.ProcessId)" -ErrorAction SilentlyContinue
    $Live -and $Live.CreationDate.ToUniversalTime().Ticks -eq $Entry.Process.CreationDate.ToUniversalTime().Ticks
})
if ($Remaining.Count) {
    $ids = @($Remaining | ForEach-Object { [int]$_.Process.ProcessId }) -join ', '
    throw "TUNNEL_STOP_FAILED: Verified tunnel process tree remains running: $ids"
}

$StillMatching = @(
    Get-CimInstance Win32_Process -Filter "Name='tunnel-client.exe'" -ErrorAction SilentlyContinue |
    Where-Object { Test-NoriTunnelCandidate $_ }
)
if ($StillMatching.Count) {
    $ids = @($StillMatching | ForEach-Object { [int]$_.ProcessId }) -join ', '
    throw "TUNNEL_STOP_FAILED: Processes still reference this installation's tunnel profile: $ids"
}
foreach ($File in @($Paths.StateFile, $Paths.PidFile, $Paths.HealthUrlFile)) {
    if (Test-Path -LiteralPath $File -PathType Leaf) { Remove-Item -LiteralPath $File -Force }
}
$rootIds = @($RootProcesses | ForEach-Object { [int]$_.ProcessId }) -join ', '
Write-Host "[Nori] ChatGPT-MCP Tunnel STOPPED (verified root PID(s) $rootIds and $($Tree.Count - $RootProcesses.Count) descendant process(es))."