# Shared by check.ps1 and build.ps1. Keep the CLI and Android AAR on one release.
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$tools = Join-Path $repo 'build/nsh/tools'
$version = 'v0.8.1'
$nshTools = Join-Path $tools $version
$nshRelease = "https://github.com/longbridge/nsh/releases/download/$version"

function Get-VerifiedArchive {
    param([string]$Path, [string]$Url, [string]$Sha256)

    New-Item -ItemType Directory -Force (Split-Path $Path) | Out-Null
    if (!(Test-Path -LiteralPath $Path -PathType Leaf)) {
        $temporary = "$Path.$([guid]::NewGuid()).partial"
        try {
            curl.exe --fail --silent --show-error --location --retry 2 --output $temporary $Url
            if ((Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash -ne $Sha256) {
                throw "SHA-256 mismatch for $Url"
            }
            Move-Item -LiteralPath $temporary -Destination $Path -Force
        } finally {
            if (Test-Path -LiteralPath $temporary) {
                Remove-Item -LiteralPath $temporary
            }
        }
    }
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Sha256) {
        throw "SHA-256 mismatch for $Path"
    }
    $Path
}

function Get-NshCli {
    $cli = Join-Path $nshTools 'nsh/bin/nsh.exe'
    if (!(Test-Path -LiteralPath $cli)) {
        $archive = Get-VerifiedArchive (Join-Path $nshTools 'nsh-windows-x86_64.zip') `
            "$nshRelease/nsh-windows-x86_64.zip" `
            '8f9f818b5fa36c576adc910689842fe241c919b59fe4fff51d45caacda79d274'
        Expand-Archive -LiteralPath $archive -DestinationPath $nshTools -Force
    }
    if ((Get-FileHash -LiteralPath $cli -Algorithm SHA256).Hash -ne
        '16fd5acd1fa68cf2ff355af55ed5c01d8c33a5efb985b1d34f47e8dc9392596c') {
        throw "Unexpected NSH CLI checksum: $cli"
    }
    $actualVersion = & $cli --version
    if ($actualVersion -ne 'nsh 0.8.1 (98b97b1)') {
        throw "Unexpected NSH CLI version: $actualVersion"
    }
    return $cli
}
