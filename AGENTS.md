# 项目协作

## 开始工作

1. 修改前检查工作区和暂存区，核对已暂存和未暂存的差异及未跟踪文件，保留已有改动。
2. 从功能领域地图定位源码和测试，从路由表追踪页面入口。沿调用链核对实现与测试，在现有模块边界内修改。参见[功能领域地图](doc/development/features.md)、[路由表](lib/router/app_pages.dart)和 [CodeGraph CLI](#codegraph-cli)。
3. 按改动范围选择并运行检查和测试。CodeGraph 返回的测试列表用于辅助选测，以项目的测试入口和平台要求为准。本地 Flutter 和 Dart 命令通过 `fvm` 执行。需要验证构建时，用 `tool/build.ps1` 指定目标平台。参见[静态检查与测试](doc/development/build-and-test.md#静态检查与测试)、[构建](doc/development/build-and-test.md#构建)。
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

## CodeGraph CLI

从仓库根目录运行下面的命令，文件路径均相对仓库根目录。用 `codegraph --version` 确认 CLI 可用，用 `codegraph status` 查看本地索引状态。根目录已有 `.codegraph/` 时，优先用 CodeGraph 追踪代码。首次建索引由用户决定，确认后运行 `codegraph init`。CLI 或索引不可用，或者索引覆盖不足时，直接检索仓库并核对源码。

下列示例都可以直接复制执行。用于其他任务时，把示例中的查询词、符号名或文件路径换成实际目标。符号指代码中的类、函数、方法等有名称的定义。

| 要做什么 | 可直接运行的示例 | 怎么读结果 |
| --- | --- | --- |
| 从主题或几个名称追踪流程 | `codegraph explore "bootstrapApplication StartupFailure" --max-files 3` | 查看相关源码和调用路径。多词查询加引号，`--max-files` 限制附带源码的文件数。 |
| 按名称查定义 | `codegraph query StartupFailure --kind class --limit 5` | 查看命中的定义、文件和行号。知道类型时用 `--kind` 筛选，用 `--limit` 限制条数。 |
| 查看某个定义及其关系 | `codegraph node StartupFailure --file lib/app/startup.dart` | 查看定义的位置、成员和调用关系。同名符号用 `--file` 指定定义所在文件。 |
| 查看文件片段 | `codegraph node --file lib/app/startup.dart --offset 30 --limit 30` | 省略符号名进入文件模式，从第 30 行起最多读取 30 行。 |
| 查谁调用这个函数 | `codegraph callers bootstrapApplication --file lib/app/bootstrap.dart` | 向上找调用入口，例如 `lib/main.dart`。 |
| 查这个函数调用谁 | `codegraph callees bootstrapApplication --file lib/app/bootstrap.dart` | 向下找函数内部调用的目标，也可能列出标有 `[references]` 的非调用引用。 |
| 修改前查影响范围 | `codegraph impact StartupFailure --file lib/app/startup.dart --depth 1` | 查看与该定义相连的受影响符号，`--depth` 控制沿依赖关系追踪的层数。 |
| 修改后查候选测试 | `codegraph affected lib/app/startup.dart lib/app/startup_failure.dart --filter "*_test.dart" --quiet` | 可传多个改过的源文件，用空格分隔。过滤 Dart 测试后，每行输出一个候选路径，例如 `test/app/startup_test.dart`。按项目验证要求选测并实际运行。 |
| 为任务汇集上下文 | `codegraph context "bootstrapApplication StartupFailure"` | 获取可供脚本或交接使用的符号、关系和代码片段。交互式追踪调用链优先用 `explore`。 |

结果缺失时，先核对符号名、定义路径和当前源码，再用 `codegraph status` 检查索引。已建索引需要更新时运行 `codegraph sync`，然后重跑查询。需要追踪已被索引的跨进程关系时，为 `affected` 加 `--cross-tier`。更多参数用 `codegraph <子命令> --help` 查看，例如 `codegraph affected --help`。
