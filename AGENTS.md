# 项目协作

## 开始工作

1. 修改前检查工作区和暂存区，核对已暂存和未暂存的差异及未跟踪文件，保留已有改动。
2. 涉及代码时，先用 CodeGraph 定位定义和调用链，再沿命中路径核对具体实现与测试。结合功能领域地图和路由表确认页面入口，在现有模块边界内修改。参见 [CodeGraph CLI](#codegraph-cli)、[功能领域地图](doc/development/features.md)和[路由表](lib/router/app_pages.dart)。
3. 按改动范围选择并运行检查和测试。本地 Flutter 和 Dart 命令通过 `fvm` 执行。需要验证构建时，用 `tool/build.ps1` 指定目标平台。参见[静态检查与测试](doc/development/build-and-test.md#静态检查与测试)、[构建](doc/development/build-and-test.md#构建)。
4. 交付时列出改动、实际执行的验证命令及结果，以及仍需验证的范围。

## 按改动查阅

- 消息、私信、未读角标或私信分享先读[消息模块](lib/services/messaging/README.md)，核对账号 Session、订阅和租约的释放及异步结果。
- 状态、分页或账号切换先读[状态与异步结果](doc/development/state-management.md)，核对所有权、迟到响应和释放。
- 播放会话或原生输出先读[播放状态模型](doc/development/playback-model.md)和[播放统一架构](doc/development/architecture.md#播放统一架构)，分别核对 Android、Windows 路径。
- 弹幕合并或帧率改动先查[弹幕合并与调度](doc/development/features.md#弹幕合并与调度)。
- 设备问题按排障步骤采集证据，GPU、MediaCodec 和显示行为在目标设备验证。参见[复现和测量](doc/maintenance/troubleshooting.md#复现和测量)。
- 信息流屏蔽或合作作者检查先读[首页与内容发现](doc/development/features.md#首页与内容发现)。
- 构建、引擎或默认策略改动先查[默认构建与策略](doc/development/build-defaults.md)。
- 实验材料按[实验资料归档](tool/experiments/README.md#实验资料归档)更新索引。
- 依赖改动先核对 `pubspec.yaml` 中的依赖和 `dependency_overrides`，再检查 `pubspec.lock`，按[第三方依赖说明](third_party/README.md)同步来源及许可证登记。
- protobuf 或 JNI 改动先更新源定义或生成脚本，再按[协议产物](lib/generated/README.md#生成与检查)或 [JNI 生成流程](doc/development/build-and-test.md#生成-android-jni-bindings)更新产物。
- 文档改动按[维护文档](doc/README.md#维护文档)核对事实来源、归档位置和链接。