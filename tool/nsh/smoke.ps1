#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('windows', 'android')]
    [string]$Platform,
    [string]$Serial,
    [string]$AndroidSdk = $env:ANDROID_HOME,
    [string]$PlaybackFixture,
    [switch]$ExercisePlayback,
    [ValidateSet('720p', '1440p', '2160p')]
    [string]$FixtureOutput,
    [ValidateRange(0, 100)]
    [int]$SourceSwitches = 0,
    [ValidateSet('arm64-v8a', 'x86_64')]
    [string]$AndroidAbi = 'arm64-v8a'
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$output = Join-Path $repo "build/nsh/preview/$Platform"
if ($AndroidAbi -eq 'x86_64') {
    if ($Platform -ne 'android') { throw '-AndroidAbi requires -Platform android.' }
    $output = Join-Path $output 'x86_64'
}
if ($PlaybackFixture -and $Platform -ne 'windows') {
    throw '-PlaybackFixture requires -Platform windows.'
}
if ($FixtureOutput -and !$PlaybackFixture) {
    throw '-FixtureOutput requires -PlaybackFixture.'
}
if ($ExercisePlayback -and !$PlaybackFixture) {
    throw '-ExercisePlayback requires -PlaybackFixture.'
}
if ($SourceSwitches -and !$ExercisePlayback) {
    throw '-SourceSwitches requires -ExercisePlayback.'
}
$expectedOutput = @{
    '720p' = '1280x720'
    '1440p' = '2560x1440'
    '2160p' = '3840x2160'
}
$appId = 'com.wallpap.piliauroranext.nshpreview'
$clock = [Diagnostics.Stopwatch]::StartNew()
$lines = [Collections.Generic.List[string]]::new()
$report = [ordered]@{
    platform = $Platform
    artifactSha256 = $null
    tsxRustReady = $false
}
if ($PlaybackFixture) {
    $report.fixture = (Resolve-Path -LiteralPath $PlaybackFixture).Path
    $report.externalAudioAdded = $false
    $report.pausedFramePresented = $false
    $report.videoDecoder = $null
    $report.outputSize = $null
    $report.playerReleased = $false
} else {
    $report.nativeViewDrawn = $false
}

function Read-Marker {
    param([string]$Line)
    $lines.Add($Line)
    if ($Line -match 'tsx-rust-ready=1$') { $report.tsxRustReady = $true }
    if (!$PlaybackFixture -and $Line -match 'native-view-drawn$') { $report.nativeViewDrawn = $true }
    if ($PlaybackFixture) {
        if ($Line -eq 'fixture-external-audio-added') { $report.externalAudioAdded = $true }
        if ($Line -eq 'fixture-first-frame paused=true') { $report.pausedFramePresented = $true }
        if ($Line -match '^fixture-output-size=(\d+x\d+)$') { $report.outputSize = $Matches[1] }
        if ($Line -match '^fixture-video-decoder=(.*)$') { $report.videoDecoder = $Matches[1] }
        if ($Line -eq 'fixture-player-released') { $report.playerReleased = $true }
    }
}

function Test-Startup {
    if ($PlaybackFixture) {
        return $report.tsxRustReady -and $report.externalAudioAdded -and
            $report.pausedFramePresented -and $report.videoDecoder -eq 'd3d11va' -and
            (!$FixtureOutput -or $report.outputSize -eq $expectedOutput[$FixtureOutput])
    }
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
        Read-Marker $Pending.Value.Result
        $Pending.Value = $null
    }
    & $Condition
}

$stem = if ($PlaybackFixture) { 'playback-smoke' } else { 'smoke' }
if ($ExercisePlayback) { $stem = 'playback-controls' }
if ($SourceSwitches) { $stem = 'playback-source-switch' }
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

    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X; public int Y; }
    [DllImport("user32.dll")]
    private static extern bool ScreenToClient(IntPtr window, ref Point point);
    [DllImport("user32.dll")]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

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

    public static bool DragAt(IntPtr window, int x, int y, int deltaX) {
        var point = new Point { X = x, Y = y };
        if (!ScreenToClient(window, ref point)) return false;
        var position = new IntPtr((point.Y << 16) | (point.X & 0xffff));
        if (!PostMessage(window, 0x0201, new IntPtr(1), position)) return false;
        if (deltaX != 0) {
            for (int step = 1; step <= 6; ++step) {
                position = new IntPtr((point.Y << 16) | ((point.X + deltaX * step / 6) & 0xffff));
                PostMessage(window, 0x0200, new IntPtr(1), position);
                System.Threading.Thread.Sleep(16);
            }
        }
        return PostMessage(window, 0x0202, IntPtr.Zero, position);
    }
}
'@
    function Get-PlaybackControl {
        param($Root, [string]$Name)
        $condition = [Windows.Automation.PropertyCondition]::new(
            [Windows.Automation.AutomationElement]::NameProperty, $Name)
        $timer = [Diagnostics.Stopwatch]::StartNew()
        do {
            $control = $Root.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
            if ($control -and $control.Current.IsEnabled) { return $control }
            Start-Sleep -Milliseconds 50
        } while ($timer.ElapsedMilliseconds -lt 5000)
        throw "Missing playback control: $Name"
    }

    if ($ExercisePlayback) {
        Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    }
    $artifact = (Resolve-Path (Join-Path $output 'piliaurora-nsh-preview.exe')).Path
    $report.artifactSha256 = (Get-FileHash -LiteralPath $artifact).Hash
    $start = [Diagnostics.ProcessStartInfo]::new($artifact)
    $start.ArgumentList.Add('--smoke')
    if ($PlaybackFixture) {
        $start.ArgumentList.Add('--fixture')
        $start.ArgumentList.Add($report.fixture)
        if ($FixtureOutput) {
            $start.ArgumentList.Add('--fixture-output')
            $start.ArgumentList.Add($FixtureOutput)
        }
    }
    $start.WorkingDirectory = $output
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardError = $true
    $process = [Diagnostics.Process]::Start($start)
    try {
        $pending = $null
        $reader = $process.StandardError
        $started = Read-Until $reader ([ref]$pending) { Test-Startup } 30000
        $clock.Restart()
        while (($window = [NshPreviewWindow]::Find($process.Id, 'PiliAurora NSH Preview')) -eq [IntPtr]::Zero) {
            if ($process.HasExited -or $clock.ElapsedMilliseconds -ge 5000) {
                throw 'The named preview window did not become visible.'
            }
            Start-Sleep -Milliseconds 25
        }
        $interactionFailure = $null
        if ($ExercisePlayback -and $started) {
            if (!$lines.Contains('fixture-muted')) { throw 'The fixture did not confirm muted audio.' }
            $dpiContext = [NshPreviewWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
            try {
                $root = [Windows.Automation.AutomationElement]::FromHandle($window)
                $play = Get-PlaybackControl $root '播放样片'
                $slider = Get-PlaybackControl $root '样片进度'
                $play.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                if (!(Read-Until $reader ([ref]$pending) { $lines.Contains('fixture-playing=true') } 5000)) {
                    throw 'The play control did not reach libmpv.'
                }
                $pause = Get-PlaybackControl $root '暂停样片'
                $pause.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                if (!(Read-Until $reader ([ref]$pending) { $lines.Contains('fixture-playing=false') } 5000)) {
                    throw 'The pause control did not reach libmpv.'
                }
                # The controls float over the video, which can be narrower than
                # the window in a short viewport. Use the actual picture area.
                $bounds = (Get-PlaybackControl $root '点击画面播放').Current.BoundingRectangle
                $thumb = $slider.Current.BoundingRectangle
                $y = [int]($thumb.Top + $thumb.Height / 2)
                $seekResults = foreach ($seek in @(
                    @{ fraction = 0.45; position = '^fixture-position-ms=1[56]\d{3}(\.|$)' },
                    @{ fraction = 0.125; position = '^fixture-position-ms=4\d{3}(\.|$)' }
                )) {
                    $x = [int]($bounds.Left + $bounds.Width * $seek.fraction)
                    if (![NshPreviewWindow]::DragAt($window, $x, $y, 0)) { throw 'Could not click the seek slider.' }
                    $accepted = { @($lines -match $seek.position).Count -gt 0 }
                    if (!(Read-Until $reader ([ref]$pending) $accepted 5000)) {
                        throw "Seek at slider fraction $($seek.fraction) did not reach the expected position."
                    }
                    ($lines -match $seek.position | Select-Object -Last 1) -replace '^fixture-position-ms=', ''
                }
                $report.controls = @{
                    playedAndPaused = $true
                    forwardPositionMs = [double]$seekResults[0]
                    backwardPositionMs = [double]$seekResults[1]
                }
                $x = [int]($bounds.Left + $bounds.Width * 0.4)
                $y = [int]($bounds.Top + $bounds.Height * 0.4)
                $before = @($lines -match '^fixture-seek ').Count
                if (![NshPreviewWindow]::DragAt($window, $x, $y, [int]($bounds.Width / 10))) {
                    throw 'Could not drag on the video.'
                }
                # The default span is 90 seconds across the whole picture.
                $dragFrame = {
                    $latest = $lines[$lines.Count - 1]
                    $latest -match '^fixture-position-ms=([\d.]+)$' -and
                        [Math]::Abs([double]$Matches[1] - $report.controls.backwardPositionMs - 9000) -lt 300
                }
                if (!(Read-Until $reader ([ref]$pending) $dragFrame 5000) -or
                    @($lines -match '^fixture-seek ').Count -ne $before + 1) {
                    throw 'Dragging the picture must issue one nine-second seek on release.'
                }
                $report.controls.dragPositionMs = [double]($lines[$lines.Count - 1] -replace '^fixture-position-ms=', '')
                $fullScreen = Get-PlaybackControl $root '全屏播放'
                $fullScreen.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                $exitFullScreen = Get-PlaybackControl $root '退出全屏'
                $exitFullScreen.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                $null = Get-PlaybackControl $root '全屏播放'
                $report.controls.fullScreenRoundTrip = $true
                if ($SourceSwitches) {
                    # Switch out of active playback so the replacement must
                    # reset the position and restore the paused state.
                    $playCount = @($lines -eq 'fixture-playing=true').Count
                    $play = Get-PlaybackControl $root '播放样片'
                    $play.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                    if (!(Read-Until $reader ([ref]$pending) {
                        @($lines -eq 'fixture-playing=true').Count -gt $playCount
                    } 5000)) {
                        throw 'Playback did not resume before switching.'
                    }
                    $report.switches = @(for ($index = 1; $index -le $SourceSwitches; $index++) {
                        $generation = $index + 1
                        $source = if ($index % 2) { 'alternate' } else { 'primary' }
                        $marker = "^fixture-source-ready generation=$generation source=$source paused=true positionMs=(\d+) elapsedMs=(\d+)$"
                        $switch = Get-PlaybackControl $root '切换样片'
                        $switch.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                        if (!(Read-Until $reader ([ref]$pending) { @($lines -match $marker).Count -eq 1 } 16000)) {
                            throw "The paused frame for $source generation $generation did not arrive."
                        }
                        $frame = [regex]::Match(($lines -match $marker | Select-Object -Last 1), $marker)
                        $position = [int]$frame.Groups[1].Value
                        if ($position -gt 100) { throw "The new source opened at $position ms." }
                        [ordered]@{
                            generation = $generation
                            source = $source
                            positionMs = $position
                            elapsedMs = [int]$frame.Groups[2].Value
                        }
                    })
                }
            } catch {
                $interactionFailure = $_
            } finally {
                if ($dpiContext -ne [IntPtr]::Zero) {
                    [void][NshPreviewWindow]::SetThreadDpiAwarenessContext($dpiContext)
                }
            }
        }
        if (![NshPreviewWindow]::Close($window)) { throw 'Could not close the preview window.' }
        if (!$process.WaitForExit(5000)) {
            throw 'Preview did not close after WM_CLOSE.'
        }
        $report.exitCode = $process.ExitCode
        if ($pending -and $null -ne $pending.GetAwaiter().GetResult()) { Read-Marker $pending.Result }
        while ($null -ne ($line = $process.StandardError.ReadLine())) { Read-Marker $line }
        if ($process.ExitCode -ne 0) { throw "Preview exit code: $($process.ExitCode)" }
        if ($interactionFailure) { throw $interactionFailure }
        if ($SourceSwitches) {
            $playerCount = @($lines -eq 'fixture-player-created').Count
            $releaseCount = @($lines -eq 'fixture-player-released').Count
            $decoders = @($lines -match '^fixture-video-decoder=')
            if ($playerCount -ne 1 -or $releaseCount -ne 1 -or
                $decoders.Count -ne ($SourceSwitches + 1) -or
                @($decoders -ne 'fixture-video-decoder=d3d11va').Count) {
                throw 'Switching must keep one player and use D3D11VA for each source.'
            }
            $report.playerInstances = $playerCount
        }
    } finally {
        if (!$process.HasExited) { $process.Kill() }
        $process.Dispose()
        $lines | Set-Content -LiteralPath (Join-Path $output "$stem.log") -Encoding utf8
    }
} else {
    if (!$Serial -or !$AndroidSdk) { throw 'Specify -Serial and set ANDROID_HOME or -AndroidSdk.' }
    $artifact = (Resolve-Path (Join-Path $output 'piliaurora-nsh-preview.apk')).Path
    $report.artifactSha256 = (Get-FileHash -LiteralPath $artifact).Hash
    $adb = Join-Path $AndroidSdk 'platform-tools/adb.exe'
    $target = @('-s', $Serial)
    $report.artifactAbi = $AndroidAbi
    $report.deviceAbi = (& $adb @target shell getprop ro.product.cpu.abi).Trim()
    $report.deviceSdk = (& $adb @target shell getprop ro.build.version.sdk).Trim()
    & $adb @target install -r $artifact | Out-Host
    try {
        & $adb @target shell am start -S -W -n "$appId/.MainActivity" --ez nsh.smoke true | Out-Host
        $previewPid = (& $adb @target shell pidof -s $appId).Trim()
        if ($previewPid -notmatch '^\d+$') { throw "No process for $appId." }
        $clock.Restart()
        while ($clock.ElapsedMilliseconds -lt 15000) {
            $nativeLog = & $adb @target logcat -d "--pid=$previewPid" -s 'PiliAuroraNsh:V'
            if ($nativeLog) {
                $lines.Clear()
                foreach ($line in $nativeLog) { Read-Marker $line }
            }
            if ($report.tsxRustReady -and $report.nativeViewDrawn) { break }
            Start-Sleep -Milliseconds 250
        }
    } finally {
        & $adb @target shell am force-stop $appId
        $lines | Set-Content -LiteralPath (Join-Path $output 'smoke.log') -Encoding utf8
    }
}

$report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $output "$stem.json") -Encoding utf8
$report | ConvertTo-Json -Depth 5
if (!(Test-Startup) -or ($PlaybackFixture -and !$report.playerReleased)) {
    throw "Missing expected markers. See $stem.log."
}
