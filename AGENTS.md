# 项目协作

## 开始工作

1. 修改前检查 `git status -sb -uall`、`git diff` 和 `git diff --cached`，保留已有改动，只处理本次任务。
2. 改代码先用 CodeGraph 定位定义与调用链，再核对实现和相关测试。文档用于导航，实际行为以当前代码为准。
3. 运行与改动相关的检查和测试。交付时说明改了什么、实际执行的命令与结果、还有哪些未验证。

## 先分清目标

| 目标 | 入口 | 验证 |
| --- | --- | --- |
| Flutter | [路由表](lib/router/app_pages.dart) · [功能地图](doc/development/features.md) | Flutter 和 Dart 命令用 `fvm`；构建用 `tool/build.ps1` |
| Native Shell | [页面入口](nsh/ui/Vod.tsx) · [构建与测试](nsh/README.md) | `pwsh -File tool/nsh/check.ps1`；构建用 `tool/nsh/build.ps1 -Platform <平台>`，按需加 `-Smoke` |

NSH 复刻以 Flutter 的布局和交互为对照，优先复用已有自绘组件。本机如有 `doc/dev/nsh-migration-progress.md`，仅在整项完成或阶段变化时更新清单。

## 按需核对

- 账号、分页与消息：检查请求归属、迟到响应、订阅和资源释放。未经授权不使用真实账号执行写入。
- 播放与原生输出：分别核对 Android、Windows 路径。构建或冒烟通过不能替代目标设备验证。
- 依赖变更核对声明、覆盖项、锁文件和[许可证登记](third_party/README.md)。生成代码先改源定义或脚本，再重新生成。
- [文档](doc/README.md#维护文档)只保留必要的入口、约束和验证方法，不重复记录实现细节或单次测试结果。
