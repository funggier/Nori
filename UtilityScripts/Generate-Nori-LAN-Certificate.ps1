param([Parameter(Mandatory=$true)][string]$HostName,[string]$DnsName='')
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$directory=Join-Path $root 'Data\TLS'
if(Test-Path -LiteralPath $directory){throw 'Data/TLS already exists. Nothing was overwritten. Back up existing certificates separately if you intend to replace them.'}
$node=@((Join-Path $root 'Runtime\node.exe'),(Join-Path $root 'Runtime\node\node.exe'))|Where-Object {Test-Path -LiteralPath $_ -PathType Leaf}|Select-Object -First 1
if(!$node){$node=(Get-Command node.exe -ErrorAction Stop).Source}
New-Item -ItemType Directory -Path (Split-Path $directory) -Force | Out-Null
New-Item -ItemType Directory -Path $directory | Out-Null
try{
  # Protect the directory and all child files before any private key is written.
  $acl=Get-Acl -LiteralPath $directory
  $acl.SetAccessRuleProtection($true,$false)
  $identity=[System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  $rule=New-Object System.Security.AccessControl.FileSystemAccessRule($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
  $acl.AddAccessRule($rule)
  Set-Acl -LiteralPath $directory -AclObject $acl
  $arguments=@($HostName)
  if($DnsName){$arguments+=,$DnsName}
  $arguments+=,'--prepared'
  & $node (Join-Path $root 'scripts\generate-lan-certificate.mjs') @arguments
  if($LASTEXITCODE -ne 0){throw 'TLS generation failed.'}
  Write-Host 'No trust store was changed. Only import the public ca.pem on authorized clients; never distribute the server key.'
}catch{
  if(Test-Path -LiteralPath $directory){Remove-Item -LiteralPath $directory -Recurse -Force}
  throw
}
