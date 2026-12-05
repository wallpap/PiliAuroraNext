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

## CodeGraph CLI

从仓库根目录执行，使用仓库相对路径。

1. **检查索引。** 用 `codegraph status` 查看现有 `.codegraph/` 索引。索引有待同步变更时，运行 `codegraph sync` 后再查询。CLI 或索引不可用时用 `rg` 和源码继续定位。首次建索引由用户决定，确认后运行 `codegraph init`。
2. **先查定义和调用链。** 从功能名或入口出发，用 `codegraph explore "buildPanelContainer CommonPublishPage" --max-files 2` 找相关定义和调用。已知符号名时用 `query` 找定义，再用 `node` 查看定义源码，或用 `callers` 向上查入口、`callees` 向下查依赖。同名定义用 `--file` 指定定义文件。修改公共接口或共享实现前，用 `impact --depth 1` 查看直接影响，再按需加深。
3. **按命中路径核对源码。** 优先读取图返回的源码片段，并补读缺失的上下文。按文件和调用行号归并重复命中，检查 `[references]` 对应的实际用法。查询缺失时核对符号名、定义路径和索引状态。回调、Dart 方法引用等关系覆盖不足时，用 `rg` 补查，并结合源码确认调用方式。
4. **修改后查候选测试。** 同步索引后，把改动的源文件一起传给 `affected`。例如 `codegraph affected lib/pages/common/publish/common_publish_page.dart lib/pages/common/publish/publish_bottom_panel.dart --depth 1 --filter '*_test.dart' --quiet`。需要追踪间接调用时加深 `--depth`，需要追踪已索引的跨进程关系时加 `--cross-tier`。结合实际调用入口和目标平台选择并运行测试。

可用的 RTK 封装优先用于精简供阅读的输出，例如 `rtk git status --short --branch`、`rtk rg` 和 `rtk test fvm flutter test`。CodeGraph 文本查询用 `--max-files`、`--limit` 或 `--quiet` 等子命令支持的参数控制输出。供脚本解析的 JSON 和路径列表保留原始输出。RTK 压缩结果缺少核对所需的细节时，用 `rtk bypass <命令>` 查看完整输出。

查询和源码核对可以编排在同一批命令里。下面的 PowerShell 示例直接解析 CodeGraph 的 JSON，再用 `rtk rg` 查找实际用法。未安装 RTK 时直接用 `rg`。

```powershell
$callers = codegraph callers buildPanelContainer --file lib/pages/common/publish/common_publish_page.dart --json |
  ConvertFrom-Json
$paths = @($callers.callers | Select-Object -ExpandProperty filePath -Unique)
if ($paths.Count) {
  rtk rg -n -w -- buildPanelContainer $paths
}
```

用 `codegraph <子命令> --help` 查看参数。
