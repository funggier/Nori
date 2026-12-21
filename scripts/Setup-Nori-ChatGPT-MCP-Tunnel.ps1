[CmdletBinding()]
param([string]$LConnectRoot,[string]$TunnelId,[string]$OrganizationId,[switch]$Force)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'ChatGPT-MCP-Tunnel.psm1') -Force
$Paths = Get-NoriChatGPTTunnelPaths
$ExistingSettings = Test-Path -LiteralPath $Paths.SettingsFile -PathType Leaf
$ExistingCredential = Test-Path -LiteralPath $Paths.CredentialFile -PathType Leaf
if (($ExistingSettings -or $ExistingCredential) -and -not $Force) {
    throw 'SETUP_ALREADY_CONFIGURED: Existing Nori ChatGPT-MCP Tunnel settings or credential found. Use -Force only when intentionally replacing them.'
}
$RuntimeApiKey = $null
$Stored = $null
try {
    if (-not [string]::IsNullOrWhiteSpace($LConnectRoot)) {
        $LConnectRoot = [IO.Path]::GetFullPath($LConnectRoot)
        $ConnectionHelper = Join-Path $LConnectRoot 'scripts\ConnectionSettings.ps1'
        $CredentialHelper = Join-Path $LConnectRoot 'scripts\SecureCredential.ps1'
        if (-not (Test-Path -LiteralPath $ConnectionHelper -PathType Leaf) -or -not (Test-Path -LiteralPath $CredentialHelper -PathType Leaf)) {
            throw 'LCONNECT_IMPORT_INVALID: The selected folder does not contain the expected LConnect custom helpers.'
        }
        . $ConnectionHelper
        . $CredentialHelper
        $LConnectSettings = Get-LConnectConnectionSettings -Root $LConnectRoot
        if (-not $LConnectSettings) { throw 'LCONNECT_SETTINGS_MISSING: Configure LConnect before importing its tunnel connection.' }
        $Stored = Read-LConnectStoredCredential -Root $LConnectRoot
        $TunnelId = [string]$LConnectSettings.tunnel_id
        $OrganizationId = [string]$LConnectSettings.organization_id
        $RuntimeApiKey = [string]$Stored.RuntimeApiKey
        Write-Host 'Source: LConnect custom local settings + Windows DPAPI credential.'
    }
    else {
        if ([string]::IsNullOrWhiteSpace($TunnelId)) { $TunnelId = Read-Host 'OpenAI Tunnel ID' }
        if ([string]::IsNullOrWhiteSpace($OrganizationId)) { $OrganizationId = Read-Host 'OpenAI Organization ID' }
        $Secure = Read-Host 'OpenAI Runtime API key (input is hidden)' -AsSecureString
        $Bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
        try { $RuntimeApiKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($Bstr) }
        finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($Bstr) }
    }
    if ([string]::IsNullOrWhiteSpace($RuntimeApiKey)) { throw 'CREDENTIAL_NOT_CONFIGURED: Runtime API key is empty.' }
    $HealthPort = Get-NoriAvailableLoopbackPort
    Save-NoriChatGPTTunnelSettings -Paths $Paths -TunnelId $TunnelId -OrganizationId $OrganizationId -HealthPort $HealthPort | Out-Null
    $CredentialResult = Write-NoriChatGPTTunnelCredential -Paths $Paths -RuntimeApiKey $RuntimeApiKey
    Write-Host '[Nori] ChatGPT-MCP Tunnel connection imported and saved locally.'
    Write-Host "[Nori] Settings: $($Paths.SettingsFile)"
    Write-Host "[Nori] Credential: DPAPI CurrentUser; ACL restricted=$($CredentialResult.acl_hardened)"
    Write-Host "[Nori] Health listener: 127.0.0.1:$HealthPort"
    Write-Host '[Nori] LConnect files and active tunnel were not modified.'
    Write-Host '[Nori] Open Nori Settings to connect now; configured tunnels auto-connect on the next Core startup.'
}
finally {
    Remove-Variable RuntimeApiKey, Stored, LConnectSettings, Secure, Bstr -ErrorAction SilentlyContinue
    Remove-Variable TunnelId, OrganizationId -ErrorAction SilentlyContinue
}