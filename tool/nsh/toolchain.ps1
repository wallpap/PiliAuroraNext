# Shared by check.ps1 and build.ps1. Keep the CLI and Android AAR on one release.
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$tools = Join-Path $repo 'build/nsh/tools'
$version = 'v0.11.0'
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
            '3872f4cb9644823488c3324f5f98fb683cda577813d0f3163d3d110a228822f6'
        Expand-Archive -LiteralPath $archive -DestinationPath $nshTools -Force
    }
    if ((Get-FileHash -LiteralPath $cli -Algorithm SHA256).Hash -ne
        '80a705760eea8aec34251ca726e220e38644d10d1994a5b9705598deeb3fede9') {
        throw "Unexpected NSH CLI checksum: $cli"
    }
    $actualVersion = & $cli --version
    if ($actualVersion -ne 'nsh 0.11.0 (02c8f4f)') {
        throw "Unexpected NSH CLI version: $actualVersion"
    }
    return $cli
}
