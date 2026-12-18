# 项目文档

按设备选择安装包和更新方式，见[适配平台与下载](../README.md#适配平台与下载)或 [English README](../README.en.md#supported-platforms-and-downloads)。各版本的改动见[更新日志](../CHANGELOG.md)。详细指南以中文提供。

## 使用指南

| 任务 | 文档 |
| --- | --- |
| 跳转到指定时间、弹出独立窗口、调整音量或缓存、配置弹幕或空降助手 | [播放与弹幕](guides/playback.md) |
| 生成视频分享卡片、用 Android 扫码打开分享内容 | [生成分享卡片](guides/playback.md#视频分享卡片)、[扫码打开分享](guides/content.md#扫码打开分享内容) |
| 设置黑名单或评论过滤、操作评论、点赞弹幕、管理表情包 | [内容过滤与互动](guides/content.md) |
| 导出、恢复或迁移账号与设置，配置 WebDAV，查找本机数据 | [账号与设置备份](guides/data-security.md) |
| 查找、复制或分享诊断记录 | [分享诊断记录](guides/data-security.md#分享诊断记录) |
| 提交问题或性能记录 | [问题反馈](../README.md#问题反馈) |

## 开发

先按目标选择源码入口。具体行为查调用链和测试，版本与默认值查配置及构建脚本。协作约定见 [AGENTS.md](../AGENTS.md)。

| 任务 | 入口 |
| --- | --- |
| Flutter 页面与业务 | [路由表](../lib/router/app_pages.dart) · [功能与测试地图](development/features.md) · [设置行为](development/settings-behavior.md) |
| Native Shell 预览 | [源码、构建与验证](../nsh/README.md) |
| 模块边界与生命周期 | [架构](development/architecture.md) · [架构图](diagrams/README.md) · [运行流程](development/runtime-flows.md) · [状态与异步结果](development/state-management.md) |
| 播放与原生输出 | [播放状态模型](development/playback-model.md) · [播放器控件](../lib/plugin/pl_player/view/README.md) · [Windows 输出](maintenance/windows-video-output.md) |
| 构建、测试与发布 | [环境与命令](development/build-and-test.md) · [测试](../test/README.md) · [工具](../tool/README.md) · [默认策略](development/build-defaults.md) |
| 引擎与依赖 | [引擎差异](development/engine-patches/README.md) · [引擎工具](../tool/engine/README.md) · [第三方登记](../third_party/README.md) |
| 排障与测量 | [复现步骤](maintenance/troubleshooting.md) · [诊断](../lib/services/diagnostics/README.md) · [探针](../tool/probes/README.md) · [实验](../tool/experiments/README.md) |

## 维护与历史

- 查旧故障的现象和复用方法，见[历史排障经验](diagnostic-notes/README.md)。还原原始材料按[实验资料归档](../tool/experiments/README.md#实验资料归档)操作。
- 查本地定制包的来源、许可证和修订，见[第三方依赖](../third_party/README.md)与各包的 `UPSTREAM.md`。

## 维护文档

- 用户指南保留操作入口、影响和失败处理；开发文档保留设计原因、约束、源码入口和验证方法。同一规则只维护一处。
- 不抄录易变的实现细节、参数表或测试数量。安全、许可、兼容性及升级回退要求随对应模块维护。
- 迁移计划、进度、草稿和单次报告如需保留，放在 Git 忽略的 `doc/dev/`；原始日志和可再生产物放在 `build/`。不将历史快照当作当前开发指令。
- 公开导航只链接 Git 跟踪的资料。移动页面或改标题时检查引用及锚点，保留必要的兼容入口。
