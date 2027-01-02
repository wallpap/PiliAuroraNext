# Shared by check.ps1 and build.ps1. Keep the CLI and Android AAR on one release.
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$tools = Join-Path $repo 'build/nsh/tools'
$version = 'v0.12.0'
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
            'd2301b25c0356f74ff3fdbcf738a527f0eaec168ede43b5263639e7460073430'
        Expand-Archive -LiteralPath $archive -DestinationPath $nshTools -Force
    }
    if ((Get-FileHash -LiteralPath $cli -Algorithm SHA256).Hash -ne
        '168b7b7b90958e200042fcaa034db5e4ec73e8e81057e4d2fa455e92068560c0') {
        throw "Unexpected NSH CLI checksum: $cli"
    }
    $actualVersion = & $cli --version
    if ($actualVersion -ne 'nsh 0.12.0 (7b4d3a7)') {
        throw "Unexpected NSH CLI version: $actualVersion"
    }
    return $cli
}
