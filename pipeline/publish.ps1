[CmdletBinding(DefaultParameterSetName='Save')]
param(
    [Parameter(Mandatory, ParameterSetName='Save')][switch]$SaveConnection,
    [Parameter(Mandatory, ParameterSetName='Publish')][switch]$Publish,
    [Parameter(Mandatory, ParameterSetName='Publish')][string]$Collector,
    [Parameter(Mandatory, ParameterSetName='Forget')][switch]$Forget
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Requires Windows user encryption.' }
$directory = Join-Path $env:LOCALAPPDATA 'StartupOrbit'
$file = Join-Path $directory 'connection.xml'
if ($Forget) {
    Remove-Item -LiteralPath $file
    return
}
if ($SaveConnection) {
    if (!$env:ORBIT_DATABASE_URL) { throw 'Set the verified session pooler URI in this terminal first.' }
    if (!$env:NODE_EXTRA_CA_CERTS) { throw 'Set NODE_EXTRA_CA_CERTS first.' }
    $ca = (Resolve-Path -LiteralPath $env:NODE_EXTRA_CA_CERTS).Path
    $secret = ConvertTo-SecureString -String $env:ORBIT_DATABASE_URL -AsPlainText -Force
    $credential = [PSCredential]::new($ca, $secret)
    New-Item -ItemType Directory -Force -Path $directory | Out-Null
    $credential | Export-Clixml -LiteralPath $file
    $check = Import-Clixml -LiteralPath $file
    if ($check.GetNetworkCredential().Password -cne $env:ORBIT_DATABASE_URL) { throw 'Credential check failed.' }
    Remove-Item Env:ORBIT_DATABASE_URL
    Write-Output 'Saved for this Windows user. Removed database URL from this session.'
    return
}
if (!$Publish) { throw 'Use -SaveConnection, -Publish or -Forget.' }
$folder = (Resolve-Path -LiteralPath $Collector).Path
$credential = Import-Clixml -LiteralPath $file
$previousCA = $env:NODE_EXTRA_CA_CERTS
$previousURL = $env:ORBIT_DATABASE_URL
try {
    $env:NODE_EXTRA_CA_CERTS = (Resolve-Path -LiteralPath $credential.UserName).Path
    $env:ORBIT_DATABASE_URL = $credential.GetNetworkCredential().Password
    $importer = Join-Path $PSScriptRoot '..\importer\import.mjs'
    & node.exe $importer (Join-Path $folder 'jobs.json') --changes (Join-Path $folder 'changes.json') --publish
    if ($LASTEXITCODE -ne 0) { throw 'Import failed. Check the database import history before retrying.' }
} finally {
    $env:ORBIT_DATABASE_URL = $previousURL
    $env:NODE_EXTRA_CA_CERTS = $previousCA
}
