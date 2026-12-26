[CmdletBinding()]
param([Parameter(Mandatory=$true)][ValidateSet('Save','Clear','Start','Stop','Status')][string]$Action)
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSScriptRoot 'ChatGPT-MCP-Tunnel.psm1') -Force
$Root=Split-Path -Parent $PSScriptRoot
$Paths=Get-NoriChatGPTTunnelPaths -Root $Root
function Get-Status {
  $configured=(Test-Path -LiteralPath $Paths.SettingsFile -PathType Leaf)
  $credential=(Test-Path -LiteralPath $Paths.CredentialFile -PathType Leaf)
  $owned=Get-NoriChatGPTTunnelProcess -Paths $Paths
  $settings=$null
  if($configured){$settings=Get-NoriChatGPTTunnelSettings -Paths $Paths}
  $client=$null
  if(Test-Path -LiteralPath $Paths.ClientFile -PathType Leaf){try{$client=Get-NoriChatGPTTunnelClientVersion -ClientPath $Paths.ClientFile}catch{}}
  $ready=$null
  $readinessReason=if($owned){'health_probe_unavailable'}else{'not_running'}
  if($owned -and $client -and (Test-Path -LiteralPath $Paths.HealthUrlFile -PathType Leaf) -and (Test-Path -LiteralPath $Paths.PidFile -PathType Leaf)){
    try {
      $probe=@(& $Paths.ClientFile health --json --url-file $Paths.HealthUrlFile --pid-file $Paths.PidFile --require-control-plane-poll 2>&1)
      $probeExit=$LASTEXITCODE
      if($probeExit -eq 0){$ready=$true;$readinessReason='control_plane_health_verified'}
      elseif($probeExit -eq 2){$ready=$false;$readinessReason='control_plane_not_ready'}
      else{$readinessReason='health_probe_failed_exit_'+$probeExit}
    } catch {$readinessReason='health_probe_failed'}
  }
  return [ordered]@{
    configured=($configured -and $credential)
    settings_present=$configured
    credential_present=$credential
    tunnel_id=if($settings){[string]$settings.tunnel_id}else{''}
    organization_id=if($settings){[string]$settings.organization_id}else{''}
    mcp_port=if($settings){[int]$settings.mcp_port}else{8899}
    running=[bool]($null -ne $owned)
    ready=$ready
    readiness_reason=$readinessReason
    readiness_checked_at=(Get-Date).ToUniversalTime().ToString('o')
    process_id=if($owned){[int]$owned.Process.ProcessId}else{$null}
    client_version=if($client){[string]$client.version}else{''}
    endpoint=if($owned){[string]$owned.State.endpoint}else{''}
    credential_provider=if($credential){'windows-dpapi-current-user'}else{''}
  }
}
$result=switch($Action){
  'Save' {
    $raw=[Console]::In.ReadToEnd()
    $body=$raw|ConvertFrom-Json -ErrorAction Stop
    if((Get-NoriChatGPTTunnelProcess -Paths $Paths)){throw 'TUNNEL_RUNNING: Stop the ChatGPT-MCP tunnel before changing its connection settings.'}
    $tunnelId=[string]$body.tunnelId
    $organizationId=[string]$body.organizationId
    $apiKey=[string]$body.apiKey
    if($tunnelId -notmatch '^[A-Za-z0-9._-]{8,160}$'){throw 'TUNNEL_ID_INVALID: Enter a valid Tunnel ID.'}
    if($organizationId -notmatch '^[A-Za-z0-9._-]{3,160}$'){throw 'ORGANIZATION_ID_INVALID: Enter a valid Organization ID.'}
    $hasCredential=Test-Path -LiteralPath $Paths.CredentialFile -PathType Leaf
    if([string]::IsNullOrWhiteSpace($apiKey) -and -not $hasCredential){throw 'API_KEY_REQUIRED: Enter the Runtime API key.'}
    $port=Get-NoriAvailableLoopbackPort
    $mcpPort=[int]$body.mcpPort
    if($mcpPort -lt 1024 -or $mcpPort -gt 65535){throw 'MCP_PORT_INVALID: MCP Port must be between 1024 and 65535.'}
    if(-not [string]::IsNullOrWhiteSpace($apiKey)){
      $saved=Write-NoriChatGPTTunnelCredential -Paths $Paths -RuntimeApiKey $apiKey
      if(-not $saved.acl_hardened){throw 'CREDENTIAL_ACL_FAILED: Credential ACL verification failed.'}
    }
    Save-NoriChatGPTTunnelSettings -Paths $Paths -TunnelId $tunnelId -OrganizationId $organizationId -HealthPort $port -McpPort $mcpPort | Out-Null
    Remove-Variable apiKey,raw,body -ErrorAction SilentlyContinue
    $result=Get-Status
    $result.saved=$true
    $result
  }
  'Clear' {
    if(Get-NoriChatGPTTunnelProcess -Paths $Paths){throw 'TUNNEL_RUNNING: Stop the ChatGPT-MCP tunnel before clearing its settings.'}
    foreach($file in @($Paths.SettingsFile,$Paths.CredentialFile,$Paths.ProfileFile,$Paths.StateFile,$Paths.PidFile,$Paths.HealthUrlFile)){
      if(Test-Path -LiteralPath $file -PathType Leaf){Remove-Item -LiteralPath $file -Force}
    }
    if(Test-Path -LiteralPath $Paths.LocalSecrets -PathType Container){Remove-Item -LiteralPath $Paths.LocalSecrets -Force -Recurse}
    $result=Get-Status
    $result.cleared=$true
    $result
  }
  'Start' {
    if(-not (Test-Path -LiteralPath $Paths.SettingsFile -PathType Leaf) -or -not (Test-Path -LiteralPath $Paths.CredentialFile -PathType Leaf)){throw 'TUNNEL_NOT_CONFIGURED: Save Tunnel ID, Organization ID and Runtime API key first.'}
    if(-not (Get-NoriChatGPTTunnelProcess -Paths $Paths)){
      & (Join-Path $PSScriptRoot 'Start-Nori-ChatGPT-MCP-Tunnel.ps1')
    }
    Get-Status
  }
  'Stop' {
    & (Join-Path $PSScriptRoot 'Stop-Nori-ChatGPT-MCP-Tunnel.ps1')
    Get-Status
  }
  'Status' { Get-Status }
}
$result | ConvertTo-Json -Depth 6 -Compress