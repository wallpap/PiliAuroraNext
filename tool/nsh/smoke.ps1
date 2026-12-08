#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('windows', 'android')]
    [string]$Platform,
    [string]$Serial,
    [string]$AndroidSdk = $env:ANDROID_HOME
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$output = Join-Path $repo "build/nsh/preview/$Platform"
$appId = 'com.wallpap.piliauroranext.nshpreview'
$clock = [Diagnostics.Stopwatch]::StartNew()
$lines = [Collections.Generic.List[string]]::new()
$report = [ordered]@{
    platform = $Platform
    artifactSha256 = $null
    tsxRustReady = $false
    nativeViewDrawn = $false
}

function Read-Markers {
    param([string]$Line)
    $lines.Add($Line)
    if ($Line -match 'tsx-rust-ready=1$') { $report.tsxRustReady = $true }
    if ($Line -match 'native-view-drawn$') { $report.nativeViewDrawn = $true }
}

function Test-Startup {
    $report.tsxRustReady -and $report.nativeViewDrawn
}

function Read-Until {
    param(
        [IO.StreamReader]$Reader,
        [ref]$Pending,
        [scriptblock]$Condition,
        [int]$TimeoutMs
    )
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (!(& $Condition) -and $timer.ElapsedMilliseconds -lt $TimeoutMs) {
        $Pending.Value ??= $Reader.ReadLineAsync()
        $remaining = [Math]::Max(0, $TimeoutMs - [int]$timer.ElapsedMilliseconds)
        if (!$Pending.Value.Wait($remaining) -or $null -eq $Pending.Value.Result) { break }
        Read-Markers $Pending.Value.Result
        $Pending.Value = $null
    }
    & $Condition
}

if ($Platform -eq 'windows') {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class NshPreviewWindow {
    private delegate bool Visit(IntPtr window, IntPtr state);

    [DllImport("user32.dll")] private static extern bool EnumWindows(Visit visit, IntPtr state);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint id);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder title, int length);
    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

    public static IntPtr Find(uint processId, string title) {
        var found = IntPtr.Zero;
        EnumWindows((window, _) => {
            GetWindowThreadProcessId(window, out uint owner);
            if (owner != processId || !IsWindowVisible(window)) return true;
            var text = new StringBuilder(256);
            GetWindowText(window, text, text.Capacity);
            if (text.ToString() != title) return true;
            found = window;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    public static bool Close(IntPtr window) =>
        PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero);

}
'@
    $artifact = (Resolve-Path (Join-Path $output 'piliaurora-nsh-preview.exe')).Path
    $report.artifactSha256 = (Get-FileHash -LiteralPath $artifact).Hash
    $start = [Diagnostics.ProcessStartInfo]::new($artifact)
    $start.ArgumentList.Add('--smoke')
    $start.WorkingDirectory = $output
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardError = $true
    $process = [Diagnostics.Process]::Start($start)
    try {
        $pending = $null
        $reader = $process.StandardError
        $null = Read-Until $reader ([ref]$pending) { Test-Startup } 30000
        $clock.Restart()
        while (($window = [NshPreviewWindow]::Find($process.Id, 'PiliAurora NSH Preview')) -eq [IntPtr]::Zero) {
            if ($process.HasExited -or $clock.ElapsedMilliseconds -ge 5000) {
                throw 'The named preview window did not become visible.'
            }
            Start-Sleep -Milliseconds 25
        }
        if (![NshPreviewWindow]::Close($window)) { throw 'Could not close the preview window.' }
        if (!$process.WaitForExit(5000)) {
            throw 'Preview did not close after WM_CLOSE.'
        }
        $report.exitCode = $process.ExitCode
        if ($pending -and $null -ne $pending.GetAwaiter().GetResult()) { Read-Markers $pending.Result }
        while ($null -ne ($line = $process.StandardError.ReadLine())) { Read-Markers $line }
        if ($process.ExitCode -ne 0) { throw "Preview exit code: $($process.ExitCode)" }
    } finally {
        if (!$process.HasExited) { $process.Kill() }
        $process.Dispose()
        $lines | Set-Content -LiteralPath (Join-Path $output 'smoke.log') -Encoding utf8
    }
} else {
    if (!$Serial -or !$AndroidSdk) { throw 'Specify -Serial and set ANDROID_HOME or -AndroidSdk.' }
    $artifact = (Resolve-Path (Join-Path $output 'piliaurora-nsh-preview.apk')).Path
    $report.artifactSha256 = (Get-FileHash -LiteralPath $artifact).Hash
    $adb = Join-Path $AndroidSdk 'platform-tools/adb.exe'
    $target = @('-s', $Serial)
    $report.deviceAbi = (& $adb @target shell getprop ro.product.cpu.abi).Trim()
    $report.deviceSdk = (& $adb @target shell getprop ro.build.version.sdk).Trim()
    & $adb @target install -r $artifact | Out-Host
    try {
        & $adb @target shell am start -S -W -n "$appId/.MainActivity" | Out-Host
        $previewPid = (& $adb @target shell pidof -s $appId).Trim()
        if ($previewPid -notmatch '^\d+$') { throw "No process for $appId." }
        $clock.Restart()
        while ($clock.ElapsedMilliseconds -lt 15000) {
            $nativeLog = & $adb @target logcat -d "--pid=$previewPid" -s 'PiliAuroraNsh:V'
            if ($nativeLog) {
                $lines.Clear()
                foreach ($line in $nativeLog) { Read-Markers $line }
            }
            if ($report.tsxRustReady -and $report.nativeViewDrawn) { break }
            Start-Sleep -Milliseconds 250
        }
    } finally {
        & $adb @target shell am force-stop $appId
        $lines | Set-Content -LiteralPath (Join-Path $output 'smoke.log') -Encoding utf8
    }
}

$report | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'smoke.json') -Encoding utf8
$report | ConvertTo-Json
if (!(Test-Startup)) {
    throw 'Missing expected markers. See smoke.log.'
}
