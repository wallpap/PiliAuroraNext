#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$Serial,
    [ValidateRange(1, 100)]
    [int]$Rounds = 1,
    [string]$AndroidSdk = $env:ANDROID_HOME,
    [ValidateSet('1080p30', '4k60')]
    [string]$Profile = '1080p30',
    [switch]$ExerciseRotation
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$AndroidSdk) { throw 'Set ANDROID_HOME or specify -AndroidSdk.' }
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$out = Join-Path $repo "build/nsh/preview/android-playback/$Profile"
$artifact = (Resolve-Path (Join-Path $out 'piliaurora-nsh-preview.apk')).Path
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
        [int]$Count = 1
    )

    $clock = [Diagnostics.Stopwatch]::StartNew()
    do {
        $lines = @(Get-PreviewLog $PreviewProcessId $Since)
        if ($lines -match 'fixture-playback-error|FATAL EXCEPTION') {
            throw ($lines -join "`n")
        }
        if (@($lines -match $Marker).Count -ge $Count) { return $lines }
        Start-Sleep -Milliseconds 175
    } while ($clock.ElapsedMilliseconds -lt 12000)
    throw "Timed out waiting for $Marker"
}

function Get-Layout {
    & $adb @target shell uiautomator dump $remoteLayout | Out-Null
    [xml]((& $adb @target shell cat $remoteLayout) -join '')
}

function Get-NodeBounds {
    param([xml]$Layout, [string]$Label)

    $node = $Layout.SelectSingleNode("//node[@content-desc='$Label']")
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

function Tap-Center {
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
        $log = @(Wait-LogMarker $previewPid $since 'fixture-first-frame paused=true')
        if (!($log -match 'fixture-tracks video=true audio=true') -or !($log -match 'fixture-video-decoder=.+')) {
            throw 'The paused first frame requires both selected tracks and an identified video decoder.'
        }

        $backwardSeek = $null
        $rotation = $null
        $releaseCount = 1
        if ($round -eq 1) {
            $layout = Get-Layout
            $play = Get-NodeBounds $layout '播放样片'
            $seek = Get-NodeBounds $layout '样片进度'
            $layout.Save((Join-Path $out 'layout.xml'))
            & $adb @target shell screencap -p $remoteScreenshot
            & $adb @target pull $remoteScreenshot (Join-Path $out 'screen.png') | Out-Null
            Tap-Center $play
            $null = Wait-LogMarker $previewPid $since 'fixture-playing=true'
            Start-Sleep -Milliseconds 1200
            Tap-Center $play
            $null = Wait-LogMarker $previewPid $since 'fixture-playing=false'

            # The track fills the padded root. The accessibility thumb reports
            # the track's vertical center even while it is at the left edge.
            $root = $layout.SelectSingleNode("//node[@package='$app']")
            if ($root.bounds -notmatch '\[\d+,\d+\]\[(\d+),\d+\]') {
                throw 'Could not resolve the preview viewport.'
            }
            $width = [int]$Matches[1]
            $y = [int](($seek.Top + $seek.Bottom) / 2)
            & $adb @target shell input tap ([int]($width * 0.45)) $y
            $null = Wait-LogMarker $previewPid $since 'fixture-seek from=\d+ to=\d+'
            Start-Sleep -Milliseconds 300
            & $adb @target shell input tap ([int]($width * 0.15)) $y
            $deadline = [Diagnostics.Stopwatch]::StartNew()
            do {
                $log = @(Get-PreviewLog $previewPid $since)
                foreach ($line in $log) {
                    if ($line -match 'fixture-seek from=(\d+) to=(\d+)') {
                        if ([int]$Matches[2] -lt [int]$Matches[1]) {
                            $backwardSeek = @{ fromMs = [int]$Matches[1]; toMs = [int]$Matches[2] }
                        }
                    }
                }
                if ($backwardSeek -and ($log -match 'fixture-first-frame paused=true').Count -ge 3) { break }
                Start-Sleep -Milliseconds 175
            } while ($deadline.ElapsedMilliseconds -lt 12000)
            if (!$backwardSeek -or ($log -match 'fixture-first-frame paused=true').Count -lt 3) {
                throw 'The forward/backward seek did not produce both paused frames.'
            }
            if ($ExerciseRotation) {
                $previousRotation = (& $adb @target shell wm user-rotation).Trim() -split '\s+'
                if ($previousRotation[0] -ne 'lock' -or $previousRotation.Count -ne 2) {
                    throw 'Lock the current display rotation before exercising rotation.'
                }
                $from = [int]$previousRotation[1]
                $to = ($from + 1) % 4
                $positions = [Collections.Generic.List[int]]::new()
                $frameCount = @($log -match 'fixture-first-frame paused=true').Count
                try {
                    & $adb @target shell wm user-rotation lock $to
                    $rotated = @(Wait-LogMarker $previewPid $since 'fixture-first-frame paused=true' ($frameCount + 1))
                    if (($rotated -match 'fixture-first-frame paused=true' | Select-Object -Last 1) -match 'positionMs=(\d+)') {
                        $positions.Add([int]$Matches[1])
                    }
                } finally {
                    & $adb @target shell wm user-rotation @previousRotation
                }
                $restored = @(Wait-LogMarker $previewPid $since 'fixture-first-frame paused=true' ($frameCount + 2))
                if (($restored -match 'fixture-first-frame paused=true' | Select-Object -Last 1) -match 'positionMs=(\d+)') {
                    $positions.Add([int]$Matches[1])
                }
                $stalePositions = @($positions | Where-Object { [Math]::Abs($_ - $backwardSeek.toMs) -gt 150 })
                if ($positions.Count -ne 2 -or $stalePositions.Count -ne 0) {
                    throw 'Playback did not return to the paused position after rotation.'
                }
                $rotation = @{
                    from = $from
                    to = $to
                    requestedPositionMs = $backwardSeek.toMs
                    restoredPositionsMs = $positions.ToArray()
                }
                $releaseCount = 3
            }
        }

        & $adb @target shell input keyevent KEYCODE_BACK
        $log = @(Wait-LogMarker $previewPid $since 'fixture-player-released' $releaseCount)
        $log | Set-Content -LiteralPath (Join-Path $out "round-$round.log") -Encoding utf8
        $decoderLine = $log | Where-Object { $_ -match 'fixture-video-decoder=' } | Select-Object -First 1
        $records.Add([ordered]@{
            round = $round
            artifactSha256 = $digest
            deviceAbi = $abi
            deviceSdk = $api
            pausedFramePresented = $true
            bothTracksSelected = $true
            decoder = ($decoderLine -replace '^.*fixture-video-decoder=', '')
            backwardSeek = $backwardSeek
            rotation = $rotation
            playerReleased = $true
        })
        ConvertTo-Json -InputObject $records -Depth 4 |
            Set-Content -LiteralPath (Join-Path $out 'playback.json') -Encoding utf8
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
