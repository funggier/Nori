[CmdletBinding()]
param([string]$PortableRoot = (Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PortableRoot 'scripts\ChatGPT-MCP-Tunnel.psm1') -Force
$TestRoot = Join-Path ([IO.Path]::GetTempPath()) ('Nori-ChatGPT-MCP-Tunnel-Test-' + [guid]::NewGuid().ToString('N'))
$TestData = Join-Path $TestRoot 'Data'
$Paths = Get-NoriChatGPTTunnelPaths -Root $PortableRoot -DataRoot $TestData
$TestApiKey = 'nori-test-api-key-never-use'
try {
    Initialize-NoriChatGPTTunnelDirectories -Paths $Paths | Out-Null
    if (-not (Test-Path -LiteralPath $Paths.Base -PathType Container)) { throw 'FAIL: tunnel data directory was not created.' }
    if (-not (Test-Path -LiteralPath $Paths.LocalSecrets -PathType Container)) { throw 'FAIL: local secrets directory was not created.' }

    $Port = Get-NoriAvailableLoopbackPort
    Save-NoriChatGPTTunnelSettings -Paths $Paths -TunnelId 'tunnel_test_12345678' -OrganizationId 'org_test_123456' -HealthPort $Port | Out-Null
    $Settings = Get-NoriChatGPTTunnelSettings -Paths $Paths
    if ($Settings.tunnel_id -ne 'tunnel_test_12345678' -or [int]$Settings.health_port -ne $Port) { throw 'FAIL: settings round-trip mismatch.' }

    $Credential = Write-NoriChatGPTTunnelCredential -Paths $Paths -RuntimeApiKey $TestApiKey
    if (-not $Credential.acl_hardened) { throw 'FAIL: DPAPI credential ACL is not hardened.' }
    $EnvelopeText = Get-Content -LiteralPath $Paths.CredentialFile -Raw
    if ($EnvelopeText.Contains($TestApiKey)) { throw 'FAIL: API key was written in plaintext.' }
    $Decrypted = Read-NoriChatGPTTunnelCredential -Paths $Paths
    if ($Decrypted.RuntimeApiKey -ne $TestApiKey) { throw 'FAIL: DPAPI credential round-trip mismatch.' }

    # ZIP/extract may replace NTFS ACL inheritance. Verify same-user recovery.
    $Archive = Join-Path $TestRoot 'tunnel-data.zip'
    $ExtractRoot = Join-Path $TestRoot 'Extracted'
    Compress-Archive -LiteralPath $TestData -DestinationPath $Archive -CompressionLevel Optimal
    Expand-Archive -LiteralPath $Archive -DestinationPath $ExtractRoot -Force
    $ExtractedPaths = Get-NoriChatGPTTunnelPaths -Root $PortableRoot -DataRoot (Join-Path $ExtractRoot 'Data')
    if (Test-NoriChatGPTTunnelCredentialAcl -Path $ExtractedPaths.CredentialFile) {
        throw 'FAIL: ZIP extraction unexpectedly preserved restricted ACL; ACL recovery test did not exercise repair.'
    }
    $ExtractedCredential = Read-NoriChatGPTTunnelCredential -Paths $ExtractedPaths
    if ($ExtractedCredential.RuntimeApiKey -ne $TestApiKey) { throw 'FAIL: DPAPI credential could not be read after ZIP/extract under the same Windows user.' }
    if (-not (Test-NoriChatGPTTunnelCredentialAcl -Path $ExtractedPaths.CredentialFile)) { throw 'FAIL: credential ACL was not re-hardened after ZIP/extract.' }
    Write-Host 'PASS: ZIP/extract under the same Windows user restores DPAPI credential access and re-hardens ACL.'

    $Endpoint = 'http://127.0.0.1:8899/mcp/chatgpt'
    Write-NoriChatGPTTunnelProfile -Paths $Paths -Settings $Settings -McpEndpoint $Endpoint | Out-Null
    $Profile = Get-Content -LiteralPath $Paths.ProfileFile -Raw
    if ($Profile -notmatch '(?m)^\s*server_urls:') { throw 'FAIL: profile does not use Streamable HTTP server_urls.' }
    if ($Profile -notmatch '(?m)^\s*oauth_discovery:\s*disabled\s*$') { throw 'FAIL: static-credential Nori MCP profile must disable OAuth discovery.' }
    if ($Profile -notmatch '(?m)^\s*poll_channels:\s*\[main\]\s*$') { throw 'FAIL: Nori tunnel must poll only main and bypass unused Harpoon catalog gating.' }
    if ($Profile -notmatch [regex]::Escape($Endpoint)) { throw 'FAIL: profile MCP target mismatch.' }
    if ($Profile -match '(?m)^\s*commands:') { throw 'FAIL: profile unexpectedly uses stdio commands.' }
    if ($Profile.Contains($TestApiKey)) { throw 'FAIL: profile contains an API key.' }

    $Client = Join-Path $PortableRoot 'Runtime\Tunnel\tunnel-client.exe'
    $ClientInfo = Get-NoriChatGPTTunnelClientVersion -ClientPath $Client
    if ($ClientInfo.version -ne '0.0.23') { throw 'FAIL: pinned tunnel-client version mismatch.' }
    if (-not (Test-Path -LiteralPath (Join-Path $PortableRoot 'third_party\tunnel-client\LICENSE') -PathType Leaf)) { throw 'FAIL: tunnel-client license is missing.' }
    if (-not (Test-Path -LiteralPath (Join-Path $PortableRoot 'third_party\tunnel-client\SHA256SUMS-v0.0.23.txt') -PathType Leaf)) { throw 'FAIL: upstream release checksum manifest is missing.' }
    if (-not (Test-Path -LiteralPath (Join-Path $PortableRoot 'third_party\tunnel-client\BINARY-SHA256.txt') -PathType Leaf)) { throw 'FAIL: pinned binary checksum manifest is missing.' }
    if (-not (Test-Path -LiteralPath (Join-Path $PortableRoot 'Runtime\Tunnel\VERSION') -PathType Leaf)) { throw 'FAIL: bundled tunnel-client version manifest is missing.' }
    $Spdx = Get-Content -LiteralPath (Join-Path $PortableRoot 'third_party\tunnel-client\windows-amd64.spdx.json') -Raw | ConvertFrom-Json -ErrorAction Stop
    if ([string]$Spdx.spdxVersion -ne 'SPDX-2.3') { throw 'FAIL: tunnel-client SPDX inventory is not SPDX-2.3.' }
    if (-not (Test-Path -LiteralPath (Join-Path $PortableRoot 'third_party\tunnel-client\windows-amd64-DEPENDENCY-LICENSES.txt') -PathType Leaf)) { throw 'FAIL: tunnel-client dependency licenses are missing.' }
    if (-not (Test-Path -LiteralPath (Join-Path $PortableRoot 'third_party\tunnel-client\windows-amd64.spdx.json') -PathType Leaf)) { throw 'FAIL: tunnel-client SPDX inventory is missing.' }

    Write-Host 'PASS: local settings validation and round-trip.'
    Write-Host 'PASS: DPAPI CurrentUser credential encryption/decryption and ACL.'
    Write-Host 'PASS: no plaintext API key in credential envelope or MCP profile.'
    Write-Host 'PASS: Streamable HTTP profile uses server_urls and no stdio commands.'
    Write-Host "PASS: official tunnel-client $($ClientInfo.version) binary hash and license materials."
}
finally {
    Remove-Variable TestApiKey, Decrypted, EnvelopeText -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $TestRoot) { Remove-Item -LiteralPath $TestRoot -Recurse -Force }
}
