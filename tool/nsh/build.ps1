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
    [switch]$WriteDependencyLocks,
    [switch]$TestHost,
    [switch]$Smoke,
    [string]$Serial,
    [ValidateSet('arm64-v8a', 'x86_64')]
    [string]$AndroidAbi = 'arm64-v8a'
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$ProgressPreference = 'SilentlyContinue'
. (Join-Path $PSScriptRoot 'toolchain.ps1')
$output = Join-Path $repo "build/nsh/preview/$Platform"

if ($Smoke -and $PlaybackFixture) {
    throw 'Use playback_android.ps1 for a fixture build, not -Smoke.'
}
if ($Serial -and (!$Smoke -or $Platform -ne 'android')) {
    throw '-Serial requires -Platform android -Smoke.'
}
if ($Smoke -and $Platform -eq 'android' -and [string]::IsNullOrWhiteSpace($Serial)) {
    throw 'Specify -Serial for Android smoke testing.'
}

if ($Platform -eq 'windows' -and ($PlaybackFixture -or $WriteDependencyLocks -or $PSBoundParameters.ContainsKey('AndroidAbi'))) {
    throw '-PlaybackFixture, -AndroidAbi and -WriteDependencyLocks require -Platform android.'
}
if ($Platform -ne 'windows' -and $LibmpvDirectory) {
    throw '-LibmpvDirectory requires -Platform windows.'
}
if ($TestHost -and $Platform -ne 'windows') {
    throw '-TestHost requires -Platform windows.'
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

$AndroidAbi = $AndroidAbi.ToLowerInvariant()
if ($AndroidAbi -eq 'x86_64') { $output = Join-Path $output $AndroidAbi }
$rustTarget = if ($AndroidAbi -eq 'x86_64') { 'x86_64-linux-android' } else { 'aarch64-linux-android' }
$ccTarget = $rustTarget.Replace('-', '_')
$cargoTarget = $ccTarget.ToUpperInvariant()

function Get-Gradle {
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

function Get-NshAar {
    $aar = Join-Path $nshTools 'nsh-embed-android/nsh.aar'
    if (!(Test-Path -LiteralPath $aar)) {
        $archive = Get-VerifiedArchive (Join-Path $nshTools 'nsh-embed-android.zip') `
            "$nshRelease/nsh-embed-android.zip" `
            'ee26cd193524c8117a3e01326942d1c3b61872ddf0dd88f1b31b57998711cf1c'
        Expand-Archive -LiteralPath $archive -DestinationPath $nshTools -Force
    }
    if ((Get-FileHash -LiteralPath $aar -Algorithm SHA256).Hash -ne
        'f9d79d331e4008af5cd6420c71048f9b5a4160ef0ceeabe5c6a1fe8219ec9f3c') {
        throw "SHA-256 mismatch for $aar"
    }
    $aar
}

# Keep build environment changes inside this process, including when the
# script is invoked from an existing PowerShell session.
$environment = @(
    'PATH', 'LIBCLANG_PATH', 'ANDROID_HOME', 'CARGO_TARGET_DIR',
    'PILIAURORA_NSH_BUNDLE', 'PILIAURORA_NSH_CAPABILITIES', 'PILIAURORA_NSH_APP_CONFIG',
    "CARGO_TARGET_${cargoTarget}_LINKER", "CARGO_TARGET_${cargoTarget}_RUSTFLAGS",
    "CC_$ccTarget", "AR_$ccTarget", "CFLAGS_$ccTarget"
)
$previous = @{}
foreach ($name in $environment) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name)
}

Push-Location (Join-Path $repo 'nsh/native')
try {
    $bundle = Join-Path $output 'bundle'
    $cli = Get-NshCli
    & $cli build (Join-Path $repo 'nsh/ui') --release --out $bundle
    if ($LASTEXITCODE -ne 0) { throw 'NSH bundle build failed.' }

    if ($Platform -eq 'windows') {
        $env:CARGO_TARGET_DIR = Join-Path $repo 'build/nsh/preview/cargo'
        $env:LIBCLANG_PATH = if ($LlvmBin) { (Resolve-Path -LiteralPath $LlvmBin).Path } else { Get-LibClang }
        $env:PATH = "$env:LIBCLANG_PATH;$env:PATH"
        $env:PILIAURORA_NSH_BUNDLE = Join-Path $bundle 'bundle.nshc'
        $env:PILIAURORA_NSH_CAPABILITIES = Join-Path $bundle 'capabilities.json'
        $env:PILIAURORA_NSH_APP_CONFIG = Join-Path $bundle 'app.json'
        if ($TestHost) {
            # Host tests compile the embedded bundle with the same inputs as the preview.
            cargo test --locked --release -p piliaurora-nsh-preview
            if ($LASTEXITCODE -ne 0) { throw 'Windows host tests failed.' }
        }
        cargo build --locked --release -p piliaurora-nsh-preview
        if ($LASTEXITCODE -ne 0) { throw 'Cargo build failed.' }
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
        # Fixtures only change packaged assets. Cargo already separates native outputs by triple.
        $env:CARGO_TARGET_DIR = Join-Path $repo 'build/nsh/preview/android/cargo'
        if (!$AndroidSdk) { throw 'Set ANDROID_HOME or supply -AndroidSdk.' }
        $env:ANDROID_HOME = (Resolve-Path -LiteralPath $AndroidSdk).Path
        $ndk = 'ndk/28.2.13676358/toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe'
        $clang = (Resolve-Path (Join-Path $env:ANDROID_HOME $ndk)).Path
        $targetFlag = "--target=${rustTarget}33"
        [Environment]::SetEnvironmentVariable("CARGO_TARGET_${cargoTarget}_LINKER", $clang)
        [Environment]::SetEnvironmentVariable("CARGO_TARGET_${cargoTarget}_RUSTFLAGS", "-C link-arg=$targetFlag -C link-arg=-Wl,-z,max-page-size=16384")
        [Environment]::SetEnvironmentVariable("CC_$ccTarget", $clang)
        [Environment]::SetEnvironmentVariable("AR_$ccTarget", (Join-Path (Split-Path $clang) 'llvm-ar.exe'))
        [Environment]::SetEnvironmentVariable("CFLAGS_$ccTarget", $targetFlag)
        rustup target add $rustTarget --toolchain 1.98.0
        if ($LASTEXITCODE -ne 0) { throw "Cannot install Rust target $rustTarget." }
        cargo build --locked --release --target $rustTarget -p preview-android
        if ($LASTEXITCODE -ne 0) { throw 'Cargo build failed.' }

        $assets = (New-Item -ItemType Directory -Force (Join-Path $output 'assets/nsh')).FullName
        foreach ($file in @('app.json', 'capabilities.json', 'bundle.nshc')) {
            Copy-Item -LiteralPath (Join-Path $bundle $file) -Destination $assets
        }
        $jni = (New-Item -ItemType Directory -Force (Join-Path $output "jni/$AndroidAbi")).FullName
        Copy-Item -LiteralPath (Join-Path $env:CARGO_TARGET_DIR "$rustTarget/release/libpreview_android.so") -Destination $jni
        $gradleExe = if ($Gradle) { (Resolve-Path -LiteralPath $Gradle).Path } else { Get-Gradle }
        $aar = Get-NshAar
        $project = Join-Path $repo 'nsh/android'
        $gradleArguments = @(
            '-p', $project, ':app:assembleRelease',
            "-PpreviewAbi=$AndroidAbi", "-PpreviewAssets=$(Split-Path $assets)", "-PpreviewJni=$(Split-Path $jni)", "-PnshAar=$aar"
        )
        if ($PlaybackFixture) { $gradleArguments += "-PplaybackFixture=$PlaybackFixture" }
        if ($WriteDependencyLocks) { $gradleArguments += '--write-locks' }
        & $gradleExe @gradleArguments
        if ($LASTEXITCODE -ne 0) { throw 'Gradle build failed.' }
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

if ($Smoke) {
    & (Join-Path $PSScriptRoot 'smoke.ps1') -Platform $Platform -Serial $Serial -AndroidSdk $AndroidSdk -AndroidAbi $AndroidAbi
}
