# Native Shell 预览

NSH 预览与 Flutter 应用可并存。应用标识为 `com.wallpap.piliauroranext.nshpreview`。当前预览覆盖启动、Rust 握手、原生视图与独立 Release 构建。Windows 首发目标为 Windows 11 25H2 x64，Android 为 API 33 及以上 arm64-v8a。Android 预览使用本地测试签名。

## 构建

在 Windows x64 开发机的仓库根目录运行。准备 PowerShell 7 和 rustup。Windows 还需要 Visual Studio 的 C++ 工作负载、Windows SDK 及 7-Zip，已有 LLVM 21.1.8 可通过 `-LlvmBin` 指定。Android 使用 JDK 17、Android SDK 37 和 NDK `28.2.13676358`。`ANDROID_HOME` 指向该 SDK。

```powershell
pwsh -NoProfile -File tool/nsh/build.ps1 -Platform windows
pwsh -NoProfile -File tool/nsh/build.ps1 -Platform android
pwsh -NoProfile -File tool/nsh/smoke.ps1 -Platform windows
pwsh -NoProfile -File tool/nsh/smoke.ps1 -Platform android -Serial <adb-serial>
```

输出在 `build/nsh/preview/windows/` 和 `build/nsh/preview/android/`。CLI 与 Android AAR 固定为 NSH `v0.8.1`，下载时校验发布资产摘要。Rust 工具链固定在 [rust-toolchain.toml](native/rust-toolchain.toml)，Rust 和 Android 分别使用 [Cargo.lock](native/Cargo.lock) 与 [gradle.lockfile](android/app/gradle.lockfile)。改动 Android 依赖后用原构建命令加 `-WriteDependencyLocks` 更新锁文件。TSX 检查入口为 `build/nsh/tools/v0.8.1/nsh/bin/nsh.exe check nsh/ui`。

## 迁移夹具

需要含 `libx264`、`drawtext` 的 FFmpeg 与 `ffprobe`。下面生成带画面时间码的 36 秒分离 H.264 和 AAC 样片。`--timestamp-font` 接受本地 TTF，也可省略以生成无时间码样片。每份 `fixture.json` 记录输入规格、时长、工具版本和 SHA-256。将 `--profile` 改为 `4k60` 可生成另一档样片。

```powershell
python tool/nsh/prepare_fixtures.py --profile 1080p30 --timestamp-font "$env:WINDIR/Fonts/consola.ttf"
fvm flutter test --no-pub tool/nsh/export_data_fixtures_test.dart
```

Flutter 夹具导出将合成账号、设置、下载目录和 DASH/弹幕协议样本写入 `build/nsh/fixtures/data/`，并用现版读取路径验证。

### 依赖来源

Native Shell `v0.8.1`（`98b97b1cca7ee1a316e22747458d11c112b44c47`）采用 Apache-2.0。详见 [Native Shell](https://github.com/longbridge/nsh/tree/v0.8.1)。
