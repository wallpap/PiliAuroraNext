# Native Shell 预览

NSH 预览与 Flutter 应用可并存。应用标识为 `com.wallpap.piliauroranext.nshpreview`。当前预览提供普通视频和番剧点播、直播、评论、关注、内容库和旧下载离线播放，以及账号与设置备份。Windows 首发目标为 Windows 11 25H2 x64，Android 为 API 33 及以上 arm64-v8a。Android 预览使用本地测试签名。

## 构建

在 Windows x64 开发机的仓库根目录运行。准备 PowerShell 7 和 rustup。Windows 还需要 Visual Studio 的 C++ 工作负载、Windows SDK 及 7-Zip，已有 LLVM 21.1.8 可通过 `-LlvmBin` 指定。Android 使用 JDK 17、Android SDK 37 和 NDK `28.2.13676358`。`ANDROID_HOME` 指向该 SDK。

```powershell
pwsh -NoProfile -File tool/nsh/build.ps1 -Platform windows
pwsh -NoProfile -File tool/nsh/build.ps1 -Platform android
pwsh -NoProfile -File tool/nsh/smoke.ps1 -Platform windows
pwsh -NoProfile -File tool/nsh/smoke.ps1 -Platform android -Serial <adb-serial>
```

输出在 `build/nsh/preview/windows/` 和 `build/nsh/preview/android/`。CLI 与 Android AAR 固定为 NSH `v0.8.1`，下载时校验发布资产摘要。Rust 工具链固定在 [rust-toolchain.toml](native/rust-toolchain.toml)，Rust 和 Android 分别使用 [Cargo.lock](native/Cargo.lock) 与 [gradle.lockfile](android/app/gradle.lockfile)。改动 Android 依赖后用原构建命令加 `-WriteDependencyLocks` 更新锁文件。TSX 检查入口为 `build/nsh/tools/v0.8.1/nsh/bin/nsh.exe check nsh/ui`。

## 点播

直接启动 Windows EXE 或 Android Release APK 进入推荐页。搜索框支持关键词、BV/av 号、视频长链接和 `b23.tv` 短链，长链接可用 `?p=` 指定分 P。Android 注册视频、番剧、直播和专栏链接，Windows 可传 `--open <链接或编号>`。详情页支持分 P、播放和暂停、拖动、全屏及错误重试。Android 进入全屏后轻触画面可显示或隐藏播放控件，系统返回键先退出全屏。返回列表时释放播放器。

首页顶部的搜索框右侧是设置和账号与备份，配置主账号后还会显示消息入口。下方的频道栏可横向滚动，包含直播和番剧与影视入口。主导航包括首页、动态（需主账号）和我的，宽度达到 760 逻辑像素时位于左侧，否则位于底部。下文提到的首页历史、收藏、稍后再看、关注、下载及搜索历史，在窄窗中从「我的」进入。搜索时隐藏导航，返回后恢复。

「我的」显示主账号头像、昵称、签名和关注、粉丝数。点击资料可进入账号与备份；未选择主账号时可以登录或选择已有账号。快捷区提供离线缓存、观看记录、我的关注和稍后再看，下面可打开我的收藏、搜索历史、账号与备份和设置。观看记录使用记录账号或回退到主账号；关注、稍后再看和收藏需要主账号。

首页可切换推荐、热门、排行榜、每周必看和入站必刷。排行榜可切换全站与投稿分区。搜索结果和排行榜采用单列，其他频道随可用宽度调整视频卡片的列数。网格和单列视频卡片在封面右下角显示时长，标题下方用图标区分播放量与弹幕数，下一行显示作者。如果接口返回关注状态或推荐理由，在作者名前显示一个标签，优先显示「已关注」。缺少的统计项不显示，读屏保留精确数字。切换频道或从搜索、详情返回时会恢复已加载的内容和浏览位置。向下滚动接近末尾时自动翻页，也可点击列表末尾的「加载更多」。翻页失败时点击「重试」重读失败页，「刷新」则从当前频道的第一页开始。

「每周必看」按目录顺序选期，点中间的期数可直接跳转。「刷新」会更新目录，原期仍在时保留选择，否则打开目录首期。某期加载失败时，「重试」只重读该期。「入站必刷」可继续翻页。

首页「搜索历史」可重新搜索、删除单条记录或确认清空。本机默认记录最近 50 个不同的搜索词，所有账号共用。只记录从搜索框或候选词提交的搜索，保留标题短语和排除词，不记录直接打开的内容编号、链接、未提交的输入或内容库内搜索。历史加密保存在独立文件中，不随账号或设置备份导出。

输入时优先显示匹配的历史，点击候选词直接搜索。「设置 → 记录本机搜索历史」关闭后停止记录和匹配，旧记录仍可在「搜索历史」查看或删除。「设置 → 在线搜索联想」默认关闭。开启后，输入普通关键词并停顿 200 毫秒，会在提交前通过推荐账号查询哔哩哔哩，未分配时使用公开接口。链接、纯数字、标题短语和排除规则不请求联想。联想不可用时仍可提交搜索。

从首页提交关键词后，默认显示视频。结果页可切换「视频」「用户」「番剧」「影视」「直播间」「专栏」。点击对应条目可进入作者空间、剧集、直播间或专栏正文。切换分类或从详情返回会保留各分类已加载的结果，刷新只重读当前分类。提交新词会留在当前分类、清除旧结果并重置筛选。服务端要求额外验证时，当前预览会提示稍后重试。

可在「专栏」打开文章，也可直接输入 `cv` 编号或粘贴 `https://www.bilibili.com/read/cv…` 链接。正文使用主账号读取，未分配时使用公开接口。阅读页按需显示段落、标题、代码和站内图片，不执行网页脚本。超长文章只展示部分正文并在末尾提示。返回时保留搜索分类和已加载的结果。

各分类使用推荐账号搜索。视频支持标题短语和排除词，例如 `AV1 “编码 教程” -测评`。引号内的短语必须在标题连续出现，排除词只在本机匹配；只有排除词时按原文搜索。默认排序在每一页内优先展示标题、标签或简介命中的视频，纯数字或指定排序时保留服务端顺序。其他分类沿用正向关键词，不套用视频标题规则。

视频页的「筛选」可设置仅匹配标题、排序、发布时间、时长、投稿者 UID 和分区。用户页可筛选 UP 主、普通用户或认证用户，按粉丝数或等级排序。点击「应用筛选」才会发起新查询，返回可放弃草稿。翻页和重试沿用已提交的搜索词及筛选，不受输入框中尚未提交的文字影响。

Windows 和 Android 在宽窗或较宽的横屏中将播放器和详情左右并排，窄窗将详情排在播放器下方。滚动详情或切换「简介」「评论」时播放器留在原位。点击普通视频标题展开完整标题、BV 号和正文。点击作者头像或昵称展开作者空间。

「视频选集」可横向滑动。点击「共…集」打开完整列表，定位到当前分 P 或剧集；选中后回到详情，返回键可收起列表。视频详情可展开相关推荐和投稿合集，合集内可按分组选择视频。

配置主账号后，普通视频详情的图标栏可点赞、取消点赞、投币、收藏、加入稍后再看、私信分享和一键三连。投币可选择同时点赞，原创视频最多投 2 枚，转载视频最多投 1 枚。投币和三连都要先确认，投币不可撤回。提交前若互动状态已变化，页面会显示最新状态，不继续提交。回执不明确时只重新查询，不自动重发，请核对最新状态后再操作。

点击视频详情的「评论」标签或专栏阅读页顶栏的「评论」打开评论列表。宽窗中专栏正文和评论并排显示，窄窗中评论覆盖正文，收起后可从原位置继续阅读。「最热」「最新」分别保留已读内容和浏览位置。向下滚动接近末尾会自动翻页，连续五页没有新增内容时可手动继续。「返回评论列表」从楼中楼回到原位置。收起评论、全屏或进入画中画时暂停补页，回到同一详情后可以继续浏览。

配置主账号后，可以给评论和回复点赞、点踩或取消，点击「回复」可回复楼中楼中的具体用户。只能从自己的评论或回复进入「删除」，核对正文后再确认。纯文字草稿按回复对象保留到离开当前视频、专栏或更换主账号。发布结果不明确时先「刷新并核对」，确认后点击「已核对，继续编辑」。未自动重发的草稿仍保留原文。

首页的「关注」浏览主账号的关注列表。可从关注列表或视频详情进入作者空间，也可在搜索框输入纯数字，点击「打开 UID … 的空间」。从首页直接按搜索键仍然搜索视频。空间名片显示 UID，有主账号时可以关注或取消关注。从空间返回会恢复关注列表的浏览位置。操作过关注关系后，返回时从第一页重新核对名单。

在作者空间点击「搜投稿」限定在该作者的投稿内查找，使用主账号，未登录时使用公开接口。点击「全部投稿」清除关键词。从关注或 UID 入口打开投稿视频再返回时，保留已加载的投稿及未提交的输入。

如果投稿接口报错，可重试原页，或点击「转到视频搜索」。后者会使用推荐账号搜索已提交的投稿关键词（未提交时用作者昵称），在视频搜索结果中按投稿者 UID 精确筛选，并沿用黑名单规则。它不会自动触发，也不代表作者的完整投稿列表。

指定主账号后，首页的「动态」可浏览关注动态，切换全部、视频投稿和我的动态，查看正文、配图和转发内容。详情支持点赞、取消点赞和转发，普通视频可直接播放。动态或转发原文带有专栏编号时，点击「阅读专栏全文」打开正文，返回时保留动态详情和已加载的列表。分页失败可以重试当前页。

列表的「写动态」支持纯文字、纯图片和图文。使用系统选图器最多添加 9 张，长边缩放至 2560 像素以内，单张处理后上限 4 MiB。选图后可预览和移除，点击发布才上传；上传中断时保留已确认的图片，重试只上传剩余部分。转发可附文字，不额外配图。

草稿保留在当前主账号的应用会话中。提交结果待确认时，可打开「我的动态」核对，再手动继续编辑草稿。

主账号的「消息」显示未读数，支持回复我的、@我的、收到的赞和系统通知。分类可刷新和继续加载，视频入口返回时保留列表。系统通知先展示正文，再确认已读；确认失败可重试，不清除角标。

「消息 → 私信」可浏览一对一会话、读取更早记录和发送文字。收到的视频、剧集和直播卡片可直接打开，返回时保留聊天记录和草稿。消息在聊天中实际可见后才确认已读。发送回执不明确时保留草稿，读取最新记录并手动核对后可继续编辑。聊天草稿只保存在当前主账号的应用会话中。暂不包含群聊、客服和实时推送。

在私信列表点击「管理」可查看或更改该联系人的消息免打扰和内容推送。关闭内容推送和移除会话都需要确认。会话里有草稿、待处理的分享或未确认的消息时，先进入聊天处理。移除结果不明确时请核对重新读取的会话列表。

普通视频详情中的「分享」可从最近的一对一会话选择收件人，核对用户名和 UID 后点击「发送分享」。可选附言与聊天草稿分开保存。卡片发送成功后才会发送附言；附言失败可单独补发。回执不明确时，点击「查看私信」读取聊天记录，核对卡片或附言是否已发，再决定是否继续。

首页的「番剧与影视」提供两类目录、剧集详情和选集，可在搜索框直接打开 B 站番剧链接、`ss` 号或 `ep` 号。目录使用推荐账号。切换「番剧」「影视」或「我的追番追剧」时，各自保留列表和浏览位置。从详情返回会回到原列表，操作过追更状态后会在打开追更列表时重新核对。剧集取流使用视频取流用途对应的账号，并沿用原生双轨播放。

首页的「直播」提供推荐列表和房间号入口，也可粘贴 B 站直播链接。从直播间返回会保留输入和列表位置。两端使用原生播放器接入 H.264 FLV，取流使用观看记录用途对应的账号。每次打开房间后遇到播放失败或断流，可自动尝试一次备用线路，也可手动重连。近期弹幕面板定时读取服务端的近期消息。

指定主账号后，进入「直播 → 关注直播」可查看已开播的关注对象。服务端提供开播人数时，页面会显示人数。点击「返回推荐」切回直播推荐，两份列表各自保留浏览位置、分页和重试状态。

推荐和取流分别使用各自选择的账号用途，未分配对应账号时使用公开接口。点播默认优先使用不高于 720P 的 H.264 轨，画质菜单显示服务端实际返回的 H.264 选项。切换画质沿用当前进度、播放状态和倍速。播放器内可调整倍速、音量和静音，默认播放和倍速来自本机设置。主账号提供服务端续播位置，启用续播分 P 时也会恢复上次播放的分 P。链接中明确指定的分 P 优先。弹幕默认关闭。启用后，两端按当前媒体时间绘制滚动、顶部固定和底部固定弹幕，采用有界行数和精确去重。

点播进度条位于操作栏上方，浅色段表示播放器报告的缓冲位置。拖动时预览目标时间，松手后跳转。窄屏点击「更多播放选项」（…）可以找到画质、字幕、音量和当前平台支持的窗口操作；空间不足时倍速也收在这里。直播不显示进度条和倍速。

普通视频和有 BVID 的剧集可从播放控件选择站内字幕。字幕默认关闭，随当前分 P 或剧集的媒体时间显示，切换该视频的画质时保留字幕选择。

Android 播放器提供「画中画」。视频就绪后，系统媒体会话支持播放和暂停，点播也可通过系统控制跳转。应用离开前台且画中画已关闭时暂停。

Windows 的「独立播放」可将当前视频移到一个可置顶窗口，关闭窗口或点击「回到主窗口」可继续观看。切换窗口会重新打开媒体并恢复进度、播放状态、画质、倍速和音量。

「番剧与影视」提供主账号的追番追剧列表，剧集详情可追番、追剧或取消。主账号提供剧集续播，明确指定的剧集优先，已分配的观看记录账号负责回写剧集进度。

## 账号与备份

从推荐页进入「账号与备份」。登录时用哔哩哔哩客户端扫描二维码，确认后保存到账户列表，再为它分配用途。凭据失效时，在同一个账号下选择「更新凭据」重新扫码，原有用途会保留。

也可以用系统文件选择器打开 Flutter 的账号或设置 JSON，核对导入摘要后确认。账号按 UID 合并，备份中已分配的用途会替换本机对应的用途。设置导入 `autoPlayEnable`、`continuePlayingPart`、`playSpeedDefault`、`filterBlockedAuthors`、`checkCooperativeAuthors`、`recordSearchHistory` 和 `searchSuggestion`，摘要会列出跳过的项目数，并提示将开启的搜索记录或在线联想。重复导入同一文件会保留后续修改。

首页「设置」可调整自动播放、续播分 P、默认倍速、作者过滤和搜索偏好。指定主账号后，可在作者空间拉黑或解除拉黑，也可从「设置 → 管理黑名单」查看名单、解除拉黑。操作前需确认；结果不明确时先核对状态，不自动重发。

作者过滤默认开启，使用主账号黑名单筛选推荐、热门、每周必看、入站必刷、视频、用户和专栏搜索、排行榜、相关推荐、直播推荐和直播间搜索、视频和专栏评论（含置顶和楼中楼）、关注动态（含转发原文）。「我的动态」保留完整列表，方便核对发布结果。默认检查合作视频的作者，明确为合作稿件且缺少名单时会补查详情，其他卡片可先浏览。连续读取五页没有新增内容时，可点击「加载更多」继续。

本机档案由 Windows 当前用户 DPAPI 或 Android Keystore 保护。账号导出沿用 Flutter 可跨设备读取的备份格式，请按[账号备份说明](../doc/guides/data-security.md)保管。Android Release 使用 R8，[JNI 保留规则](android/app/proguard-rules.pro)覆盖 Rust 调用的安全存储和目录扫描方法。

用 Flutter 生成的合成夹具验证导入后，可将两端导出的文件分别保存为 `windows-accounts.json`、`windows-settings.json`、`android-accounts.json` 和 `android-settings.json`，放到同一个目录。下面的测试预期合成账号只保留「视频取流」用途，设置只保留 `1.25` 倍速。

```powershell
fvm flutter test --no-pub --dart-define=NSH_BACKUP_EXPORTS=build/nsh/profile-validation tool/nsh/export_data_fixtures_test.dart
```

## 历史、收藏与旧下载

视频或剧集详情中的「下载」打开画质选择，默认选中当前播放画质。确认后保存所选画质的 H.264 与 AAC 双轨，不改变在线播放画质。首页「下载」可查看进度、暂停、继续、删除和离线播放。下载列表返回后保留任务快照和滚动位置，下载中的任务前台只查询单项进度，任务停止后再读取列表。任务及已下载文件保存在预览应用目录，重启后可手动继续。服务端提供可校验的文件版本时按 Range 续传，否则从该媒体轨开头重新下载。每次接收一个条目，下载进度在两端使用相同的校验规则。

「我的下载」与「旧版目录」均可从上次观看位置续播。播放中每 15 秒保存一次进度，暂停、切换窗口和离开详情时也会保存。已看完或进度超出实际时长时从头播放。进度保存在预览应用的本机目录，旧版目录只读。保存失败时播放页会提示，离开时会再尝试一次。

「旧版目录」会恢复 Windows 上次选中的目录，以及 Android 文档提供方授予的持久读取权限。目录移走或授权过期后，可在页面重新选择。

- 首页「历史」优先读取观看记录账号，未分配时读取主账号。播放进度仅写入已分配的观看记录账号。可搜索观看历史，结果显示支持打开的视频、剧集和正在开播的直播间。点播按记录的分 P 或剧集暂停准备，已看完的条目从头开始。
- 「历史 → 管理」支持跨页选择和确认删除，搜索结果中也可操作。缺少服务端记录编号的条目仍可播放。在历史主列表中还可「清空历史」，确认后会删除该账号所有类别的历史，包括未显示的记录。
- 「暂停记录」和「恢复记录」对该账号的其他设备也生效。应用在观看记录账号首次上报进度前、进入历史主列表的「管理」时读取服务端状态。暂停期间停止上报。在其他设备更改设置后，可重新进入「管理」同步状态。
- 首页「收藏」读取主账号的收藏夹。「新建收藏夹」默认公开，可选私密。「编辑」可更改名称、简介和公开范围，也可核对数量后删除收藏夹及其中的收藏。默认收藏夹只可更改公开范围。进入收藏夹后可搜索其中的视频，按最近收藏、最多播放或最近投稿排序。视频详情的「收藏」可添加到已有收藏夹或从其中移出。
- 主账号的「稍后再看」支持关键词搜索、未看完筛选和按添加时间排序。可单条移除或点击「多选」跨页移除。清除搜索并选择「全部」后，可点击「清空」，选择失效、已看完或全部视频。确认后操作覆盖整个列表，包括尚未加载的视频。视频详情可加入稍后再看。
- 从详情返回会保留历史、收藏夹或稍后再看的浏览位置、已提交条件和未提交的输入。收藏归属变更确认后，从第一页重读当前收藏夹。需要最新观看进度时点击「刷新」。搜索结果页按返回键会先清除搜索，在收藏夹内再按返回键回到目录。管理操作显示「操作结果待确认」时，点击「刷新核对」查看服务端结果。
- 首页「下载 → 旧版目录」可用系统选择器读取 Flutter 的 `download` 目录或目录副本。索引支持搜索并显示可播放条目，进入视频详情后会保留索引、筛选词和滚动位置。Windows 直接读取所选目录，Android 使用系统文档提供方授权的文件，支持完成的 DASH 和单段 MP4。索引在本次应用进程中保留。

## 样片播放

两端样片在加载前设为静音并保留音轨，播放脚本会检查 `fixture-muted`。静音运行普通预览时，Windows 启动参数可加 `--mute`，Android 可通过启动 Intent 的布尔值 `nsh.mute` 设为 `true`。

需要含 `libx264`、`drawtext` 的 FFmpeg 与 `ffprobe`。下面生成带画面时间码的 36 秒分离 H.264 和 AAC 样片。`--timestamp-font` 接受本地 TTF，也可省略以生成无时间码样片。每份 `fixture.json` 记录输入规格、时长、工具版本和 SHA-256。将 `--profile` 改为 `4k60` 可生成另一档样片。

```powershell
python tool/nsh/prepare_fixtures.py --profile 1080p30 --timestamp-font "$env:WINDIR/Fonts/consola.ttf"
fvm flutter test --no-pub tool/nsh/export_data_fixtures_test.dart
pwsh -NoProfile -File tool/nsh/build.ps1 -Platform windows
pwsh -NoProfile -File tool/nsh/smoke.ps1 -Platform windows -PlaybackFixture build/nsh/fixtures/1080p30 -ExercisePlayback

pwsh -NoProfile -File tool/nsh/build.ps1 -Platform android -PlaybackFixture build/nsh/fixtures/1080p30
pwsh -NoProfile -File tool/nsh/playback_android.ps1 -Serial <adb-serial> -Rounds 20 -ExerciseRotation
```

Windows 冒烟验证暂停首帧的 `Present` 回执、外部音轨、实际解码器和正常释放。`-ExercisePlayback` 在本地桌面会话中另行验证播放、暂停、前后跳转及全屏往返。交互查看可直接运行 `build/nsh/preview/windows/piliaurora-nsh-preview.exe --fixture build/nsh/fixtures/1080p30`。

Windows 预览默认使用 720p 交换链。`-FixtureOutput 1440p` 和 `-FixtureOutput 2160p` 可以分别验证 1440p 和 4K 渲染输出。直接启动 EXE 时使用 `--fixture-output 1440p` 或 `--fixture-output 2160p`。报告的 `outputSize` 记录交换链像素尺寸。可见画面的物理分辨率取决于窗口和显示器。

在 Windows 桌面会话中，可用已生成的双轨样片验证下载列表到独立播放窗的路径：

```powershell
pwsh -NoProfile -File tool/nsh/playback_offline_windows.ps1 -PlaybackFixture build/nsh/fixtures/1080p30
```

探针将样片放入临时预览档案，预置 90 秒的越界进度。它检查从零出画、两窗间保留暂停位置、置顶切换、通过系统关闭按钮将播放交还主窗，以及返回下载列表后再次打开时的续播位置。四次打开均检查双轨和播放器释放。日志默认写入 `build/nsh/preview/windows/offline-and-detach-windows.log`，可用 `-ReportDirectory` 改变位置。

Android 样片 APK 和报告默认放在 `build/nsh/preview/android-playback/<profile>/`。使用 `-ReportDirectory` 可指定独立的报告目录。设备探针首轮验证跳转出帧，每轮等待返回后的播放器释放。`-ExerciseRotation` 要求测试设备已锁定屏幕旋转，执行时切到相邻方向并恢复，检查两次重建均保留暂停位置。测试 4K60 时，构建传 `-PlaybackFixture build/nsh/fixtures/4k60`，设备探针传 `-Profile 4k60`。

Flutter 夹具导出将合成账号、设置、下载目录和 DASH/弹幕协议样本写入 `build/nsh/fixtures/data/`，并用现版读取路径验证。这批数据用于后续导入及协议回归。

### 同会话切源

`--with-alternate` 在样片目录下生成 `alternate/`，带独立清单、不同的画面配色和 659 Hz 音轨。备用源固定为 1080p30，主源可用 `--profile 4k60` 验证分辨率和帧率往返。切换后从 0 ms 暂停出画，同一个播放器继续使用当前输出，旧加载代次的播放和跳转指令到期。Android 重建 Activity 时保存目标样片和位置，恢复后仍暂停。

```powershell
$fixture = 'build/nsh/fixtures/source-switch/1080p30'
python tool/nsh/prepare_fixtures.py --out build/nsh/fixtures/source-switch --with-alternate
pwsh -NoProfile -File tool/nsh/smoke.ps1 -Platform windows -PlaybackFixture $fixture -ExercisePlayback -SourceSwitches 20
pwsh -NoProfile -File tool/nsh/build.ps1 -Platform android -PlaybackFixture $fixture
pwsh -NoProfile -File tool/nsh/playback_android.ps1 -Serial <adb-serial> -SourceSwitches 5 -ExerciseRotation
```

Windows 报告为 `build/nsh/preview/windows/playback-source-switch.json`。Android 双源 APK 和同名报告放入 `build/nsh/preview/android-playback/<profile>-source-switch/`。探针记录每次原生开始装载到暂停双轨出画的耗时，另行核对播放器的创建和释放次数。传入 `-Profile 4k60` 可读取对应双源 APK。

### 音画同步样片

```powershell
python tool/nsh/prepare_fixtures.py --profile 1080p30 --out build/nsh/fixtures/av-sync --sync-markers
```

从媒体时间 2 秒起，右上方色块每隔 3 秒亮起 100 毫秒，AAC 轨在同一时刻发出 100 毫秒提示音。以同一设备录制屏幕和扬声器，记录摄像帧率和录制端的基准偏差，再按 `fixture.json` 中的标记逐一配对亮起与声音的第一帧。

### 实现边界

- 两端使用同一份 [TSX 控件](ui/Player.tsx) 和 Rust 握手版本。播放器按状态变更及播放中的 250 ms 间隔发布进度。Windows 和 Android 都在原生端完成解码、音频与呈现。
- Windows 由 [NSH 独立运行器](native/windows/src/main.rs) 管理主窗口和一个独立播放窗口，关闭主窗口后退出进程。[播放适配器](native/windows/src/fixture_player.rs) 在独立渲染线程将 libmpv 输出写入 D3D11 交换链，并把交换链挂到 NSH 的 DirectComposition 树。交换链在启动时按指定分辨率创建，DirectComposition 根据视频区域缩放。
- Windows 以 libmpv 的播放列表条目关联装载与失败事件，用文件级选项绑定双轨。选中的本地轨道按 Windows 路径核对，兼容下载索引的 `file:` URI 和 libmpv 返回的原生路径；在线地址仍逐字核对。提交新帧后启用控件，MPV 实例和交换链贯穿同窗切源。
- Android [播放适配器](android/app/src/main/java/com/wallpap/piliauroranext/nshpreview/FixturePlayer.java) 以 Media3 合并两个 ProgressiveMediaSource，输出到 SurfaceView。按媒体代次和当前 Surface 处理出帧事件。Activity 进入后台时暂停，组件销毁时清除 SurfaceView、进度任务并释放 ExoPlayer。

### 依赖来源

Native Shell `v0.8.1`（`98b97b1cca7ee1a316e22747458d11c112b44c47`）和 AndroidX Media3 `1.11.0` 采用 Apache-2.0。Windows 的 `libloading` 固定为 `0.8.9`，采用 ISC。Windows 构建默认下载并校验项目固定的 libmpv 归档，也可用 `-LibmpvDirectory` 指定经过校验的 DLL 所在目录。依赖清单与许可跟随 DLL 一并复制。各项目的来源、许可证与锁定信息分别见 [Native Shell](https://github.com/longbridge/nsh/tree/v0.8.1)、[AndroidX Media3](https://github.com/androidx/media)、[libloading](https://crates.io/crates/libloading) 和 [项目 libmpv 登记](../third_party/media_kit_libs_windows_video/UPSTREAM.md)。

Windows 宿主只开启 NSH 的 `js` 与 `net` 功能。`net` 提供封面图片的原生 HTTP 加载，沿用 [应用清单](ui/nsh.json)中的 `*.hdslb.com` HTTPS GET 白名单；TLS 相关传递依赖随 Cargo 锁文件固定。

专栏旧版 HTML 使用 [`html5ever` 0.27.0](https://crates.io/crates/html5ever/0.27.0) 的分词器，采用 MIT 或 Apache-2.0 双许可。点播、登录和备份的 Rust 依赖来自 crates.io，版本与摘要由 [Cargo.lock](native/Cargo.lock) 锁定。`ureq`、`url`、`md-5`、`serde`、`serde_json`、`jni`、`base64`、`windows`、`zeroize` 和 `qrcode` 采用 MIT 或 Apache-2.0 双许可。`prost` 采用 Apache-2.0，`ring` 采用 Apache-2.0 和 ISC。
