<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/images/logo/logo_chibi_dark.png">
    <img src="assets/images/logo/logo_chibi.png" alt="PiliAuroraNext app icon" width="128" height="128">
  </picture>
</p>

# PiliAuroraNext

[简体中文](README.md) · [English](README.en.md)

[![License](https://img.shields.io/github/license/wallpap/PiliAuroraNext)](LICENSE)

PiliAuroraNext is a third-party Bilibili client for Android and Windows x64, built with Flutter. It continues development from [PiliAurora](https://github.com/wallpap/PiliAurora), which is based on [PiliPlus 2.1.5](https://github.com/bggRGjQaUbCoE/PiliPlus/tree/2.1.5). It supports videos, series, live streams, activity feeds, direct messages, and offline downloads, with separate Windows playback windows, danmaku merging, and content filters. Danmaku are timed comments displayed over the video.

[Download](https://github.com/wallpap/PiliAuroraNext/releases/latest) · [User guides](doc/README.md#使用指南) · [Report an issue](https://github.com/wallpap/PiliAuroraNext/issues)

## Repository migration

This project has moved from [PiliAurora](https://github.com/wallpap/PiliAurora) to [PiliAuroraNext](https://github.com/wallpap/PiliAuroraNext). The original repository is planned to become a read-only archive that preserves its source, commit history, and published releases. Future development, issues, pull requests, and releases belong in the new repository.

The new repository starts an independent commit history from the migrated source snapshot. Earlier commits remain in the original repository. Existing features and dependency changes are carried forward; local customized packages start their new revision sequence at `+piliauroranext.1`, as described in the [dependency maintenance guide](third_party/README.md#版本与来源). Existing copyright, license, and upstream provenance notices are preserved.

Version numbering in the new repository starts at `1.0.0`. See the [changelog](CHANGELOG.md) for release history.

## Supported platforms and downloads

On [GitHub Releases](https://github.com/wallpap/PiliAuroraNext/releases/latest), choose the file whose name ends as shown for your device.

| Device | Filename ends with |
| --- | --- |
| Android ARM64, including many recent phones and tablets | `arm64-v8a.apk` |
| Android 32-bit ARM | `armeabi-v7a.apk` |
| Android x86_64 device or matching emulator | `x86_64.apk` |
| Windows x64, with installation and shortcuts | `x64_setup.exe` |
| Windows x64, portable | `x64_portable.zip` |

For the Windows portable version, extract the entire ZIP before running `PiliAuroraNext.exe`.

Choose "Check for updates" in the app. When a stable update is available, select the download button to open it in your browser. Download prereleases manually from the Releases page.

For a Windows installer update, close the main window and playback windows, then install to the existing directory. For a portable update, extract the entire ZIP into a new directory. Accounts and settings stay in the [Windows user data directory](doc/guides/data-security.md#本机数据). Launch the app and check the version in About. If a pinned taskbar shortcut still points to the old folder, unpin it and pin the updated app.

You can install PiliAuroraNext alongside PiliPlus. Each app uses its own identifier and data directory to store accounts, settings, caches, and offline files.

## Features

| Use | Features |
| --- | --- |
| Browse | Recommendations, trending content, rankings, search, videos, series, articles, audio, live streams, activity feeds, user profiles, and community spaces |
| Watch | Video and audio quality, playback speed, subtitles, episodes, resume playback, hardware decoding, super resolution, animated captures, and live-stream source selection |
| Windows playback windows | Pop out videos and live streams while browsing; move, resize, arrange, pin, and adjust each window's volume |
| Danmaku | Block or like danmaku, merge similar text, enlarge repeated text, and adjust track spacing and density-bar colors. Follows the display on Windows. Android can follow the display or use 60/90/120 FPS |
| Interact and share | Post updates, comment, follow users, view followers and notifications, and send text and image messages. Create video share cards, manage stickers and live-stream emotes, or open shared content by QR code on Android |
| Organize | Multiple accounts, favorites, history, watch later, series subscriptions, offline downloads, and download audio quality |
| Filter content | Blacklist and collaboration author filters, comment filters by username or text, minimum commenter level, and SponsorBlock |
| Settings and backups | Custom theme colors, account and settings import and export, and WebDAV settings backups |
| Other playback and web features | DLNA casting, Android picture-in-picture, and an in-app browser |

Availability depends on Bilibili APIs, account permissions, platform, and the media. Performance varies with hardware, drivers, codec, quality, danmaku settings, and the number of windows.

## Common tasks

| Goal | How |
| --- | --- |
| Narrow video search results | [Use title phrases, exclusions, and title-only filtering](doc/guides/content.md#收紧视频搜索结果) |
| Watch while browsing | Open the player's playback-window menu and [pop out a Windows playback window](doc/guides/playback.md#windows-播放窗口) |
| Seek to a specific time | [Enter a timestamp](doc/guides/playback.md#输入时间跳转). You have 4 seconds to undo a large seek |
| Open shared content | [Scan a QR code on Android](doc/guides/content.md#扫码打开分享内容) |
| Reduce repeated danmaku | [Enable merging](doc/guides/playback.md#弹幕合并与帧率) in playback settings or the player's danmaku panel |
| Adjust video buffering | [Choose a video cache policy](doc/guides/playback.md#视频缓存) in playback settings |
| Hide blocked authors | [Set up blacklist and collaboration author filtering](doc/guides/content.md#黑名单屏蔽) under account and privacy settings |
| Filter comments by level | [Set the minimum commenter level](doc/guides/content.md#评论等级过滤) under content filtering, then refresh the comments |
| Back up or move devices | [Export and restore accounts and settings](doc/guides/data-security.md#导入与导出) from About |

When an action's result is uncertain, refresh the relevant page to check before retrying.

## User guides

The [Chinese guide index](doc/README.md#使用指南) covers playback, QR codes, share cards, comments, stickers, WebDAV backups, and diagnostics.

## Screenshots

### Windows

<p align="center">
  <img src="assets/display/windows-multiwindow-showcase.png" alt="Windows multi-window playback" width="800">
  <br>
  <em>Windows multi-window playback</em>
</p>

<p align="center">
  <img src="assets/display/windows-live-player.jpg" alt="Windows live-stream player" width="800">
  <br>
  <em>Windows live-stream player</em>
</p>

<p align="center">
  <img src="assets/display/windows-bangumi.png" alt="Windows series page" width="800">
  <br>
  <em>Windows series page</em>
</p>

### Android

<p align="center">
  <img src="assets/display/android-playback-settings.jpg" alt="Android playback settings panel" width="800">
  <br>
  <img src="assets/display/android-home.jpg" alt="Android home page" width="230">
  <img src="assets/display/android-bangumi.jpg" alt="Android bangumi screen" width="230">
  <img src="assets/display/android-danmaku-filter-settings.jpg" alt="Android danmaku filtering and merging settings" width="230">
</p>

## Development and contributions

To build from source, start with the [build prerequisites](doc/development/build-and-test.md#环境). Use the [feature map](doc/development/features.md) to find source files and tests. The [developer documentation index](doc/README.md#开发) lists guides by task.

## Support the project

PiliAuroraNext is free and open source. You can optionally support development and maintenance through Alipay or WeChat Pay.

<p align="center">
  <img src="assets/sponsor/alipay.jpg" alt="Alipay payment QR code" width="240">
  <img src="assets/sponsor/wechat.png" alt="WeChat Pay payment QR code" width="240">
</p>

## Reporting issues

Open a [GitHub issue](https://github.com/wallpap/PiliAuroraNext/issues) with your operating system, device, app version, reproduction steps, and affected page. For playback issues, also include the video codec, quality, danmaku settings, and hardware-decoding state.

Copy log entries or export a diagnostic archive from Settings → Logs and diagnostics. For performance issues, turn on performance recording before reproducing the issue, then export and turn recording off. The app redacts recognized credentials. Check the result for personal information before posting it, and leave out raw logs and account backups.

## Disclaimer

PiliAuroraNext is an independently maintained community client and is not affiliated with or endorsed by Bilibili. It uses public APIs and does not provide cracked content. Please comply with Bilibili's terms of service and applicable laws. The Bilibili name, trademarks, and related content belong to their respective rights holders.

## Acknowledgments

- [PiliAurora](https://github.com/wallpap/PiliAurora): the original repository, preserving earlier development history and releases.
- [PiliPlus](https://github.com/bggRGjQaUbCoE/PiliPlus): PiliAurora builds on version 2.1.5.
- [PiliPalaX](https://github.com/orz12/PiliPalaX) and [PiliPala](https://github.com/guozhigq/pilipala): upstream projects in the PiliPlus lineage.
- [My-Responsitories](https://github.com/My-Responsitories) and everyone who has contributed to the upstream projects and PiliAuroraNext.
- The authors and maintainers of Flutter, media_kit, Dio, and other open-source dependencies.

Upstream source files retain their original copyright and license notices. Sources, copyrights, and licenses for dependencies and ported components are listed in [third_party/README.md](third_party/README.md) and the corresponding component files.

## License

PiliAuroraNext is licensed under the [GNU General Public License v3.0](LICENSE). Third-party components retain their respective licenses.
