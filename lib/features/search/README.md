# 搜索

`application/search_home.dart` 持有联想、热搜、推荐和历史。页面持有输入、焦点及导航。编辑输入立即清空旧联想，防抖只延后新请求。普通输入展示可提交的当前词、匹配历史及去重联想。带有效标题规则的输入展示当前词与匹配历史。提交后可在结果页切换分类。`data/search_local_store.dart` 保留既有 Hive 键和历史格式。

搜索框的 [UID 跳转入口](../../pages/search/view.dart)直接监听文本控制器。清空输入或关闭联想时，查询先取消防抖并使在途结果失效，列表有内容时才发布清空结果。键入和清空的页面回归见 [`controller_test.dart`](../../../test/pages/search/controller_test.dart)。

首页壳通过 `application/search_hint.dart` 消费默认搜索词。关闭偏好立即清空展示并撤销在途结果，离开首页释放偏好订阅。

`application/search_results.dart` 按页面实例、已提交关键词和筛选隔离查询；推荐账号决定凭据，主账号决定屏蔽规则。`application/scoped_search.dart` 按同一原则分别从主账号读取空间、从推荐账号读取直播。数据层适配 HTTP/gRPC，空间投稿卡片不消费生成协议。验证由应用层固定账号并校验查询归属，展示层打开原验证窗口并交付提示。

综合和视频的默认排序在每个服务端分页内优先显示标题完整命中，其次是标签或简介完整命中、标题部分命中、其余视频。部分命中的标题含有按词边界匹配的检索词时，覆盖更多检索词的结果优先。同档保留原顺序，追加分页时保留已显示页的位置。年份、版本号和英文词按词边界匹配，中文沿用标题内的子串匹配。显式排序、数字及 AV/BV 查询沿用服务端顺序。[Web 搜索响应记录](https://gitea.s1f.ren/shiran/bilibili-API-collect/src/commit/adb8a54363a410d82d7888ed3794d8183c182baf/docs/search/search_response.md) · [OpenSearch 二阶段重排](https://docs.opensearch.org/latest/query-dsl/rescore/)

BiliSearch Fixer 在官方 Android 客户端分别处理词面相关性和广告卡。Web 视频分组中明确标记为 `picture_ad_<数字>` 或 `video_ad_<数字>` 的卡片在解析时跳过。原始页长保留用于判断后续是否有页。[BiliSearch Fixer](https://github.com/xiaoancute/bili-search-fixer)

`titleOnly` 由客户端对视频标题匹配全部检索词。分页使用原始响应的页码和总数，开启后单次最多读取五页。连续五页无可显示条目时，保留上游游标供手动继续。综合结果的用户、番剧、活动和赛事仍由综合接口提供。

`SearchExpression` 提取引号短语和排除词，原表达式保留在查询快照、历史和结果页。各分类发给服务端的关键词只包含正向检索词，综合和视频在本地使用标题规则，复用标题筛选的补页预算和继续入口。

[`SearchResultPage`](../../pages/search_result/view.dart) 接收分类面板回传的计数，只在标签文案变化时刷新分类栏。超过 99 的计数都显示为 `99+`，因此从 120 变成 125 不会刷新。计数变化不重建查询面板，也不发起新查询。

回归入口为 `test/pages/search/`、`test/pages/search_results/`、`test/pages/scoped_search/`、`test/http/search_response_test.dart` 和 `test/utils/gaia_validation_test.dart`。真实验证码与服务交互需目标设备验证。
