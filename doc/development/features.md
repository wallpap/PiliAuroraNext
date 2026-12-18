# 功能领域地图

Flutter 从[路由表](../../lib/router/app_pages.dart)沿页面 import 查实现和测试。下表页面相对 `lib/pages/`，API 相对 `lib/http/`。Native Shell 使用[独立入口](../../nsh/README.md#从哪里查)，不要套用 Flutter 的调用链。

## 代码与测试入口

| 领域 | 页面 | API/服务/模型 | 回归入口 |
| --- | --- | --- | --- |
| 主导航与角标 | `main/`、`home/`、`mine/` | `lib/features/app_shell/`、`lib/services/settings/navigation_preferences.dart` | `test/pages/main/` |
| 首页、热门、排行、PGC 索引 | `home/`、`hot/`、`rank/`、`popular_*`、`pgc_index/` | [内容发现模块](../../lib/features/content_discovery/README.md) | `test/features/content_discovery/`、`test/pages/member_feed/` |
| 搜索 | `search*`、`member_search/`、`live_search/` | [搜索模块](../../lib/features/search/README.md) | `test/pages/search/`、`test/pages/search_results/`、`test/pages/scoped_search/` |
| 视频、文章、番剧、音频 | `video/`、`article/`、`article_list/`、`pgc/`、`audio/`、`music/` | `video.dart`、`pgc.dart`、`music.dart`、`reply.dart`；文章合集归社区 `application/article_collection.dart` | `test/pages/video/`、`test/pages/article/`、`test/pages/pgc/`、`test/pages/audio/` |
| 播放器与原生输出 | 页面通过 `PlaybackOwner` 提交计划及命令 | `lib/plugin/pl_player/playback/`；`playback_contracts.dart`、`playback_session.dart`、`native_playback_runtime.dart` | `test/plugin/pl_player/`、`tool/probes/playback/` |
| 弹幕与评论 | `danmaku/`、`danmaku_block/`、`main_reply/`、`my_reply/`、`video/reply/` | `danmaku.dart`；[评论模块](../../lib/features/community/README.md#评论) | `test/pages/danmaku/`、`test/pages/danmaku_block/`、`test/pages/community/` |
| 表情包 | `emote/`、`live_emote/`；管理在 `emote/manage.dart`、`preview.dart` | [社区模块](../../lib/features/community/README.md)；评论包、直播包与最近历史 | `test/pages/emote/`、`test/pages/live_emote/`、`test/pages/community/` |
| 直播 | `live/`、`live_room/`、`live_follow/`、`live_search/`、`live_dm_block/` | `live.dart`；`lib/services/live_stream/` | `test/pages/live/`、`test/pages/live_room/`、`test/pages/live_follow/` |
| 账号、登录、会员 | `login/`、`login_devices/`、`log_table/`、`member/`、`member_profile/` | `login.dart`、`member.dart`、`member_profile.dart`、`user.dart`；[账号模块](../../lib/features/account/README.md) | `test/pages/login/`、`test/pages/account_queries/`、`test/pages/member_profile/`、`test/features/account/`、`test/utils/accounts/` |
| 动态、小站、投票与预约 | `dynamics/`、`dynamics_tab/`、`bubble/`、`dynamics_create_vote/`、`dynamics_create_reserve/` | [社区模块](../../lib/features/community/README.md)；作者/分类查询、发布失效与独立编辑草稿 | `test/features/community/`、`test/pages/dynamics/`、`test/pages/bubble/` |
| 个人空间 | `member/`、`member_contribute/`、`member_video/`、`member_video_web/`、`member_favorite/` | [个人空间模块](../../lib/features/member_space/README.md)；空间主查询、投稿和收藏 | `test/pages/member/`、`test/pages/member_favorite/`、`test/pages/member_pgc/` |
| 空间动态与互动名单 | `member_dynamics/`、`dynamics_detail/`、`common/dyn/like_list/`、`common/dyn/repost_list/` | [社区模块](../../lib/features/community/README.md#动态)；空间查询、共享删除/置顶、惰性名单与计数 | `test/pages/dynamics/management_results_test.dart`、`test/features/community/dynamic_activity_test.dart` |
| 话题浏览与发布选择 | `dynamics_topic/`、`dynamics_topic_rcmd/`、`dynamics_select_topic/`、`dynamics_mention/` | [话题与发布选择](../../lib/features/community/README.md#话题与发布选择)；话题头部、内容分页与选择查询 | `test/features/community/topic_queries_test.dart`、`test/features/community/topic_repository_test.dart`、`test/pages/dynamics/topic_interactions_test.dart` |
| 关注、粉丝与直播关注 | `follow/`、`follow_type/`、`follow_search/`、`follow_tag_sort/`、`live_follow/` | [关注模块](../../lib/features/following/README.md) | `test/pages/follow/`、`test/pages/follow_type/`、`test/pages/live_follow/` |
| 消息、私信、分享 | `msg_feed_top/`、`whisper*`、`share/` | [消息模块](../../lib/services/messaging/README.md)；`msg.dart`、`lib/grpc/im.dart` | `test/services/messaging/` |
| 收藏管理 | `lib/features/favorites/presentation/` | [收藏模块](../../lib/features/favorites/README.md)；账号查询、收藏夹与视频收藏写入 | `test/features/favorites/` |
| 订阅 | `lib/features/subscriptions/presentation/` | [订阅模块](../../lib/features/subscriptions/README.md)；主账号列表、合集详情、取消和失效清理 | `test/features/subscriptions/` |
| 观看历史 | `lib/features/history/presentation/` | [历史模块](../../lib/features/history/README.md)；历史账号角色与游标分页 | `test/features/history/` |
| 稍后再看 | `lib/features/watch_later/presentation/` | [稍后再看模块](../../lib/features/watch_later/README.md)；共享 [内容管理共享实现](../../lib/features/content_library/README.md) | `test/features/watch_later/` |
| 下载与离线 | `lib/features/download/presentation/` | [下载模块](../../lib/features/download/README.md)；`data/`、`domain/`、`application/`；路径在 `lib/app/app_paths.dart` | `test/services/download/`、`test/features/download/`、`test/pages/download/` |
| 设置与主题 | `setting/`、`settings_search/`、`space_setting/` | `lib/services/settings/`、`lib/common/appearance/theme_builder.dart` | `test/pages/setting/`、`test/pages/space_setting/` |
| WebView、DLNA、空降助手 | `webview/`、`dlna/`、`sponsor_block/` | 投屏地址和发现会话归 `features/playback/application/`。其他平台实现从 import 定位。 | `test/pages/webview/`、`test/features/playback/dlna_session_test.dart`、`test/pages/video/cast_results_test.dart`、`test/pages/sponsor_block/`、对应依赖包测试 |

测试及探针路径相对仓库根目录。测试选择、夹具和设备边界见[测试目录](../../test/README.md)，设置生效时机见[设置行为](settings-behavior.md)。

## 首页与内容发现

- [推荐列表](../../lib/features/content_discovery/application/recommendation_feed.dart)与[视口](../../lib/features/content_discovery/presentation/recommendation_viewport.dart)：区分首屏补足、滚动分页和刷新，核对[旧请求与分页](state-management.md#查询与分页)。
- [全量屏蔽名单](../../lib/features/content_discovery/application/blocked_authors.dart)与[管理页](../../lib/features/content_discovery/application/blacklist.dart)：按主账号隔离，不用局部分页结果覆盖全量缓存。
- [合作作者](../../lib/features/content_discovery/application/cooperative_authors.dart)与[过滤入口](../../lib/features/content_discovery/application/discovery_filter.dart)：检查补查条件、账号切换和迟到结果。见[内容发现回归](../../lib/features/content_discovery/README.md#验证)。

## 页面切换与绘制

分开检查[标签活动状态](../../lib/common/widgets/tab_activity.dart)、[隐藏层回收](../../lib/common/widgets/inactive_paint_cleanup.dart)和[图片生命周期](../../lib/common/widgets/image/README.md)。隐藏页保留业务状态，播放器纹理和平台视图由各自的资源所有者释放。

回归：[切页](../../test/common/widgets/tab_activity_test.dart)、[绘制层释放](../../test/common/widgets/image/retained_layer_release_test.dart)、[Windows 切页探针](../../tool/probes/README.md#windows-切页与播放卡顿对照)。

## 消息、私信与分享

从[消息服务](../../lib/services/messaging/)追踪主账号 Session、订阅释放、已读水位和发送回执。见[模块契约](../../lib/services/messaging/README.md)与[回归测试](../../test/services/messaging/)。

## 播放与窗口

- 页面：[详情布局](../../lib/pages/video/detail_layout.dart)、[媒体操作](../../lib/pages/video/detail_media_actions.dart)、[播放器控件](../../lib/plugin/pl_player/view/README.md)。
- 切源：按[播放状态模型](playback-model.md)核对内容身份和 owner。媒体 URL 不是内容身份，旧会话不得提交新页面的副作用。
- 输出：[桌面窗口](architecture.md#桌面窗口与标题栏)、[Windows 输出](../maintenance/windows-video-output.md)。Android 的 Surface 重建、旋转与解码恢复须[在设备上验证](../maintenance/troubleshooting.md#复现和测量)。

## 弹幕合并与调度

- [合并](../../lib/pages/danmaku/merge.dart)与[回归](../../test/pages/danmaku/merge_test.dart)：区分在线分段和本地文件，来源或页面失效后丢弃后台结果。算法参考 [PiliNara](https://github.com/Starfallan/PiliNara#改动说明未来计划)。
- [候选优先级](../../lib/pages/danmaku/priority.dart)、[区间缓存](../../lib/pages/danmaku/cache.dart)与[绘制](../../lib/pages/danmaku/window_renderer.dart)：区分来源覆盖、候选筛选和实际显示，核对[资源归属](architecture.md#弹幕显示与来源)。
- [帧调度](../../lib/pages/danmaku/frame_scheduler.dart)与[调度测试](../../test/pages/danmaku/frame_rate_ticker_test.dart)：模拟唤醒不能证明设备耗电或显示同步。性能对照见[弹幕基准](../../tool/experiments/README.md#弹幕-cpu-热路径)。

## 通用菜单与选择字段

复用 [AppSelectField](../../lib/common/widgets/app_select_field.dart)，交互约定见[控件测试](../../test/common/widgets/app_select_field_test.dart)。

## 空降助手

[业务模块](../../lib/features/sponsor_block/)调用[第三方 API](https://github.com/hanydd/BilibiliSponsorBlock/wiki/API)，不得携带 B 站账号或自动重试写入。切换服务器或用户后丢弃旧结果；片段静音不改用户音量。见[片段与操作回归](../../test/pages/sponsor_block/)。
