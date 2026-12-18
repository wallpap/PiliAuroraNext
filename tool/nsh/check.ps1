#Requires -Version 7.0
[CmdletBinding()]
param(
    [ValidateSet('all', 'ui', 'contract')]
    [string]$Scope = 'all'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
. (Join-Path $PSScriptRoot 'toolchain.ps1')

function Invoke-Check {
    param([string]$Command, [string[]]$Arguments)

    Write-Information ">> $Command $Arguments" -InformationAction Continue
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Command $Arguments failed (exit $LASTEXITCODE)."
    }
}

Push-Location -LiteralPath $repo
try {
    if ($Scope -ne 'contract') {
        $cli = Get-NshCli
        Invoke-Check $cli @('check', 'nsh/ui')
        Invoke-Check $cli @('test', 'nsh/ui')
    }
    if ($Scope -ne 'ui') {
        # Let rustup select the toolchain pinned in nsh/native.
        Set-Location -LiteralPath (Join-Path $repo 'nsh/native')
        Invoke-Check cargo @('fmt', '--check', '-p', 'preview-contract')
        Invoke-Check cargo @('clippy', '--locked', '-p', 'preview-contract', '--all-targets', '--', '-D', 'warnings')
        Invoke-Check cargo @('test', '--locked', '-p', 'preview-contract')
    }
} finally {
    Pop-Location
}
