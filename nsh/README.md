# Native Shell 预览

NSH 预览与 Flutter 应用可并存。应用标识为 `com.wallpap.piliauroranext.nshpreview`。当前预览覆盖公开点播和本地分离音视频样片。Windows 首发目标为 Windows 11 25H2 x64，Android 为 API 33 及以上 arm64-v8a。Android 预览使用本地测试签名。

## 构建

在 Windows x64 开发机的仓库根目录运行。准备 PowerShell 7 和 rustup。Windows 还需要 Visual Studio 的 C++ 工作负载、Windows SDK 及 7-Zip，已有 LLVM 21.1.8 可通过 `-LlvmBin` 指定。Android 使用 JDK 17、Android SDK 37 和 NDK `28.2.13676358`。`ANDROID_HOME` 指向该 SDK。

```powershell
pwsh -NoProfile -File tool/nsh/build.ps1 -Platform windows
pwsh -NoProfile -File tool/nsh/build.ps1 -Platform android
pwsh -NoProfile -File tool/nsh/smoke.ps1 -Platform windows
pwsh -NoProfile -File tool/nsh/smoke.ps1 -Platform android -Serial <adb-serial>
```

输出在 `build/nsh/preview/windows/` 和 `build/nsh/preview/android/`。CLI 与 Android AAR 固定为 NSH `v0.8.1`，下载时校验发布资产摘要。Rust 工具链固定在 [rust-toolchain.toml](native/rust-toolchain.toml)，Rust 和 Android 分别使用 [Cargo.lock](native/Cargo.lock) 与 [gradle.lockfile](android/app/gradle.lockfile)。改动 Android 依赖后用原构建命令加 `-WriteDependencyLocks` 更新锁文件。TSX 检查入口为 `build/nsh/tools/v0.8.1/nsh/bin/nsh.exe check nsh/ui`。

## 公开点播

直接启动 Windows EXE 或 Android Release APK 进入推荐页。搜索框支持关键词、BV/av 号、视频长链接和 `b23.tv` 短链，长链接可用 `?p=` 指定分 P。Windows 还可传 `--open <视频链接或编号>`。详情页支持分 P、播放和暂停、拖动、全屏及错误重试。返回列表时释放播放器。

点播使用公开接口，DASH 选用最高 720p 的 H.264 和 AAC。视频与音频地址由原生端消费。弹幕默认关闭，启用后按媒体位置读取分段 Protobuf，在画面顶部显示固定文本。

## 样片播放

需要含 `libx264`、`drawtext` 的 FFmpeg 与 `ffprobe`。下面生成带画面时间码的 36 秒分离 H.264 和 AAC 样片。`--timestamp-font` 接受本地 TTF，也可省略以生成无时间码样片。每份 `fixture.json` 记录输入规格、时长、工具版本和 SHA-256。将 `--profile` 改为 `4k60` 可生成另一档样片。

```powershell
python tool/nsh/prepare_fixtures.py --profile 1080p30 --timestamp-font "$env:WINDIR/Fonts/consola.ttf"
fvm flutter test --no-pub tool/nsh/export_data_fixtures_test.dart
pwsh -NoProfile -File tool/nsh/build.ps1 -Platform windows
pwsh -NoProfile -File tool/nsh/smoke.ps1 -Platform windows -PlaybackFixture build/nsh/fixtures/1080p30 -ExercisePlayback

pwsh -NoProfile -File tool/nsh/build.ps1 -Platform android -PlaybackFixture build/nsh/fixtures/1080p30
pwsh -NoProfile -File tool/nsh/playback_android.ps1 -Serial <adb-serial> -Rounds 20 -ExerciseRotation
```

Windows 冒烟验证暂停首帧的 `Present` 回执、外部音轨、实际解码器和正常释放。`-ExercisePlayback` 在本地桌面会话中另行验证播放、暂停、前后跳转及全屏往返。交互查看可直接运行 `build/nsh/preview/windows/piliaurora-nsh-preview.exe --fixture build/nsh/fixtures/1080p30`。

Windows 预览默认使用 720p 交换链。`-FixtureOutput 1440p` 和 `-FixtureOutput 2160p` 可以分别验证 1440p 和 4K 渲染输出。直接启动 EXE 时使用 `--fixture-output 1440p` 或 `--fixture-output 2160p`。报告的 `outputSize` 记录交换链像素尺寸。可见画面的物理分辨率取决于窗口和显示器。

Android 样片 APK 和报告默认放在 `build/nsh/preview/android-playback/<profile>/`。使用 `-ReportDirectory` 可指定独立的报告目录。设备探针首轮验证跳转出帧，每轮等待返回后的播放器释放。`-ExerciseRotation` 要求测试设备已锁定屏幕旋转，执行时切到相邻方向并恢复，检查两次重建均保留暂停位置。测试 4K60 时，构建传 `-PlaybackFixture build/nsh/fixtures/4k60`，设备探针传 `-Profile 4k60`。

Flutter 夹具导出将合成账号、设置、下载目录和 DASH/弹幕协议样本写入 `build/nsh/fixtures/data/`，并用现版读取路径验证。这批数据用于后续导入及协议回归。

### 同会话切源

`--with-alternate` 在样片目录下生成 `alternate/`，带独立清单、不同的画面配色和 659 Hz 音轨。备用源固定为 1080p30，主源可用 `--profile 4k60` 验证分辨率和帧率往返。切换后从 0 ms 暂停出画，同一个播放器继续使用当前输出，旧加载代次的播放和跳转指令到期。Android 重建 Activity 时保存目标样片和位置，恢复后仍暂停。

```powershell
$fixture = 'build/nsh/fixtures/source-switch/1080p30'
python tool/nsh/prepare_fixtures.py --out build/nsh/fixtures/source-switch --with-alternate
pwsh -NoProfile -File tool/nsh/smoke.ps1 -Platform windows -PlaybackFixture $fixture -ExercisePlayback -SourceSwitches 20
pwsh -NoProfile -File tool/nsh/build.ps1 -Platform android -PlaybackFixture $fixture
pwsh -NoProfile -File tool/nsh/playback_android.ps1 -Serial <adb-serial> -SourceSwitches 5 -ExerciseRotation
```

Windows 报告为 `build/nsh/preview/windows/playback-source-switch.json`。Android 双源 APK 和同名报告放入 `build/nsh/preview/android-playback/<profile>-source-switch/`。探针记录每次原生开始装载到暂停双轨出画的耗时，另行核对播放器的创建和释放次数。传入 `-Profile 4k60` 可读取对应双源 APK。

### 音画同步样片

```powershell
python tool/nsh/prepare_fixtures.py --profile 1080p30 --out build/nsh/fixtures/av-sync --sync-markers
```

从媒体时间 2 秒起，右上方色块每隔 3 秒亮起 100 毫秒，AAC 轨在同一时刻发出 100 毫秒提示音。以同一设备录制屏幕和扬声器，记录摄像帧率和录制端的基准偏差，再按 `fixture.json` 中的标记逐一配对亮起与声音的第一帧。

### 实现边界

- 两端使用同一份 [TSX 控件](ui/Player.tsx) 和 Rust 握手版本。播放器按状态变更及播放中的 250 ms 间隔发布进度。Windows 和 Android 都在原生端完成解码、音频与呈现。
- Windows 由 [NSH 独立运行器](native/windows/src/main.rs) 管理单窗口，关闭后退出进程。[播放适配器](native/windows/src/fixture_player.rs) 在独立渲染线程将 libmpv 输出写入 D3D11 交换链，并把交换链挂到 NSH 的 DirectComposition 树。交换链在启动时按指定分辨率创建，DirectComposition 根据视频区域缩放。
- Windows 以 libmpv 的播放列表条目关联装载与失败事件，用文件级选项绑定双轨，检查选中的音频路径并提交新帧后启用控件。MPV 实例和交换链贯穿切换。
- Android [播放适配器](android/app/src/main/java/com/wallpap/piliauroranext/nshpreview/FixturePlayer.java) 以 Media3 合并两个 ProgressiveMediaSource，输出到 SurfaceView。按媒体代次和当前 Surface 处理出帧事件。Activity 进入后台时暂停，组件销毁时清除 SurfaceView、进度任务并释放 ExoPlayer。

### 依赖来源

Native Shell `v0.8.1`（`98b97b1cca7ee1a316e22747458d11c112b44c47`）和 AndroidX Media3 `1.11.0` 采用 Apache-2.0。Windows 的 `libloading` 固定为 `0.8.9`，采用 ISC。Windows 构建默认下载并校验项目固定的 libmpv 归档，也可用 `-LibmpvDirectory` 指定经过校验的 DLL 所在目录。依赖清单与许可跟随 DLL 一并复制。各项目的来源、许可证与锁定信息分别见 [Native Shell](https://github.com/longbridge/nsh/tree/v0.8.1)、[AndroidX Media3](https://github.com/androidx/media)、[libloading](https://crates.io/crates/libloading) 和 [项目 libmpv 登记](../third_party/media_kit_libs_windows_video/UPSTREAM.md)。

点播的 Rust 依赖来自 crates.io，版本与摘要由 [Cargo.lock](native/Cargo.lock) 锁定。`ureq`、`url`、`md-5`、`serde`、`serde_json` 和 `jni` 采用 MIT 或 Apache-2.0 双许可，`prost` 采用 Apache-2.0。
