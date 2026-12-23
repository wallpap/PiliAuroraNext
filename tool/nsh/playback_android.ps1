#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$Serial,
    [ValidateRange(1, 100)]
    [int]$Rounds = 1,
    [string]$AndroidSdk = $env:ANDROID_HOME,
    [ValidateSet('1080p30', '4k60')]
    [Alias('Profile')]
    [string]$FixtureProfile = '1080p30',
    [switch]$ExerciseRotation,
    [ValidateRange(0, 100)]
    [int]$SourceSwitches = 0,
    [string]$ReportDirectory,
    [ValidateSet('arm64-v8a', 'x86_64')]
    [string]$AndroidAbi = 'arm64-v8a'
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$AndroidSdk) { throw 'Set ANDROID_HOME or specify -AndroidSdk.' }
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$fixtureName = if ($SourceSwitches) { "$FixtureProfile-source-switch" } else { $FixtureProfile }
$artifactDirectory = Join-Path $repo "build/nsh/preview/android-playback/$fixtureName"
if ($AndroidAbi -eq 'x86_64') { $artifactDirectory = Join-Path $artifactDirectory 'x86_64' }
$artifact = (Resolve-Path (Join-Path $artifactDirectory 'piliaurora-nsh-preview.apk')).Path
$out = $artifactDirectory
if ($ReportDirectory) {
    $out = (New-Item -ItemType Directory -Force -Path $ReportDirectory).FullName
}
$reportName = if ($SourceSwitches) { 'playback-source-switch.json' } else { 'playback.json' }
$adb = Join-Path $AndroidSdk 'platform-tools/adb.exe'
$target = @('-s', $Serial)
$app = 'com.wallpap.piliauroranext.nshpreview'
$remoteLayout = '/data/local/tmp/piliaurora-nsh-preview-layout.xml'
$remoteScreenshot = '/data/local/tmp/piliaurora-nsh-preview.png'
$abi = (& $adb @target shell getprop ro.product.cpu.abi).Trim()
$api = (& $adb @target shell getprop ro.build.version.sdk).Trim()
$digest = (Get-FileHash -LiteralPath $artifact -Algorithm SHA256).Hash

function Get-PreviewLog {
    param([string]$PreviewProcessId, [string]$Since)

    & $adb @target logcat -d -v threadtime -T $Since "--pid=$PreviewProcessId" -s 'PiliAuroraNsh:V' 'AndroidRuntime:E'
}

function Wait-LogMarker {
    param(
        [string]$PreviewProcessId,
        [string]$Since,
        [string]$Marker,
        [int]$Count = 1,
        [int]$TimeoutMs = 12000
    )

    $clock = [Diagnostics.Stopwatch]::StartNew()
    do {
        $lines = @(Get-PreviewLog $PreviewProcessId $Since)
        if ($lines -match 'fixture-playback-error|FATAL EXCEPTION') {
            throw ($lines -join "`n")
        }
        if (@($lines -match $Marker).Count -ge $Count) { return $lines }
        Start-Sleep -Milliseconds 175
    } while ($clock.ElapsedMilliseconds -lt $TimeoutMs)
    throw "Timed out waiting for $Marker"
}

function Get-Layout {
    # The launcher can own the active accessibility window during gesture navigation.
    & $adb @target shell uiautomator dump --windows $remoteLayout | Out-Null
    [xml]((& $adb @target shell cat $remoteLayout) -join '')
}

function Wait-PlaybackLayout {
    # Media3 has presented a frame, but the JS state event and accessibility
    # tree can still be one turn behind. Never tap a disabled loading control.
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        $layout = Get-Layout
        $ready = "//node[@package='$app' and @enabled='true']"
        if ($layout.SelectSingleNode("$ready[@content-desc='播放样片']") -and
            $layout.SelectSingleNode("$ready[@content-desc='样片进度']")) {
            return $layout
        }
        Start-Sleep -Milliseconds 175
    } while ($timer.ElapsedMilliseconds -lt 12000)
    throw 'The playback and seek controls did not become ready after the first frame.'
}

function Get-NodeRect {
    param([xml]$Layout, [string]$Label)

    $node = $Layout.SelectSingleNode("//node[@package='$app' and @content-desc='$Label']")
    if (!$node -or $node.bounds -notmatch '\[(\d+),(\d+)\]\[(\d+),(\d+)\]') {
        throw "The '$Label' control is not visible."
    }
    [pscustomobject]@{
        Left = [int]$Matches[1]
        Top = [int]$Matches[2]
        Right = [int]$Matches[3]
        Bottom = [int]$Matches[4]
    }
}

function Invoke-CenterTap {
    param($Bounds)

    $x = [int](($Bounds.Left + $Bounds.Right) / 2)
    $y = [int](($Bounds.Top + $Bounds.Bottom) / 2)
    & $adb @target shell input tap $x $y
}

$records = [Collections.Generic.List[object]]::new()
$previewPid = $null
$since = $null
& $adb @target install -r $artifact | Out-Host
try {
    for ($round = 1; $round -le $Rounds; $round++) {
        $previewPid = $null
        $since = (& $adb @target shell "date '+%m-%d %H:%M:%S.000'").Trim()
        & $adb @target shell am start -S -W -n "$app/.MainActivity" | Out-Null
        $previewPid = (& $adb @target shell pidof -s $app).Trim()
        if ($previewPid -notmatch '^\d+$') { throw 'Preview process did not start.' }
        # Allow the player's 15-second load timeout to report its own error first.
        $log = @(Wait-LogMarker $previewPid $since 'fixture-source-ready generation=1 source=primary paused=true' -TimeoutMs 20000)
        if (!($log -match 'fixture-muted$')) { throw 'The fixture did not confirm muted audio.' }
        if (!($log -match 'fixture-tracks video=true audio=true') -or !($log -match 'fixture-video-decoder=.+')) {
            throw 'The paused first frame requires both selected tracks and an identified video decoder.'
        }

        $backwardSeek = $null
        $dragSeek = $null
        $rotation = $null
        $switches = @()
        $rotationPosition = $null
        $rotationSource = 'primary'
        $releaseCount = 1
        if ($round -eq 1) {
            $layout = Wait-PlaybackLayout
            $play = Get-NodeRect $layout '播放样片'
            $seek = Get-NodeRect $layout '样片进度'
            $layout.Save((Join-Path $out 'layout.xml'))
            $playingCount = @($log -match 'fixture-playing=true$').Count
            Invoke-CenterTap $play
            try {
                $log = @(Wait-LogMarker $previewPid $since 'fixture-playing=true$' ($playingCount + 1) -TimeoutMs 2000)
            } catch {
                if ($_.Exception.Message -ne 'Timed out waiting for fixture-playing=true$') { throw }
                # The first tap can be lost while the window is entering. Only retry while it still offers Play.
                $play = Get-NodeRect (Get-Layout) '播放样片'
                Invoke-CenterTap $play
                $log = @(Wait-LogMarker $previewPid $since 'fixture-playing=true$' ($playingCount + 1))
            }
            Start-Sleep -Milliseconds 1200
            $pausedCount = @($log -match 'fixture-playing=false$').Count
            Invoke-CenterTap $play
            $null = Wait-LogMarker $previewPid $since 'fixture-playing=false$' ($pausedCount + 1)
            & $adb @target shell screencap -p $remoteScreenshot
            & $adb @target pull $remoteScreenshot (Join-Path $out 'screen.png') | Out-Null

            # Use the picture's bounds even when it is narrower than the screen.
            $surface = Get-NodeRect $layout '隐藏播放控件'
            $width = $surface.Right - $surface.Left
            $seekY = [int](($seek.Top + $seek.Bottom) / 2)
            # Wait for the actual paused frame before issuing the next seek. Media3
            # can coalesce two pending seeks, especially on a software emulator.
            $seekMarker = 'fixture-seek from=(\d+) to=(\d+)$'
            $seekCount = @($log -match $seekMarker).Count
            foreach ($fraction in @(0.45, 0.15)) {
                & $adb @target shell input tap ([int]($surface.Left + $width * $fraction)) $seekY
                $seekCount++
                $log = @(Wait-LogMarker $previewPid $since $seekMarker $seekCount)
                $seekEvent = [regex]::Match(($log -match $seekMarker | Select-Object -Last 1), $seekMarker)
                $fromMs = [int]$seekEvent.Groups[1].Value
                $toMs = [int]$seekEvent.Groups[2].Value
                if ($fraction -eq 0.45 -and $toMs -le $fromMs) { throw 'The first seek did not move forward.' }
                if ($fraction -eq 0.15 -and $toMs -ge $fromMs) { throw 'The second seek did not move backward.' }
                $frameMarker = "fixture-first-frame paused=true positionMs=$toMs generation=1 source=primary$"
                $log = @(Wait-LogMarker $previewPid $since $frameMarker -TimeoutMs 30000)
            }
            $backwardSeek = @{ fromMs = $fromMs; toMs = $toMs }
            $x = [int]($surface.Left + $width * 0.4)
            $y = [int]($surface.Top + ($surface.Bottom - $surface.Top) * 0.4)
            & $adb @target shell input swipe $x $y ($x + [int]($width / 10)) $y 350
            $seekCount++
            $log = @(Wait-LogMarker $previewPid $since $seekMarker $seekCount)
            $seekEvent = [regex]::Match(($log -match $seekMarker | Select-Object -Last 1), $seekMarker)
            $dragSeek = @{ fromMs = [int]$seekEvent.Groups[1].Value; toMs = [int]$seekEvent.Groups[2].Value }
            if ([Math]::Abs($dragSeek.toMs - $backwardSeek.toMs - 9000) -gt 300 -or
                @($log -match $seekMarker).Count -ne $seekCount) {
                throw 'Dragging the picture must issue one nine-second seek on release.'
            }
            $rotationPosition = $dragSeek.toMs
            $frameMarker = "fixture-first-frame paused=true positionMs=$rotationPosition generation=1 source=primary$"
            $log = @(Wait-LogMarker $previewPid $since $frameMarker -TimeoutMs 30000)
            if ($SourceSwitches) {
                $switch = Get-NodeRect $layout '切换样片'
                $playingCount = @($log -match 'fixture-playing=true$').Count
                Invoke-CenterTap $play
                $log = @(Wait-LogMarker $previewPid $since 'fixture-playing=true$' ($playingCount + 1))
                $switches = @(for ($index = 1; $index -le $SourceSwitches; $index++) {
                    $generation = $index + 1
                    $source = if ($index % 2) { 'alternate' } else { 'primary' }
                    $marker = "fixture-source-ready generation=$generation source=$source paused=true positionMs=(\d+) elapsedMs=(\d+)$"
                    Invoke-CenterTap $switch
                    $log = @(Wait-LogMarker $previewPid $since $marker)
                    if (@($log -match $marker).Count -ne 1 -or
                        !($log -match "fixture-tracks video=true audio=true generation=$generation source=$source$")) {
                        throw "Both tracks and exactly one paused frame are required for $source generation $generation."
                    }
                    $frame = [regex]::Match(($log -match $marker | Select-Object -Last 1), $marker)
                    $position = [int]$frame.Groups[1].Value
                    if ($position -gt 100) { throw "The new source opened at $position ms." }
                    [ordered]@{
                        generation = $generation
                        source = $source
                        positionMs = $position
                        elapsedMs = [int]$frame.Groups[2].Value
                    }
                })
                if (@($log -match 'fixture-player-created$').Count -ne 1 -or
                    @($log -match 'fixture-player-released$').Count -ne 0) {
                    throw 'Switching must keep one player in the active Activity.'
                }
                $rotationSource = $switches[-1].source
                $rotationPosition = $switches[-1].positionMs
                if ($ExerciseRotation) {
                    $frameCount = @($log -match 'fixture-first-frame paused=true').Count
                    & $adb @target shell input tap ([int]($surface.Left + $width * 0.24)) $seekY
                    $log = @(Wait-LogMarker $previewPid $since 'fixture-first-frame paused=true' ($frameCount + 1))
                    $lastFrame = $log -match 'fixture-first-frame paused=true' | Select-Object -Last 1
                    if ($lastFrame -notmatch "positionMs=(\d+) generation=$($SourceSwitches + 1) source=$rotationSource$" -or
                        [int]$Matches[1] -lt 1000) {
                        throw 'The selected source did not confirm a nonzero position before rotation.'
                    }
                    $rotationPosition = [int]$Matches[1]
                }
            }
            if ($ExerciseRotation) {
                $previousRotation = (& $adb @target shell wm user-rotation).Trim() -split '\s+'
                if ($previousRotation[0] -ne 'lock' -or $previousRotation.Count -ne 2) {
                    throw 'Lock the current display rotation before exercising rotation.'
                }
                $from = [int]$previousRotation[1]
                $to = ($from + 1) % 4
                $positions = [Collections.Generic.List[int]]::new()
                $configurationCount = @($log -match 'fixture-configuration paused=true').Count
                $rotationGeneration = $SourceSwitches + 1
                $configurationMarker = 'fixture-configuration paused=true'
                try {
                    & $adb @target shell wm user-rotation lock $to
                    $rotated = @(Wait-LogMarker $previewPid $since $configurationMarker ($configurationCount + 1))
                    if (($rotated -match $configurationMarker | Select-Object -Last 1) -match
                        "positionMs=(\d+) generation=$rotationGeneration source=$rotationSource$") {
                        $positions.Add([int]$Matches[1])
                    }
                } finally {
                    & $adb @target shell wm user-rotation @previousRotation
                }
                $restored = @(Wait-LogMarker $previewPid $since $configurationMarker ($configurationCount + 2))
                if (($restored -match $configurationMarker | Select-Object -Last 1) -match
                    "positionMs=(\d+) generation=$rotationGeneration source=$rotationSource$") {
                    $positions.Add([int]$Matches[1])
                }
                $stalePositions = @($positions | Where-Object { [Math]::Abs($_ - $rotationPosition) -gt 150 })
                if ($positions.Count -ne 2 -or $stalePositions.Count -ne 0) {
                    throw 'Playback did not return to the paused position after rotation.'
                }
                $rotation = @{
                    from = $from
                    to = $to
                    source = $rotationSource
                    requestedPositionMs = $rotationPosition
                    restoredPositionsMs = $positions.ToArray()
                }
            }
        } else {
            # Wait past the Activity launch animation before injecting Back.
            Start-Sleep -Milliseconds 750
        }

        & $adb @target shell input keyevent KEYCODE_BACK
        $log = @(Wait-LogMarker $previewPid $since 'fixture-player-released' $releaseCount)
        if (@($log -match 'fixture-player-created$').Count -ne $releaseCount -or
            @($log -match 'fixture-player-released$').Count -ne $releaseCount) {
            throw "Expected $releaseCount matching player lifetimes in round $round."
        }
        $log | Set-Content -LiteralPath (Join-Path $out "round-$round.log") -Encoding utf8
        $decoderLine = $log | Where-Object { $_ -match 'fixture-video-decoder=' } | Select-Object -First 1
        $records.Add([ordered]@{
            round = $round
            artifactSha256 = $digest
            artifactAbi = $AndroidAbi
            deviceAbi = $abi
            deviceSdk = $api
            pausedFramePresented = $true
            bothTracksSelected = $true
            decoder = ($decoderLine -replace '^.*fixture-video-decoder=', '')
            backwardSeek = $backwardSeek
            dragSeek = $dragSeek
            switches = $switches
            rotation = $rotation
            playerReleased = $true
        })
        ConvertTo-Json -InputObject $records -Depth 6 |
            Set-Content -LiteralPath (Join-Path $out $reportName) -Encoding utf8
        if ($round -eq 1 -or $round % 5 -eq 0 -or $round -eq $Rounds) {
            "Android playback rounds passed $round/$Rounds"
        }
    }
} catch {
    if ($previewPid -match '^\d+$' -and $since) {
        Get-PreviewLog $previewPid $since |
            Set-Content -LiteralPath (Join-Path $out "failed-round-$round.log") -Encoding utf8
    }
    throw
} finally {
    & $adb @target shell am force-stop $app
    & $adb @target shell rm -f $remoteLayout $remoteScreenshot
}
