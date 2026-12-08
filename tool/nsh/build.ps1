#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('windows', 'android')]
    [string]$Platform,
    [string]$Gradle,
    [string]$LlvmBin,
    [string]$AndroidSdk = $env:ANDROID_HOME,
    [string]$PlaybackFixture,
    [string]$LibmpvDirectory,
    [switch]$WriteDependencyLocks
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$ProgressPreference = 'SilentlyContinue'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$tools = Join-Path $repo 'build/nsh/tools'
$output = Join-Path $repo "build/nsh/preview/$Platform"
$version = 'v0.8.1'
$nshTools = Join-Path $tools $version
$nshRelease = "https://github.com/longbridge/nsh/releases/download/$version"

if ($Platform -eq 'windows' -and ($PlaybackFixture -or $WriteDependencyLocks)) {
    throw '-PlaybackFixture and -WriteDependencyLocks require -Platform android.'
}
if ($Platform -ne 'windows' -and $LibmpvDirectory) {
    throw '-LibmpvDirectory requires -Platform windows.'
}
if ($LibmpvDirectory) {
    $LibmpvDirectory = (Resolve-Path -LiteralPath $LibmpvDirectory).Path
}
if ($PlaybackFixture) {
    $PlaybackFixture = (Resolve-Path -LiteralPath $PlaybackFixture).Path
    $alternate = Join-Path $PlaybackFixture 'alternate'
    $fixtureDirectories = @($PlaybackFixture)
    $fixtureName = Split-Path $PlaybackFixture -Leaf
    if (Test-Path -LiteralPath $alternate -PathType Container) {
        $fixtureDirectories += $alternate
        $fixtureName += '-source-switch'
    }
    foreach ($directory in $fixtureDirectories) {
        foreach ($name in @('video.mp4', 'audio.m4a', 'fixture.json')) {
            if (!(Test-Path -LiteralPath (Join-Path $directory $name) -PathType Leaf)) {
                throw "Missing $name under $directory."
            }
        }
    }
    $output = Join-Path $repo "build/nsh/preview/android-playback/$fixtureName"
}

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

function Get-Gradle {
    if ($Gradle) {
        return (Resolve-Path -LiteralPath $Gradle).Path
    }
    $version = '9.6.0'
    $folder = Join-Path $tools "gradle-$version"
    $launcher = Join-Path $folder "gradle-$version/bin/gradle.bat"
    $gradleHome = if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { Join-Path $env:USERPROFILE '.gradle' }
    $cached = Get-ChildItem -LiteralPath (Join-Path $gradleHome "wrapper/dists/gradle-$version-bin") `
        -Filter gradle.bat -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cached) { return $cached.FullName }
    if (!(Test-Path -LiteralPath $launcher)) {
        $archive = Get-VerifiedArchive (Join-Path $folder "gradle-$version-bin.zip") `
            "https://services.gradle.org/distributions/gradle-$version-bin.zip" `
            'bbaeb2fef8710818cf0e261201dab964c572f92b942812df0c3620d62a529a01'
        Expand-Archive -LiteralPath $archive -DestinationPath $folder -Force
    }
    $launcher
}

function Get-LibClang {
    if ($LlvmBin) {
        return (Resolve-Path -LiteralPath $LlvmBin).Path
    }
    $version = '21.1.8'
    $folder = Join-Path $tools "llvm-$version"
    $bin = Join-Path $folder 'bin'
    if (!(Test-Path -LiteralPath (Join-Path $bin 'libclang.dll'))) {
        $archive = Get-VerifiedArchive (Join-Path $folder "LLVM-$version-win64.exe") `
            "https://github.com/llvm/llvm-project/releases/download/llvmorg-$version/LLVM-$version-win64.exe" `
            '7a5386c26497db1691f320121e5b113364dd0274b98e55f15f4dbc00c0450113'
        $extract = (Get-Command 7z.exe -ErrorAction SilentlyContinue).Source
        if (!$extract) { $extract = Join-Path $env:ProgramFiles '7-Zip/7z.exe' }
        if (!(Test-Path -LiteralPath $extract)) {
            throw 'Install 7-Zip or specify -LlvmBin for LLVM 21.1.8.'
        }
        & $extract x -y "-o$folder" $archive 'bin/libclang.dll' 'bin/clang.exe' 'bin/clang-cl.exe' 'lib/clang/21/include/*' |
            Out-Host
    }
    $bin
}

function Invoke-Bundler {
    param([string]$Destination)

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
    & $cli build (Join-Path $repo 'nsh/ui') --release --out $Destination
}

function Get-NshAar {
    $aar = Join-Path $nshTools 'nsh-embed-android/nsh.aar'
    if (!(Test-Path -LiteralPath $aar)) {
        $archive = Get-VerifiedArchive (Join-Path $nshTools 'nsh-embed-android.zip') `
            "$nshRelease/nsh-embed-android.zip" `
            'f507c3695f00cbfbdecf0341a8e6212648d0097722378b37841d59dfcf40e93e'
        Expand-Archive -LiteralPath $archive -DestinationPath $nshTools -Force
    }
    if ((Get-FileHash -LiteralPath $aar -Algorithm SHA256).Hash -ne
        '7e31db820ef8fd251b37e21550cc8db976c2c28834dd4edb571ca099b302e582') {
        throw "SHA-256 mismatch for $aar"
    }
    $aar
}

# Keep build environment changes inside this process, including when the
# script is invoked from an existing PowerShell session.
$environment = @(
    'PATH', 'LIBCLANG_PATH', 'ANDROID_HOME', 'CARGO_TARGET_DIR',
    'PILIAURORA_NSH_BUNDLE', 'PILIAURORA_NSH_CAPABILITIES', 'PILIAURORA_NSH_APP_CONFIG',
    'CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER', 'CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS',
    'CC_aarch64_linux_android', 'AR_aarch64_linux_android', 'CFLAGS_aarch64_linux_android'
)
$previous = @{}
foreach ($name in $environment) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name)
}

Push-Location (Join-Path $repo 'nsh/native')
try {
    $bundle = Join-Path $output 'bundle'
    Invoke-Bundler $bundle

    if ($Platform -eq 'windows') {
        $env:CARGO_TARGET_DIR = Join-Path $repo 'build/nsh/preview/cargo'
        $env:LIBCLANG_PATH = Get-LibClang
        $env:PATH = "$env:LIBCLANG_PATH;$env:PATH"
        $env:PILIAURORA_NSH_BUNDLE = Join-Path $bundle 'bundle.nshc'
        $env:PILIAURORA_NSH_CAPABILITIES = Join-Path $bundle 'capabilities.json'
        $env:PILIAURORA_NSH_APP_CONFIG = Join-Path $bundle 'app.json'
        cargo build --locked --release -p piliaurora-nsh-preview
        $artifact = Join-Path $output 'piliaurora-nsh-preview.exe'
        Copy-Item -LiteralPath (Join-Path $env:CARGO_TARGET_DIR 'release/piliaurora-nsh-preview.exe') -Destination $artifact
        $package = Join-Path $repo 'third_party/media_kit_libs_windows_video/windows'
        $metadataPath = Join-Path $package 'libmpv.json'
        $metadata = Get-Content -Raw -LiteralPath $metadataPath | ConvertFrom-Json
        if ($LibmpvDirectory) {
            $libmpv = Join-Path $LibmpvDirectory 'libmpv-2.dll'
        } else {
            $cache = Join-Path $repo 'build/upstream-mpv'
            $archive = Get-VerifiedArchive (Join-Path $cache "$($metadata.sha256).7z") `
                $metadata.url $metadata.sha256
            $extract = (New-Item -ItemType Directory -Force (Join-Path $tools "libmpv-$($metadata.sha256)")).FullName
            $libmpv = Join-Path $extract 'libmpv-2.dll'
            if (!(Test-Path -LiteralPath $libmpv -PathType Leaf) -or
                (Get-FileHash -LiteralPath $libmpv -Algorithm SHA256).Hash -ne
                '4b3fc2dbeb350820a00a1651c67f9c15958f5378e235853bc09bf4f17df7c651') {
                tar.exe -xf $archive -C $extract libmpv-2.dll
            }
        }
        if ((Get-FileHash -LiteralPath $libmpv -Algorithm SHA256).Hash -ne
            '4b3fc2dbeb350820a00a1651c67f9c15958f5378e235853bc09bf4f17df7c651') {
            throw 'The pinned libmpv DLL failed SHA-256 verification.'
        }
        Copy-Item -LiteralPath $libmpv -Destination $output
        $licenseOutput = (New-Item -ItemType Directory -Force (Join-Path $output 'mpv-licenses')).FullName
        foreach ($file in @('libmpv.json', 'THIRD_PARTY_NOTICES.txt', 'NOTICE_SOURCES.json')) {
            Copy-Item -LiteralPath (Join-Path $package $file) -Destination $licenseOutput
        }
    } else {
        $env:CARGO_TARGET_DIR = Join-Path $output 'cargo'
        if (!$AndroidSdk) { throw 'Set ANDROID_HOME or supply -AndroidSdk.' }
        $env:ANDROID_HOME = (Resolve-Path -LiteralPath $AndroidSdk).Path
        $ndk = 'ndk/28.2.13676358/toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe'
        $env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER = (Resolve-Path (Join-Path $env:ANDROID_HOME $ndk)).Path
        $env:CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS = '-C link-arg=--target=aarch64-linux-android33 -C link-arg=-Wl,-z,max-page-size=16384'
        $env:CC_aarch64_linux_android = $env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER
        $env:AR_aarch64_linux_android = Join-Path (Split-Path $env:CC_aarch64_linux_android) 'llvm-ar.exe'
        $env:CFLAGS_aarch64_linux_android = '--target=aarch64-linux-android33'
        rustup target add aarch64-linux-android --toolchain 1.98.0
        cargo build --locked --release --target aarch64-linux-android -p preview-android

        $assets = (New-Item -ItemType Directory -Force (Join-Path $output 'assets/nsh')).FullName
        foreach ($file in @('app.json', 'capabilities.json', 'bundle.nshc')) {
            Copy-Item -LiteralPath (Join-Path $bundle $file) -Destination $assets
        }
        $jni = (New-Item -ItemType Directory -Force (Join-Path $output 'jni/arm64-v8a')).FullName
        Copy-Item -LiteralPath (Join-Path $env:CARGO_TARGET_DIR 'aarch64-linux-android/release/libpreview_android.so') -Destination $jni
        $gradleExe = Get-Gradle
        $aar = Get-NshAar
        $project = Join-Path $repo 'nsh/android'
        $gradleArguments = @(
            '-p', $project, ':app:assembleRelease',
            "-PpreviewAssets=$(Split-Path $assets)", "-PpreviewJni=$(Split-Path $jni)", "-PnshAar=$aar"
        )
        if ($PlaybackFixture) { $gradleArguments += "-PplaybackFixture=$PlaybackFixture" }
        if ($WriteDependencyLocks) { $gradleArguments += '--write-locks' }
        & $gradleExe @gradleArguments
        $artifact = Join-Path $output 'piliaurora-nsh-preview.apk'
        Copy-Item -LiteralPath (Join-Path $project 'app/build/outputs/apk/release/app-release.apk') -Destination $artifact
    }
    Get-FileHash -LiteralPath $artifact -Algorithm SHA256
} finally {
    Pop-Location
    foreach ($name in $environment) {
        [Environment]::SetEnvironmentVariable($name, $previous[$name])
    }
}
