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

首次构建从[环境配置](development/build-and-test.md#环境)开始。准备好环境后，按下表定位代码和验证入口。协作流程见 [AGENTS.md](../AGENTS.md)。

| 任务 | 文档 |
| --- | --- |
| 定位功能、源码与测试入口 | [功能领域地图](development/features.md) |
| 理解模块、平台边界和术语 | [架构](development/architecture.md)、[架构图](diagrams/README.md) |
| 追踪启动、请求、播放、下载、消息 | [运行流程](development/runtime-flows.md) |
| 修改账号、状态、分页或异步结果 | [状态与异步结果](development/state-management.md)、[账号拦截器](../lib/features/account/data/account_manager/README.md) |
| 修改播放状态、原生输出与释放 | [播放状态模型](development/playback-model.md)、[Windows 视频输出](maintenance/windows-video-output.md) |
| 修改播放器控件、手势、选集或截图 | [播放器展示模块](../lib/plugin/pl_player/view/README.md) |
| 修改图片加载、交互预览与资源释放 | [图片模块](../lib/common/widgets/image/README.md)、[图片测试契约](../test/common/widgets/image/CONTRACTS.md) |
| 核对设置的生效时机 | [设置行为](development/settings-behavior.md) |
| 修改桌面标题栏与提示浮层 | [桌面窗口与标题栏](development/architecture.md#桌面窗口与标题栏) |
| 修改下载、离线列表或任务生命周期 | [下载模块](../lib/features/download/README.md) |
| 修改共享账号资料、个人中心或无痕角色 | [账号模块](../lib/features/account/README.md) |
| 修改首页推荐、视口补位、作者过滤或推荐偏好 | [内容发现模块](../lib/features/content_discovery/README.md) |
| 修改动态列表、空间管理、互动名单、话题、小站、表情或发布选择/编辑 | [社区模块](../lib/features/community/README.md) |
| 修改订阅列表、合集详情或失效清理 | [订阅模块](../lib/features/subscriptions/README.md) |
| 修改消息、私信、未读或分享 | [消息模块](../lib/services/messaging/README.md) |
| 运行检查、构建或制作发布包 | [构建与测试](development/build-and-test.md)、[测试目录](../test/README.md)、[工具入口](../tool/README.md) |
| 查阅日志字段、窗口去重与导出规则 | [诊断模块](../lib/services/diagnostics/README.md#应用与播放日志) |
| 核对默认引擎、缓存与资源策略 | [默认构建与策略](development/build-defaults.md) |
| 更新依赖或定制引擎 | [第三方依赖](../third_party/README.md)、[引擎差异](development/engine-patches/README.md)、[引擎工具](../tool/engine/README.md) |
| 排查设备、性能与内存问题 | [维护与排障](maintenance/troubleshooting.md)、[探针](../tool/probes/README.md)、[实验](../tool/experiments/README.md) |

## 维护与历史

- 查旧故障的现象和复用方法，见[历史排障经验](diagnostic-notes/README.md)。还原原始材料按[实验资料归档](../tool/experiments/README.md#实验资料归档)操作。
- 查本地定制包的来源、许可证和修订，见[第三方依赖](../third_party/README.md)与各包的 `UPSTREAM.md`。

## 维护文档

应用行为变化时，更新说明该行为的原文。用户指南写操作入口、生效时机和失败后的处理。开发文档写模块边界、设计原因、源码入口和验证方法。模块契约随源码维护，协作入口按任务链接相关文档。

版本、默认值、依赖清单和 CI 选中文件以配置或脚本为准。具体用例链接测试源码，许可证、上游来源和兼容性要求随对应组件维护。

迁移计划、进度、设计草稿和单次验证报告放在 Git 忽略的 `doc/dev/`。原始日志和可再生产物放在 `build/`。能复用的结论写入对应的行为约束或排障步骤，并标明适用范围。

公开导航链接 Git 跟踪的资料。移动页面或改标题时，更新仓库内引用，检查相对链接和锚点，并保留仍需兼容的旧入口。
