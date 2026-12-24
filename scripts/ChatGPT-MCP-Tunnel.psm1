Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:NoriTunnelCredentialFormat = 'nori-chatgpt-mcp-tunnel-credential'
$script:NoriTunnelCredentialVersion = 1
$script:NoriTunnelCredentialEntropy = 'Nori|ChatGPT-MCP-Tunnel|v1'
$script:NoriTunnelClientVersion = '0.0.23'
$script:NoriTunnelClientSha256 = 'c1a06b0ee0f6f5c50eef66069d97a1936188420717f20f9461e39d5f127932a4'

function Get-NoriChatGPTTunnelPaths {
    [CmdletBinding()]
    param(
        [string]$Root = (Split-Path -Parent $PSScriptRoot),
        [string]$DataRoot
    )

    $Root = [IO.Path]::GetFullPath($Root)
    if ([string]::IsNullOrWhiteSpace($DataRoot)) {
        if ($env:NORI_DATA_DIR) {
            $DataRoot = if ([IO.Path]::IsPathRooted($env:NORI_DATA_DIR)) { $env:NORI_DATA_DIR } else { Join-Path $Root $env:NORI_DATA_DIR }
        }
        else { $DataRoot = Join-Path $Root 'Data' }
    }
    $DataRoot = [IO.Path]::GetFullPath($DataRoot)
    $Base = Join-Path $DataRoot 'Runtime\ChatGPT-MCP-Tunnel'
    [pscustomobject]@{
        Root = $Root
        DataRoot = $DataRoot
        Base = $Base
        LocalSecrets = Join-Path $Base 'local-secrets'
        SettingsFile = Join-Path $Base 'connection.json'
        CredentialFile = Join-Path (Join-Path $Base 'local-secrets') 'credentials.json.enc'
        ProfileFile = Join-Path $Base 'mcp-conf.yaml'
        StateFile = Join-Path $Base 'tunnel-process.json'
        PidFile = Join-Path $Base 'tunnel-client.pid'
        HealthUrlFile = Join-Path $Base 'health-url.txt'
        LogDir = Join-Path $Base 'logs'
        StdoutLog = Join-Path (Join-Path $Base 'logs') 'tunnel.stdout.log'
        StderrLog = Join-Path (Join-Path $Base 'logs') 'tunnel.stderr.log'
        DoctorLog = Join-Path (Join-Path $Base 'logs') 'doctor-latest.log'
        HealthLog = Join-Path (Join-Path $Base 'logs') 'health-latest.log'
        ClientFile = Join-Path $Root 'Runtime\Tunnel\tunnel-client.exe'
        LicenseFile = Join-Path $Root 'third_party\tunnel-client\LICENSE'
    }
}

function Initialize-NoriChatGPTTunnelDirectories {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)]$Paths)

    foreach ($Directory in @($Paths.Base, $Paths.LocalSecrets, $Paths.LogDir)) {
        New-Item -ItemType Directory -Force -Path $Directory | Out-Null
    }
    Set-NoriChatGPTTunnelDirectoryAcl -Path $Paths.Base
    Set-NoriChatGPTTunnelDirectoryAcl -Path $Paths.LocalSecrets
    return $Paths
}

function Set-NoriChatGPTTunnelDirectoryAcl {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)][string]$Path)

    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
        throw 'ChatGPT-MCP Tunnel credential storage requires Windows DPAPI.'
    }
    $CurrentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $SystemSid = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
    $Acl = New-Object Security.AccessControl.DirectorySecurity
    $Acl.SetAccessRuleProtection($true, $false)
    foreach ($Sid in @($CurrentSid, $SystemSid)) {
        $Rule = New-Object Security.AccessControl.FileSystemAccessRule(
            $Sid,
            [Security.AccessControl.FileSystemRights]::FullControl,
            [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit',
            [Security.AccessControl.PropagationFlags]::None,
            [Security.AccessControl.AccessControlType]::Allow
        )
        [void]$Acl.AddAccessRule($Rule)
    }
    [IO.Directory]::SetAccessControl($Path, $Acl)
}

function Test-NoriChatGPTTunnelCredentialAcl {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)][string]$Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
    try {
        $Allowed = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18')
        $DirectoryAcl = [IO.Directory]::GetAccessControl((Split-Path -Parent $Path))
        if (-not $DirectoryAcl.AreAccessRulesProtected) { return $false }
        foreach ($Rule in @($DirectoryAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))) {
            if ($Rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or $Allowed -notcontains $Rule.IdentityReference.Value) { return $false }
        }
        $FileAcl = [IO.File]::GetAccessControl($Path)
        foreach ($Rule in @($FileAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))) {
            if ($Rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or $Allowed -notcontains $Rule.IdentityReference.Value) { return $false }
        }
        return $true
    }
    catch { return $false }
}

function Set-NoriChatGPTTunnelCredentialAcl {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw 'CREDENTIAL_ACL_FAILED: Credential file is missing.' }
    $Directory = Split-Path -Parent $Path
    if (-not (Test-Path -LiteralPath $Directory -PathType Container)) { throw 'CREDENTIAL_ACL_FAILED: Credential directory is missing.' }
    Set-NoriChatGPTTunnelDirectoryAcl -Path $Directory
    $CurrentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $SystemSid = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
    $Acl = New-Object Security.AccessControl.FileSecurity
    $Acl.SetAccessRuleProtection($true, $false)
    foreach ($Sid in @($CurrentSid, $SystemSid)) {
        $Rule = New-Object Security.AccessControl.FileSystemAccessRule(
            $Sid,
            [Security.AccessControl.FileSystemRights]::FullControl,
            [Security.AccessControl.AccessControlType]::Allow
        )
        [void]$Acl.AddAccessRule($Rule)
    }
    [IO.File]::SetAccessControl($Path, $Acl)
    if (-not (Test-NoriChatGPTTunnelCredentialAcl -Path $Path)) { throw 'CREDENTIAL_ACL_FAILED: Credential ACL could not be restricted to the current user and SYSTEM.' }
}

function Write-NoriChatGPTTunnelCredential {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory=$true)]$Paths,
        [Parameter(Mandatory=$true)][string]$RuntimeApiKey
    )
    if ([string]::IsNullOrWhiteSpace($RuntimeApiKey)) { throw 'CREDENTIAL_INVALID: Runtime API key is empty.' }
    Add-Type -AssemblyName System.Security -ErrorAction Stop
    Initialize-NoriChatGPTTunnelDirectories -Paths $Paths | Out-Null

    $Utf8 = New-Object Text.UTF8Encoding($false)
    $PlainBytes = $null
    $ProtectedBytes = $null
    $Entropy = $null
    $PlainJson = $null
    try {
        $PlainJson = ([ordered]@{ runtime_api_key = $RuntimeApiKey } | ConvertTo-Json -Compress)
        $PlainBytes = $Utf8.GetBytes($PlainJson)
        $Entropy = $Utf8.GetBytes($script:NoriTunnelCredentialEntropy)
        $ProtectedBytes = [Security.Cryptography.ProtectedData]::Protect(
            $PlainBytes, $Entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser
        )
        $Envelope = [ordered]@{
            format = $script:NoriTunnelCredentialFormat
            version = $script:NoriTunnelCredentialVersion
            provider = 'windows-dpapi'
            scope = 'CurrentUser'
            updated_at = [DateTimeOffset]::UtcNow.ToString('o')
            ciphertext = [Convert]::ToBase64String($ProtectedBytes)
        }
        $Temporary = Join-Path $Paths.LocalSecrets ('credentials.' + [guid]::NewGuid().ToString('N') + '.tmp')
        try {
            [IO.File]::WriteAllText($Temporary, ($Envelope | ConvertTo-Json -Depth 4), $Utf8)
            Move-Item -LiteralPath $Temporary -Destination $Paths.CredentialFile -Force
        }
        finally { Remove-Item -LiteralPath $Temporary -Force -ErrorAction SilentlyContinue }
        if (-not (Test-NoriChatGPTTunnelCredentialAcl -Path $Paths.CredentialFile)) {
            throw 'CREDENTIAL_ACL_FAILED: DPAPI credential ACL is not restricted to the current user and SYSTEM.'
        }
        return [pscustomobject]@{ saved = $true; provider = 'windows-dpapi'; scope = 'CurrentUser'; acl_hardened = $true }
    }
    finally {
        if ($PlainBytes) { [Array]::Clear($PlainBytes, 0, $PlainBytes.Length) }
        if ($ProtectedBytes) { [Array]::Clear($ProtectedBytes, 0, $ProtectedBytes.Length) }
        if ($Entropy) { [Array]::Clear($Entropy, 0, $Entropy.Length) }
        Remove-Variable PlainJson, RuntimeApiKey -ErrorAction SilentlyContinue
    }
}

function Read-NoriChatGPTTunnelCredential {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)]$Paths)

    if (-not (Test-Path -LiteralPath $Paths.CredentialFile -PathType Leaf)) {
        throw 'CREDENTIAL_NOT_CONFIGURED: Configure ChatGPT-MCP in Nori Settings first.'
    }
    if (-not (Test-NoriChatGPTTunnelCredentialAcl -Path $Paths.CredentialFile)) {
        # ZIP extraction can replace NTFS ACL inheritance. Re-harden this
        # dedicated secrets directory/file before decrypting. DPAPI still
        # enforces the original Windows CurrentUser identity.
        Set-NoriChatGPTTunnelCredentialAcl -Path $Paths.CredentialFile
    }
    Add-Type -AssemblyName System.Security -ErrorAction Stop
    $Envelope = Get-Content -LiteralPath $Paths.CredentialFile -Raw | ConvertFrom-Json -ErrorAction Stop
    if ([string]$Envelope.format -ne $script:NoriTunnelCredentialFormat -or
        [int]$Envelope.version -ne $script:NoriTunnelCredentialVersion -or
        [string]$Envelope.provider -ne 'windows-dpapi' -or
        [string]$Envelope.scope -ne 'CurrentUser' -or
        [string]::IsNullOrWhiteSpace([string]$Envelope.ciphertext)) {
        throw 'CREDENTIAL_FORMAT_INVALID: Unsupported Nori tunnel credential envelope.'
    }
    $ProtectedBytes = $null
    $PlainBytes = $null
    $Entropy = $null
    try {
        $ProtectedBytes = [Convert]::FromBase64String([string]$Envelope.ciphertext)
        $Entropy = (New-Object Text.UTF8Encoding($false)).GetBytes($script:NoriTunnelCredentialEntropy)
        $PlainBytes = [Security.Cryptography.ProtectedData]::Unprotect(
            $ProtectedBytes, $Entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser
        )
        $Payload = (New-Object Text.UTF8Encoding($false)).GetString($PlainBytes) | ConvertFrom-Json -ErrorAction Stop
        if ([string]::IsNullOrWhiteSpace([string]$Payload.runtime_api_key)) {
            throw 'CREDENTIAL_FORMAT_INVALID: Decrypted credential payload is incomplete.'
        }
        return [pscustomobject]@{ RuntimeApiKey = [string]$Payload.runtime_api_key }
    }
    catch {
        if ($_.Exception.Message -like 'CREDENTIAL_*') { throw }
        throw "CREDENTIAL_DECRYPT_FAILED: Could not decrypt the Nori tunnel credential for this Windows user. $($_.Exception.Message)"
    }
    finally {
        if ($ProtectedBytes) { [Array]::Clear($ProtectedBytes, 0, $ProtectedBytes.Length) }
        if ($PlainBytes) { [Array]::Clear($PlainBytes, 0, $PlainBytes.Length) }
        if ($Entropy) { [Array]::Clear($Entropy, 0, $Entropy.Length) }
        Remove-Variable Payload -ErrorAction SilentlyContinue
    }
}

function Get-NoriChatGPTTunnelSettings {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)]$Paths)

    if (-not (Test-Path -LiteralPath $Paths.SettingsFile -PathType Leaf)) {
        throw 'CONNECTION_SETTINGS_NOT_CONFIGURED: Run Setup-Nori-ChatGPT-MCP-Tunnel.cmd first.'
    }
    try { $Settings = Get-Content -LiteralPath $Paths.SettingsFile -Raw | ConvertFrom-Json -ErrorAction Stop }
    catch { throw "CONNECTION_SETTINGS_INVALID: Could not parse local connection settings. $($_.Exception.Message)" }
    if ([int]$Settings.version -ne 1 -or
        [string]::IsNullOrWhiteSpace([string]$Settings.tunnel_id) -or
        [string]$Settings.tunnel_id -notmatch '^[A-Za-z0-9._-]{8,160}$' -or
        [string]::IsNullOrWhiteSpace([string]$Settings.organization_id) -or
        [string]$Settings.organization_id -notmatch '^[A-Za-z0-9._-]{3,160}$' -or
        [int]$Settings.health_port -lt 1024 -or [int]$Settings.health_port -gt 65535) {
        throw 'CONNECTION_SETTINGS_INVALID: Tunnel ID, Organization ID, or health port is invalid.'
    }
    if (-not $Settings.PSObject.Properties['mcp_port']) { $Settings | Add-Member -NotePropertyName mcp_port -NotePropertyValue 8899 }
    if ([int]$Settings.mcp_port -lt 1024 -or [int]$Settings.mcp_port -gt 65535) { throw 'CONNECTION_SETTINGS_INVALID: MCP port is invalid.' }
    return $Settings
}

function Save-NoriChatGPTTunnelSettings {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory=$true)]$Paths,
        [Parameter(Mandatory=$true)][string]$TunnelId,
        [Parameter(Mandatory=$true)][string]$OrganizationId,
        [Parameter(Mandatory=$true)][ValidateRange(1024,65535)][int]$HealthPort,
        [ValidateRange(1024,65535)][int]$McpPort = 8899
    )
    if ($TunnelId -notmatch '^[A-Za-z0-9._-]{8,160}$') { throw 'CONNECTION_SETTINGS_INVALID: Tunnel ID format is invalid.' }
    if ($OrganizationId -notmatch '^[A-Za-z0-9._-]{3,160}$') { throw 'CONNECTION_SETTINGS_INVALID: Organization ID format is invalid.' }
    Initialize-NoriChatGPTTunnelDirectories -Paths $Paths | Out-Null
    $Settings = [ordered]@{
        version = 1
        tunnel_id = $TunnelId
        organization_id = $OrganizationId
        health_port = $HealthPort
        mcp_port = $McpPort
        updated_at = [DateTimeOffset]::UtcNow.ToString('o')
    }
    [IO.File]::WriteAllText($Paths.SettingsFile, (($Settings | ConvertTo-Json -Depth 4) + [Environment]::NewLine), (New-Object Text.UTF8Encoding($false)))
    return [pscustomobject]@{ saved = $true; health_port = $HealthPort; mcp_port = $McpPort }
}

function Get-NoriAvailableLoopbackPort {
    $Listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try {
        $Listener.Start()
        return [int]$Listener.LocalEndpoint.Port
    }
    finally { $Listener.Stop() }
}

function Get-NoriChatGPTMcpEndpoint {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)]$Paths)

    $RuntimeRoot = Join-Path $Paths.DataRoot 'Runtime'
    $NoriStateFile = Join-Path $RuntimeRoot 'nori-process.json'
    if (-not (Test-Path -LiteralPath $NoriStateFile -PathType Leaf)) {
        throw 'NORI_NOT_RUNNING: Start Nori before starting its ChatGPT-MCP tunnel.'
    }
    $NoriState = Get-Content -LiteralPath $NoriStateFile -Raw | ConvertFrom-Json -ErrorAction Stop
    $McpStateFile = Join-Path $RuntimeRoot 'chatgpt-mcp-loopback.json'
    if(Test-Path -LiteralPath $McpStateFile -PathType Leaf){
        $McpState = Get-Content -LiteralPath $McpStateFile -Raw | ConvertFrom-Json -ErrorAction Stop
        if([int]$McpState.processId -ne [int]$NoriState.processId){
            throw 'CHATGPT_MCP_LOOPBACK_STALE: Loopback MCP listener belongs to a different Nori process.'
        }
        if($McpState.createdUtc -and $NoriState.createdUtc){
            $delta=[Math]::Abs(([DateTime]::Parse([string]$McpState.createdUtc).ToUniversalTime()-[DateTime]::Parse([string]$NoriState.createdUtc).ToUniversalTime()).TotalSeconds)
            if($delta -gt 10){throw 'CHATGPT_MCP_LOOPBACK_STALE: Loopback MCP listener process identity does not match Nori.'}
        }
        $Base = [Uri][string]$McpState.url
    }else{
        # Backward compatibility for installations whose main Nori listener is loopback.
        $Base = [Uri][string]$NoriState.url
    }
    if ($Base.Scheme -ne 'http' -or $Base.Host -notin @('localhost','127.0.0.1','::1') -or $Base.UserInfo -or $Base.Query -or $Base.Fragment) {
        throw 'NORI_ENDPOINT_NOT_PRIVATE: ChatGPT-MCP tunnel requires a dedicated loopback-only Nori listener.'
    }
    $Endpoint = $Base.GetLeftPart([UriPartial]::Authority).TrimEnd('/') + '/mcp/chatgpt'
    $Headers = @{ Accept = 'application/json, text/event-stream' }
    $Body = @{ jsonrpc = '2.0'; id = 1; method = 'initialize'; params = @{ protocolVersion = '2025-11-25'; capabilities = @{}; clientInfo = @{ name = 'nori-tunnel-health'; version = '1' } } } | ConvertTo-Json -Depth 8 -Compress
    try {
        $Response = Invoke-RestMethod -Method Post -Uri $Endpoint -Headers $Headers -ContentType 'application/json' -Body $Body -TimeoutSec 5
    }
    catch { throw "CHATGPT_MCP_UNAVAILABLE: Nori /mcp/chatgpt did not accept an MCP initialize request. $($_.Exception.Message)" }
    if ($Response.result.serverInfo.name -ne 'nori-chatgpt-mcp') {
        throw 'CHATGPT_MCP_IDENTITY_MISMATCH: The loopback endpoint did not identify as Nori ChatGPT-MCP.'
    }
    return $Endpoint
}
function Write-NoriChatGPTTunnelProfile {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory=$true)]$Paths,
        [Parameter(Mandatory=$true)]$Settings,
        [Parameter(Mandatory=$true)][string]$McpEndpoint
    )
    if ($McpEndpoint -notmatch '^http://(127\.0\.0\.1|localhost|\[::1\]):\d+/mcp/chatgpt$') {
        throw 'MCP_ENDPOINT_INVALID: Only a loopback Nori ChatGPT-MCP endpoint is permitted.'
    }
    Initialize-NoriChatGPTTunnelDirectories -Paths $Paths | Out-Null
    $Yaml = @"
# Generated by Nori from local-only connection settings.
# Runtime API key is injected through CONTROL_PLANE_API_KEY at process start.
config_version: 1

control_plane:
  # Nori uses the static-credential main MCP channel; do not gate polling on unused Harpoon OAuth discovery.
  poll_channels: [main]
  base_url: "https://api.openai.com"
  tunnel_id: "$($Settings.tunnel_id)"
  api_key: "env:CONTROL_PLANE_API_KEY"

health:
  listen_addr: "127.0.0.1:$($Settings.health_port)"
  url_file: "health-url.txt"

admin_ui:
  open_browser: false

log:
  level: info
  format: json

mcp:
  oauth_discovery: disabled
  server_urls:
    - channel: main
      url: "$McpEndpoint"
"@
    [IO.File]::WriteAllText($Paths.ProfileFile, $Yaml + [Environment]::NewLine, (New-Object Text.UTF8Encoding($false)))
    return $Paths.ProfileFile
}

function Get-NoriChatGPTTunnelProcess {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)]$Paths)

    if (-not (Test-Path -LiteralPath $Paths.StateFile -PathType Leaf)) { return $null }
    try { $State = Get-Content -LiteralPath $Paths.StateFile -Raw | ConvertFrom-Json -ErrorAction Stop }
    catch { throw "TUNNEL_STATE_INVALID: Cannot parse local tunnel process state. $($_.Exception.Message)" }
    $Process = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$State.process_id)" -ErrorAction SilentlyContinue
    if (-not $Process) { return $null }
    $ExpectedClient = [IO.Path]::GetFullPath($Paths.ClientFile)
    if (-not [string]::Equals([IO.Path]::GetFullPath([string]$Process.ExecutablePath), $ExpectedClient, [StringComparison]::OrdinalIgnoreCase)) { return $null }
    if (-not $Process.CommandLine -or $Process.CommandLine.Replace('/','\').IndexOf($Paths.ProfileFile.Replace('/','\'), [StringComparison]::OrdinalIgnoreCase) -lt 0) { return $null }
    $Created = $Process.CreationDate.ToUniversalTime()
    if ($State.created_utc) {
        $ExpectedCreated = [DateTime]::Parse([string]$State.created_utc).ToUniversalTime()
        if ([Math]::Abs(($Created - $ExpectedCreated).TotalSeconds) -gt 3) { return $null }
    }
    return [pscustomobject]@{ Process = $Process; State = $State }
}

function Test-NoriChatGPTTunnelIdInUse {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)][string]$TunnelId, [Parameter(Mandatory=$true)]$Paths)

    # CIM can briefly return a process whose ExecutablePath is null or malformed
    # while another tunnel-client is exiting. Do not pass such values to GetFullPath.
    foreach ($Process in @(Get-CimInstance Win32_Process -Filter "Name='tunnel-client.exe'" -ErrorAction SilentlyContinue)) {
        if (-not $Process) { continue }
        $ExecutablePath = [string]$Process.ExecutablePath
        $SameClient = $false
        if (-not [string]::IsNullOrWhiteSpace($ExecutablePath)) {
            try {
                $SameClient = [string]::Equals(
                    [IO.Path]::GetFullPath($ExecutablePath),
                    [IO.Path]::GetFullPath($Paths.ClientFile),
                    [StringComparison]::OrdinalIgnoreCase
                )
            }
            catch [ArgumentException] { $SameClient = $false }
            catch [NotSupportedException] { $SameClient = $false }
        }
        if ($SameClient) {
            $Owned = Get-NoriChatGPTTunnelProcess -Paths $Paths
            if ($Owned -and [int]$Owned.Process.ProcessId -eq [int]$Process.ProcessId) { continue }
        }
        $CommandLine = [string]$Process.CommandLine
        $ProfileMatch = [regex]::Match($CommandLine, '(?i)--profile-file\s+"?([^"]+?\.ya?ml)"?(?:\s|$)')
        if ($ProfileMatch.Success -and (Test-Path -LiteralPath $ProfileMatch.Groups[1].Value -PathType Leaf)) {
            $Text = Get-Content -LiteralPath $ProfileMatch.Groups[1].Value -Raw
            $IdMatch = [regex]::Match($Text, '(?m)^\s*tunnel_id:\s*"([^"]+)"')
            if ($IdMatch.Success -and $IdMatch.Groups[1].Value -eq $TunnelId) {
                return [pscustomobject]@{ in_use = $true; process_id = [int]$Process.ProcessId; executable = $ExecutablePath }
            }
        }
    }
    return [pscustomobject]@{ in_use = $false; process_id = $null; executable = $null }
}

function Get-NoriChatGPTTunnelClientVersion {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)][string]$ClientPath)
    if (-not (Test-Path -LiteralPath $ClientPath -PathType Leaf)) { throw "TUNNEL_CLIENT_MISSING: $ClientPath" }
    $Raw = (& $ClientPath --version 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $Raw -notmatch '^(?<version>\d+\.\d+\.\d+)') { throw 'TUNNEL_CLIENT_VERSION_INVALID: Cannot read tunnel-client version.' }
    if ($Matches.version -ne $script:NoriTunnelClientVersion) { throw "TUNNEL_CLIENT_VERSION_UNSUPPORTED: Expected $script:NoriTunnelClientVersion, found $($Matches.version)." }
    $Hash = (Get-FileHash -LiteralPath $ClientPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($Hash -ne $script:NoriTunnelClientSha256) { throw 'TUNNEL_CLIENT_HASH_MISMATCH: Bundled tunnel-client binary does not match the pinned official release.' }
    return [pscustomobject]@{ version = $Matches.version; sha256 = $Hash }
}

Export-ModuleMember -Function Get-NoriChatGPTTunnelPaths,Initialize-NoriChatGPTTunnelDirectories,Set-NoriChatGPTTunnelDirectoryAcl,Test-NoriChatGPTTunnelCredentialAcl,Set-NoriChatGPTTunnelCredentialAcl,Write-NoriChatGPTTunnelCredential,Read-NoriChatGPTTunnelCredential,Get-NoriChatGPTTunnelSettings,Save-NoriChatGPTTunnelSettings,Get-NoriAvailableLoopbackPort,Get-NoriChatGPTMcpEndpoint,Write-NoriChatGPTTunnelProfile,Get-NoriChatGPTTunnelProcess,Test-NoriChatGPTTunnelIdInUse,Get-NoriChatGPTTunnelClientVersion