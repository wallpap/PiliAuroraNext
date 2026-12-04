# 项目协作

## 开始工作

1. 查看 `git status --short`、`git diff` 和 `git diff --cached`，保留已有改动。
2. 从[功能领域地图](doc/development/features.md)或[路由表](lib/router/app_pages.dart)定位入口，沿调用链阅读源码和测试。按现有模块边界做最小修改。
3. 用 `fvm` 调用固定版本的 Flutter 和 Dart，用 `tool/build.ps1` 构建。按[构建与测试](doc/development/build-and-test.md#静态检查与测试)选择验证命令。
4. 交付时列出改动、实际验证结果和未验证范围。

## 按改动查阅

- 消息、私信、未读角标或私信分享先读[消息模块](lib/services/messaging/README.md)，核对账号 Session、订阅和租约的释放及异步结果。
- 状态、分页或账号切换先读[状态与异步结果](doc/development/state-management.md)，核对所有权、迟到响应和释放。
- 播放会话或原生输出先读[播放状态模型](doc/development/playback-model.md)和[播放统一架构](doc/development/architecture.md#播放统一架构)，分别核对 Android、Windows 路径。
- 弹幕合并或帧率改动先查[弹幕合并与调度](doc/development/features.md#弹幕合并与调度)。设备问题按[维护与排障](doc/maintenance/troubleshooting.md)采集，GPU、MediaCodec 和显示行为在目标设备验证。
- 信息流屏蔽或合作作者检查先读[首页与内容发现](doc/development/features.md#首页与内容发现)。
- 构建、引擎或默认策略先查[默认构建与策略](doc/development/build-defaults.md)。处理实验材料时按[实验资料归档](tool/experiments/README.md#实验资料归档)更新索引。
- 依赖改动先核对 `pubspec.yaml` 中的依赖和 `dependency_overrides`，再检查 `pubspec.lock`，按[第三方依赖说明](third_party/README.md)同步来源及许可证登记。
- protobuf 或 JNI 改动先更新源定义或生成脚本，再按[协议产物](lib/generated/README.md#生成与检查)或 [JNI 生成流程](doc/development/build-and-test.md#生成-android-jni-bindings)更新产物。
- 文档改动按[维护文档](doc/README.md#维护文档)核对事实来源、归档位置和链接。
