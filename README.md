<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/images/logo/logo_chibi_dark.png">
    <img src="assets/images/logo/logo_chibi.png" alt="PiliAuroraNext 应用图标" width="128" height="128">
  </picture>
</p>

# PiliAuroraNext

[简体中文](README.md) · [English](README.en.md)

[![License](https://img.shields.io/github/license/wallpap/PiliAuroraNext)](LICENSE)

PiliAuroraNext 是面向 Android 和 Windows x64 的 Bilibili 第三方客户端，在 [PiliAurora](https://github.com/wallpap/PiliAurora) 的基础上继续迭代，源自 [PiliPlus 2.1.5](https://github.com/bggRGjQaUbCoE/PiliPlus/tree/2.1.5)，使用 Flutter 开发。支持视频、番剧、直播、动态、私信和离线下载，提供 Windows 独立播放窗口、弹幕合并与内容过滤。

[下载安装](https://github.com/wallpap/PiliAuroraNext/releases/latest) · [使用指南](doc/README.md#使用指南) · [问题反馈](https://github.com/wallpap/PiliAuroraNext/issues)

## 仓库迁移说明

本项目由 [PiliAurora](https://github.com/wallpap/PiliAurora) 迁移至 [PiliAuroraNext](https://github.com/wallpap/PiliAuroraNext)。原仓库计划设为只读归档，保留既有源码、提交记录和已发布版本；后续开发、问题反馈、Pull Request 和版本发布统一在新仓库进行。

新仓库以迁移时的源码快照建立独立提交历史，原提交历史留存于原仓库。现有功能和定制依赖的修改继续保留，本地定制包统一从 `+piliauroranext.1` 开始计数，详见[依赖维护说明](third_party/README.md#版本与来源)。原有版权、许可证及上游来源说明继续保留。

新仓库从 `1.0.0` 独立编号，版本记录见[更新日志](CHANGELOG.md)。

## 适配平台与下载

打开 [GitHub Releases](https://github.com/wallpap/PiliAuroraNext/releases/latest)，按设备和文件名末尾选择安装包。

| 设备 | 文件名末尾 |
| --- | --- |
| Android ARM64，常见的新款手机和平板 | `arm64-v8a.apk` |
| Android 32 位 ARM 设备 | `armeabi-v7a.apk` |
| Android x86_64 设备或对应模拟器 | `x86_64.apk` |
| Windows x64，需要安装和快捷方式 | `x64_setup.exe` |
| Windows x64，免安装 | `x64_portable.zip` |

使用 Windows 便携版时，先完整解压 ZIP，再启动 `PiliAuroraNext.exe`。

在应用内选择“检查更新”，发现正式版更新后，点击下载按钮在浏览器中下载安装包。预发布版本可在 Releases 页面手动下载。

更新 Windows 安装版前，退出主窗口和独立播放窗口，再安装到原目录。更新便携版时，将 ZIP 完整解压到新目录。账号和设置仍保存在 [Windows 用户数据目录](doc/guides/data-security.md#本机数据)。启动后在“关于”核对版本。任务栏固定项若仍指向旧目录，从新版窗口重新固定。

PiliAuroraNext 可以与 PiliPlus 并存。两款应用使用各自的应用标识和数据目录，分别保存账号、设置、缓存和离线文件。

## 可以做什么

| 用途 | 功能 |
| --- | --- |
| 浏览内容 | 推荐、热门、排行榜、搜索、视频、番剧、专栏、音频、直播、动态、个人空间和小站 |
| 看视频与直播 | 清晰度、音质、倍速、字幕、分集、续播、硬件解码、超分辨率、动态截图及直播线路选择 |
| Windows 多窗口 | 将视频或直播弹出为独立小窗，主窗口继续浏览；支持置顶、缩放、排列与各窗口音量 |
| 调整弹幕 | 屏蔽和点赞、合并相同或相似内容、按重复数放大字号，以及调整轨道间距和高能进度条颜色。Windows 跟随屏幕，Android 可选跟随屏幕或 60/90/120 FPS |
| 互动与分享 | 发布动态、评论、关注、查看粉丝与通知、收发文字与图片私信。支持直播表情和表情包管理、生成视频分享卡片，以及 Android 扫码打开站内分享 |
| 管理内容 | 多账号、收藏夹、历史、稍后再看、番剧订阅、离线下载与下载音质选择 |
| 内容过滤 | 黑名单和合作作者屏蔽、按用户名或内容屏蔽评论、最低评论等级、空降助手 |
| 设置与备份 | 自定义主题调色、账号与设置导入导出、WebDAV 设置备份 |
| 其他播放与网页功能 | DLNA 投屏、Android 系统画中画和内置网页 |

功能受 Bilibili 接口、账号权限、平台和具体媒体资源影响。性能随设备、驱动、编码、清晰度、弹幕设置和窗口数量变化。

## 常用设置与操作

| 想要的效果 | 操作指南 |
| --- | --- |
| 收紧视频搜索结果 | [使用标题短语、排除词和仅匹配标题](doc/guides/content.md#收紧视频搜索结果) |
| 一边看一边浏览 | [在 Windows 弹出独立播放窗口](doc/guides/playback.md#windows-播放窗口) |
| 跳到某个播放时间 | [输入时间](doc/guides/playback.md#输入时间跳转)。大幅跳转后可在 4 秒内撤销 |
| 打开别人分享的内容 | [在 Android 扫描二维码](doc/guides/content.md#扫码打开分享内容) |
| 减少重复弹幕 | [开启弹幕合并](doc/guides/playback.md#弹幕合并与帧率) |
| 调整视频预读 | [选择视频缓存策略](doc/guides/playback.md#视频缓存) |
| 屏蔽不想看的作者 | [设置黑名单和合作作者检查](doc/guides/content.md#黑名单屏蔽) |
| 按等级过滤评论 | [设置最低评论用户等级](doc/guides/content.md#评论等级过滤) |
| 备份或换设备 | [导出与恢复账号和设置](doc/guides/data-security.md#导入与导出) |

保存、发送或修改资料时，如果提示“结果待确认”，先刷新对应页面核对结果，再决定是否重试。

## 使用指南

在[使用指南索引](doc/README.md#使用指南)中查找扫码、分享卡片、评论与表情包、WebDAV 备份和诊断记录等操作。

## 界面预览

### Windows

<p align="center">
  <img src="assets/display/windows-multiwindow-showcase.png" alt="Windows 多窗口播放" width="800">
  <br>
  <em>Windows 多窗口播放</em>
</p>

<p align="center">
  <img src="assets/display/windows-live-player.jpg" alt="Windows 直播界面" width="800">
  <br>
  <em>Windows 直播界面</em>
</p>

<p align="center">
  <img src="assets/display/windows-bangumi.png" alt="Windows 番剧简介" width="800">
  <br>
  <em>Windows 番剧界面</em>
</p>

### Android

<p align="center">
  <img src="assets/display/android-playback-settings.jpg" alt="Android 播放器设置面板" width="800">
  <br>
  <img src="assets/display/android-home.jpg" alt="Android 主页" width="230">
  <img src="assets/display/android-bangumi.jpg" alt="Android 番剧界面" width="230">
  <img src="assets/display/android-danmaku-filter-settings.jpg" alt="Android 弹幕屏蔽与合并设置" width="230">
</p>

## 开发与贡献

从源码构建先查[构建与测试](doc/development/build-and-test.md#环境)。修改功能时，用[功能领域地图](doc/development/features.md)定位代码和测试。按开发任务查阅其余资料，见[开发文档索引](doc/README.md#开发)。

## 赞助支持

PiliAuroraNext 免费开源。你可以自愿通过支付宝或微信支付支持开发与维护。

<p align="center">
  <img src="assets/sponsor/alipay.jpg" alt="支付宝收款码" width="240">
  <img src="assets/sponsor/wechat.png" alt="微信支付收款码" width="240">
</p>

## 问题反馈

请在 [GitHub Issues](https://github.com/wallpap/PiliAuroraNext/issues) 提交问题，并附上系统、设备、应用版本、复现步骤和相关页面。播放问题请补充视频编码、清晰度、弹幕设置和硬件解码状态。

需要附日志时，请从“设置 → 日志与诊断”复制记录或导出诊断包。[分享诊断记录](doc/guides/data-security.md#分享诊断记录)说明了如何采集性能数据，以及公开前要检查哪些内容。

## 声明

PiliAuroraNext 是社区独立维护的第三方客户端，与 Bilibili 官方无隶属关系，也未获得其背书。项目使用公开接口，不提供破解内容。使用时请遵守 Bilibili 服务条款及适用法律。Bilibili 名称、商标及相关内容归其权利人所有。

## 致谢

- [PiliAurora](https://github.com/wallpap/PiliAurora)：本项目迁移前的仓库，保留此前的开发历史与发布记录。
- [PiliPlus](https://github.com/bggRGjQaUbCoE/PiliPlus)：PiliAurora 基于其 2.1.5 版本继续开发。
- [PiliPalaX](https://github.com/orz12/PiliPalaX) 与 [PiliPala](https://github.com/guozhigq/pilipala)：PiliPlus 的上游项目及历史来源。
- [My-Responsitories](https://github.com/My-Responsitories) 及所有为上游项目和 PiliAuroraNext 作出贡献的开发者。
- Flutter、media_kit、Dio 及其他开源依赖的作者和维护者。

上游源码保留原有版权与许可声明。依赖和移植组件的来源、版权与许可证见 [`third_party/README.md`](third_party/README.md) 及对应组件文件。

## 许可证

本项目采用 [GNU General Public License v3.0](LICENSE)。第三方组件遵循各自的许可证。
