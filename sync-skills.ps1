[CmdletBinding()]
param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Rest
)
$HubCli = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "skills-hub.ps1"
& $HubCli sync @Rest
exit $LASTEXITCODE
