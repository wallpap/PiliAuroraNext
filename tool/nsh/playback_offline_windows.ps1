#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$PlaybackFixture,
    [string]$ReportDirectory
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class NshOfflineWindow {
    private delegate bool Visit(IntPtr window, IntPtr state);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visit visit, IntPtr state);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder title, int length);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] private static extern int GetWindowLong(IntPtr window, int index);

    public static IntPtr Find(uint processId, string title) {
        var found = IntPtr.Zero;
        EnumWindows((window, _) => {
            GetWindowThreadProcessId(window, out uint owner);
            if (owner != processId || !IsWindowVisible(window)) return true;
            var name = new StringBuilder(256);
            GetWindowText(window, name, name.Capacity);
            if (name.ToString() != title) return true;
            found = window;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    public static bool Close(IntPtr window) => PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero);
    public static bool TogglePlayback(IntPtr window) =>
        PostMessage(window, 0x0100, new IntPtr(0x20), new IntPtr(0x00390001)) &&
        PostMessage(window, 0x0101, new IntPtr(0x20), new IntPtr(unchecked((int)0xc0390001)));
    public static bool IsTopmost(IntPtr window) => (GetWindowLong(window, -20) & 0x8) != 0;
}
'@

function Wait-For([string]$Description, [scriptblock]$Find) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        if ($preview.HasExited) { throw "Preview exited while waiting for $Description." }
        try { $item = & $Find } catch [Windows.Automation.ElementNotAvailableException] { $item = $null }
        if ($item -is [IntPtr]) {
            if ($item -ne [IntPtr]::Zero) { return $item }
        } elseif ($item) {
            return $item
        }
        Start-Sleep -Milliseconds 100
    } while ($timer.Elapsed.TotalSeconds -lt 15)
    throw "Timed out waiting for $Description. See $logPath."
}

function Find-Control([IntPtr]$Window, [string]$Name) {
    $ae = [Windows.Automation.AutomationElement]
    $root = $ae::FromHandle($Window)
    $condition = [Windows.Automation.PropertyCondition]::new($ae::NameProperty, $Name)
    foreach ($node in $root.FindAll([Windows.Automation.TreeScope]::Descendants, $condition)) {
        if ($node.Current.IsEnabled -and $node.Current.ControlType -eq [Windows.Automation.ControlType]::Button) {
            return $node
        }
    }
}

function Press([IntPtr]$Window, [string]$Name) {
    $node = Wait-For $Name { Find-Control $Window $Name }
    $node.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}

$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$fixture = (Resolve-Path -LiteralPath $PlaybackFixture).Path
$output = Join-Path $repo 'build/nsh/preview/windows'
$artifact = (Resolve-Path -LiteralPath (Join-Path $output 'piliaurora-nsh-preview.exe')).Path
if (!$ReportDirectory) { $ReportDirectory = $output }
$logPath = Join-Path (New-Item -ItemType Directory -Path $ReportDirectory -Force).FullName 'offline-and-detach-windows.log'
$testProfile = [IO.Directory]::CreateTempSubdirectory('nsh-offline ').FullName
$preview = $null
$title = 'NSH 离线验证样片'
try {
    $folder = Join-Path $testProfile 'PiliAuroraNext.NSHPreview/downloads/nsh-BV1xx411c7mD-1-64'
    $null = [IO.Directory]::CreateDirectory($folder)
    @{ source = 'BV1xx411c7mD'; cid = '1'; quality = 64; title = $title; part = 'P1' } |
        ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $folder 'job.json')
    foreach ($track in @{ 'video.mp4' = 'video.m4s'; 'audio.m4a' = 'audio.m4s' }.GetEnumerator()) {
        $source = Get-Item -LiteralPath (Join-Path $fixture $track.Key)
        Copy-Item -LiteralPath $source.FullName -Destination (Join-Path $folder $track.Value)
        @{ total = $source.Length; validator = $null } | ConvertTo-Json -Compress |
            Set-Content -LiteralPath (Join-Path $folder ($track.Value + '.resume'))
    }
    # This saved position exceeds the 36-second fixture. The player must
    # recover at zero and replace it with the actual paused position.
    $checkpoint = Join-Path $folder 'playback-v1.json'
    Set-Content -LiteralPath $checkpoint -Value '90000'

    $start = [Diagnostics.ProcessStartInfo]::new($artifact)
    $start.UseShellExecute = $false
    $start.WorkingDirectory = $output
    $start.Environment['LOCALAPPDATA'] = $testProfile
    $start.RedirectStandardError = $true
    $start.ArgumentList.Add('--mute')
    $preview = [Diagnostics.Process]::Start($start)
    $log = $preview.StandardError.ReadToEndAsync()

    $main = Wait-For 'main window' { [NshOfflineWindow]::Find($preview.Id, 'PiliAurora NSH') }
    Press $main '我的'
    Press $main '下载'
    Press $main '离线播放'
    $null = Wait-For 'offline playback' { Find-Control $main '暂停视频' }
    Start-Sleep -Seconds 2
    # UI Automation can spend two seconds acquiring focus, outliving the
    # floating toolbar. Send Space to this window and verify the paused UI.
    if (![NshOfflineWindow]::TogglePlayback($main)) { throw 'Could not pause offline playback.' }
    $null = Wait-For 'paused offline playback' { Find-Control $main '播放视频' }
    if (!(Find-Control $main '独立播放') -and (Find-Control $main '更多播放选项')) {
        Press $main '更多播放选项'
    }
    Press $main '独立播放'
    $floating = Wait-For 'detached window' { [NshOfflineWindow]::Find($preview.Id, $title) }
    $null = Wait-For 'paused detached playback' { Find-Control $floating '播放视频' }
    Press $floating '置顶'
    $null = Wait-For 'topmost button update' { Find-Control $floating '取消置顶' }
    $null = Wait-For 'topmost detached window' { [NshOfflineWindow]::IsTopmost($floating) }
    Press $floating '取消置顶'
    $null = Wait-For 'detached window no longer topmost' { ![NshOfflineWindow]::IsTopmost($floating) }
    if (![NshOfflineWindow]::Close($floating)) { throw 'Could not close the detached window.' }
    $null = Wait-For 'detached window closed' { [NshOfflineWindow]::Find($preview.Id, $title) -eq [IntPtr]::Zero }
    $null = Wait-For 'paused playback back in the main window' { Find-Control $main '播放视频' }
    Press $main '返回'
    $null = Wait-For 'return to downloads' { Find-Control $main '我的下载' }
    Press $main '离线播放'
    $null = Wait-For 'resumed offline playback' { Find-Control $main '暂停视频' }
    $saved = Get-Content -LiteralPath $checkpoint -Raw | ConvertFrom-Json
    Press $main '返回'
    $null = Wait-For 'return after resume' { Find-Control $main '我的下载' }
    if (![NshOfflineWindow]::Close($main) -or !$preview.WaitForExit(6000) -or $preview.ExitCode -ne 0) {
        throw 'Preview did not exit cleanly.'
    }
} finally {
    if ($preview) {
        if (!$preview.HasExited) { $preview.Kill(); $preview.WaitForExit() }
        $log.GetAwaiter().GetResult() | Set-Content -LiteralPath $logPath
        $preview.Dispose()
    }
    Remove-Item -LiteralPath $testProfile -Recurse -Force
}

$markers = Get-Content -LiteralPath $logPath
$positions = @($markers | ForEach-Object {
    if ($_ -match '^fixture-source-ready .* source=offline:\S+ paused=true positionMs=(\d+)') { [int]$Matches[1] }
})
if ($positions.Count -ne 4 -or $positions[0] -ne 0 -or $positions[1] -lt 1000 -or
    [Math]::Abs($positions[2] - $positions[1]) -gt 250 -or
    [Math]::Abs($saved - $positions[2]) -gt 250 -or [Math]::Abs($positions[3] - $saved) -gt 250) {
    throw "Unexpected first-frame positions after offline window handoff: $($positions -join ', ') ms."
}
if ($markers -notcontains 'fixture-muted' -or @($markers -eq 'fixture-external-audio-added').Count -ne 4 -or
    @($markers -eq 'fixture-player-released').Count -ne 4 -or $markers -match '^fixture-playback-error=') {
    throw "Expected muted playback, both tracks and release for all four outputs. See $logPath."
}
"Passed out-of-range recovery, pause, detached window, topmost toggle, system close and offline resume."
"First-frame positions: $($positions -join ', ') ms. All four players released. Log: $logPath"
