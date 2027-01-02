# Native Shell 预览

NSH 与 Flutter 可并存。功能、交互和默认值以当前源码与测试为准。请使用测试账号和合成数据；预览包的联网写入会影响真实账号。导出的账号文件按[敏感数据](../doc/guides/data-security.md)保管。

## 从哪里查

| 问题 | 入口 |
| --- | --- |
| 页面、导航与交互 | [App.tsx](ui/App.tsx) → [Vod.tsx](ui/Vod.tsx) → [页面、会话与同目录测试](ui/) |
| 请求、账号和下载 | [Rust 入口](native/contract/src/lib.rs)、[查询分发](native/contract/src/vod.rs)、[档案](native/contract/src/profile.rs)、[下载](native/contract/src/downloads.rs) |
| 播放与原生输出 | [控件](ui/Player.tsx)、[Windows 宿主](native/windows/src/)、[Android 宿主](android/app/src/main/java/com/wallpap/piliauroranext/nshpreview/) |
| 日志与诊断 | [筛选、采样与导出](ui/Diagnostics.tsx)、[本机记录](native/contract/src/profile/diagnostics.rs) |
| 对照 Flutter | [功能领域地图](../doc/development/features.md)、[路由表](../lib/router/app_pages.dart) |

## 构建

在 Windows x64 仓库根目录使用 PowerShell 7 和 rustup。Windows 需要 Visual Studio C++ 工具、Windows SDK 和 7-Zip；Android 需要 JDK、SDK 和 NDK。工具版本、路径和参数见[构建脚本](../tool/nsh/build.ps1)、[Rust 工具链](native/rust-toolchain.toml)和 [Android 配置](android/app/build.gradle.kts)。

普通预览输出到 `build/nsh/preview/<平台>/`。默认只构建；加 `-Smoke` 在构建成功后运行[启动验证](../tool/nsh/smoke.ps1)。Android 会覆盖安装并启动预览包，必须用 `adb devices` 确认测试设备并显式传入序列号。样片构建不接受 `-Smoke`。

```powershell
pwsh -File tool/nsh/build.ps1 -Platform windows -Smoke
pwsh -File tool/nsh/build.ps1 -Platform android -Smoke -Serial <adb-serial>
```

Android 默认构建 `arm64-v8a`。在 x86_64 模拟器上，构建、独立冒烟和样片测试命令均可加 `-AndroidAbi x86_64`，使用模拟器原生库。产物和报告写入各自输出目录的 `x86_64/` 子目录，不覆盖 ARM64 产物。

## 检查与测试

在「我的 → 设置 → 日志与诊断」中按需调整记录等级或开启进程采样。复现问题后停止采样，点「导出 JSON」。文件包含本机各账号的近期诊断记录和性能样本，界面筛选仅影响显示。分享前请检查文件内容。清除记录会停止采样，已导出的文件需单独管理。

[检查脚本](../tool/nsh/check.ps1)默认检查 UI 和 Rust 合同，任一步失败即停止。UI 与构建共用[锁定的工具链](../tool/nsh/toolchain.ps1)，首次使用会下载并校验 CLI，无需全局安装。仅检查 Rust 时不会下载 NSH。

```powershell
pwsh -File tool/nsh/check.ps1                 # UI 和 Rust 合同
pwsh -File tool/nsh/check.ps1 -Scope ui       # TSX 检查与测试
pwsh -File tool/nsh/check.ps1 -Scope contract # preview-contract 格式、Clippy 与测试
```

Windows 宿主测试依赖编译后的 UI 包。运行 `pwsh -File tool/nsh/build.ps1 -Platform windows -TestHost`，用同一份包测试宿主并构建预览程序。可加 `-Smoke` 验证启动。

### 对照 Flutter 验收交互

两端使用相同的视频、账号状态、窗口尺寸、字体缩放和导航模式。先比对首屏和展开后的截图，再用录屏核对手势、过渡与返回顺序。构建和启动冒烟不覆盖这些交互。

| 路径 | 需要核对的行为 |
| --- | --- |
| [视频详情](../lib/pages/video/detail_layout.dart) → [简介](ui/VideoIntro.tsx) | 分别在播放和暂停时上滑、回到顶部、切换简介和评论。检查分集横滑、作者空间返回、游客登录提示和相关推荐。简介不能直接修改黑名单。 |
| [评论](../lib/pages/video/reply/view.dart) → [楼中楼](ui/Comments.tsx) | 滚动后反向滑动，切换排序、下拉刷新、开关编辑器。检查草稿、表情、键盘、安全区和切换账号后的请求归属。 |
| [设置](../lib/pages/setting/view.dart) → [分类和搜索](ui/Settings.tsx) | 竖屏逐级返回，横屏检查分栏。搜索后分别清空、退出和打开子页返回，核对关键词与已选分类。 |
| 横屏适配 → 全屏 → 退出 | 分别测试系统锁定和自动旋转。横竖视频都要核对方向、首帧、暂停位置和系统栏，覆盖分屏、画中画和恢复前台。 |

## 样片播放

普通[冒烟测试](../tool/nsh/smoke.ps1)只检查启动和桥接，不能代替播放验证。准备 FFmpeg（含 libx264）和 ffprobe，再按平台运行：

```powershell
uv run --locked python tool/nsh/prepare_fixtures.py --profile 1080p30
$fixture = 'build/nsh/fixtures/1080p30'
pwsh -File tool/nsh/smoke.ps1 -Platform windows -PlaybackFixture $fixture -ExercisePlayback

pwsh -File tool/nsh/build.ps1 -Platform android -PlaybackFixture $fixture
pwsh -File tool/nsh/playback_android.ps1 -Serial <adb-serial> -ExerciseRotation
```

Android 旋转测试前先锁定设备当前方向。需要验证切源时，生成样片加 `--with-alternate`，重新构建 Android 样片包，并在播放测试命令中加 `-SourceSwitches 2`。含 `alternate/` 的样片包与普通样片包输出到不同目录。

准备好 1080p30 样片后，运行 `fvm flutter test --no-pub tool/nsh/export_data_fixtures_test.dart` 生成[合成迁移数据](../tool/nsh/export_data_fixtures_test.dart)。音画标记见[样片生成参数](../tool/nsh/prepare_fixtures.py)，窗口交接见 [Windows 离线探针](../tool/nsh/playback_offline_windows.ps1)。

## 依赖来源

[CLI](../tool/nsh/toolchain.ps1) 和 [Android AAR](../tool/nsh/build.ps1) 共用 NSH 发布版本，各自校验下载文件。[Windows 依赖](native/windows/Cargo.toml)和 [Cargo.lock](native/Cargo.lock) 需与该版本一致。更新 Gradle 管理的 Android 依赖时用构建参数 `-WriteDependencyLocks` 同步[锁文件](android/app/gradle.lockfile)。

Android 扫一扫通过系统 Camera2 和照片选择器取图，使用 Google Maven 的 `com.google.mlkit:barcode-scanning:17.3.0` 随包模型在本机识别二维码，适用 [ML Kit 服务条款](https://developers.google.com/ml-kit/terms)。

Native Shell 和 AndroidX Media3 采用 Apache-2.0，`libloading` 采用 ISC。Windows 构建默认下载并校验项目固定的 libmpv 归档，也可用 `-LibmpvDirectory` 指定经过校验的 DLL 所在目录。依赖清单与许可跟随 DLL 一并复制。各项目的来源、许可证与锁定信息分别见 [Native Shell](https://github.com/longbridge/nsh)、[AndroidX Media3](https://github.com/androidx/media)、[libloading](https://crates.io/crates/libloading) 和 [项目 libmpv 登记](../third_party/media_kit_libs_windows_video/UPSTREAM.md)。

网络访问范围见[应用清单](ui/nsh.json)，Android 原生调用见 [JNI 保留规则](android/app/proguard-rules.pro)。

专栏旧版 HTML 使用 [`html5ever`](https://crates.io/crates/html5ever) 的分词器，采用 MIT 或 Apache-2.0 双许可。点播、登录和备份的 Rust 依赖来自 crates.io，版本与摘要由 [Cargo.lock](native/Cargo.lock) 锁定。`ureq`、`url`、`md-5`、`serde`、`serde_json`、`jni`、`base64`、`windows`、`zeroize`、`regex` 和 `qrcode` 采用 MIT 或 Apache-2.0 双许可。`prost` 采用 Apache-2.0，`ring` 采用 Apache-2.0 和 ISC。
