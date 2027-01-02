import { cleanup, computed, host, platform, Scroll, signal, Text, View, windowSize } from "nsh";
import { Button, Input, Switch } from "nsh/base";
import { HomeIcon, LineIcon } from "./HomeIcon";
import { Hint } from "./Hint";
import { danmakuValues } from "./Danmaku";
import { DanmakuMenu, danmakuSearch } from "./DanmakuMenu";
import { SwitchArt } from "./Paint";
import { cardWidth } from "./CatalogGrid";
import { ConfirmDialog } from "./ConfirmDialog";
import { DisplayModeSettings } from "./DisplayModeSettings";
import { MediaSlider } from "./PlayerControls";
import { ThemeModeMenu, themeModes, ThemeRow, ThemeSettings, themeSearch } from "./ThemeSettings";
import { SubtitleSettings } from "./Subtitles";
import { SpeedInput } from "./SpeedInput";
import { SpeedSettings } from "./SpeedSettings";
import { BarSettings } from "./BarSettings";
import { destinations, type BarKey } from "./Navigation";
import { Presets } from "./Presets";
import { fullscreenModes } from "./Fullscreen";
import { repeatLabels } from "./PlaybackOrder";
import { PlaybackOrderMenu } from "./PlaybackOrderMenu";
import { controlDefaults, controlValues, qualityLabel } from "./PlayerSettings";
import { fitLabels, VideoFitMenu } from "./VideoFit";
import { Action, color, enterStyle, Loading, showScrollbars } from "./Controls";
import { profileStatus, type AccountStatus, type Preferences } from "./Profile";

type ToggleKey = { [K in keyof Preferences]-?: NonNullable<Preferences[K]> extends boolean ? K : never }[keyof Preferences];
const defaults: Partial<Preferences> = {
  directExitOnBack: false, useSideBar: false, floatingNavBar: false,
  ...controlDefaults, searchSuggestion: false, showHotRcmd: false, isPureBlackTheme: false, hideInvalidSubscriptionVideos: false,
};
type Group = {
  id: "quality" | "playback" | "controls" | "swipe" | "fullscreen" | "subtitles" | "filter" | "comments" | "search" | "appearance" | "navigation";
  title: string; items: { name: ToggleKey; label: string; hint?: string }[];
};
const groups: Group[] = [
  { id: "playback", title: "播放", items: [
    { name: "autoplay", label: "打开视频时自动播放" },
    { name: "resumePart", label: "恢复上次播放的分 P" },
  ] },
  { id: "quality", title: "音视频", items: [] },
  { id: "appearance", title: "外观", items: [
    { name: "isPureBlackTheme", label: "纯黑主题" },
  ] },
  { id: "navigation", title: "布局与导航", items: [
    { name: "horizontalScreen", label: "横屏适配", hint: "允许非全屏页面横向显示，平板和折叠屏可开启。" },
    { name: "useSideBar", label: "改用侧边栏", hint: "使用侧边栏替换底栏和顶栏，重启生效" },
    { name: "optTabletNav", label: "优化平板导航栏", hint: "宽屏侧边栏同时显示图标和文字，重启生效" },
    { name: "enableMYBar", label: "MD3样式底栏", hint: "Material You 设计规范底栏，关闭可变窄，重启生效" },
    { name: "floatingNavBar", label: "悬浮底栏", hint: "重启生效" },
    { name: "directExitOnBack", label: "返回时直接退出", hint: "关闭后按返回键先回到导航栏的第一个标签页" },
  ] },
  { id: "filter", title: "内容过滤", items: [
    { name: "filterBlockedAuthors", label: "按主账号黑名单过滤作者" },
    { name: "hideInvalidSubscriptionVideos", label: "隐藏订阅中的失效视频", hint: "清理订阅时在本机隐藏失效视频，关闭并刷新后恢复显示。" },
    { name: "checkCooperativeAuthors", label: "检查合作视频作者", hint: "缺少作者名单时额外查询详情。关闭后只检查主投稿者。" },
  ] },
  { id: "comments", title: "视频详情与评论", items: [
    { name: "showVideoReply", label: "显示视频评论" },
    { name: "showBangumiReply", label: "显示番剧评论" },
    { name: "showRelatedVideo", label: "视频页显示相关视频" },
    { name: "saveReply", label: "记录评论", hint: "按主账号在本机保存已发送的评论。关闭后保留已有记录。" },
  ] },
  { id: "search", title: "搜索与发现", items: [
    { name: "showHotRcmd", label: "显示热门推荐", hint: "热门页面显示每周必看等推荐内容入口" },
    { name: "recordSearchHistory", label: "记录本机搜索历史", hint: "本机账号共用。关闭不会删除旧记录，可在「搜索历史」清空。" },
    { name: "searchSuggestion", label: "在线搜索联想", hint: "开启后，输入关键词时会使用推荐账号向哔哩哔哩查询。" },
    { name: "enableHotKey", label: "大家都在搜", hint: "在搜索页展示热搜词和完整榜单。" },
    { name: "enableSearchRcmd", label: "搜索发现", hint: "在搜索页展示推荐搜索词。" },
  ] },
  { id: "controls", title: "手势与键盘", items: [
    { name: "enableTapDm", label: "启用点击弹幕", hint: "点击弹幕使其悬停，可复制、点赞或举报。" },
    { name: "enableQuickDouble", label: "双击快退/快进", hint: "双击画面左侧快退、右侧快进，中间暂停或播放。关闭后双击任意位置均可暂停或播放。" },
    { name: "enableAutoLongPressSpeed", label: "动态长按倍速", hint: "按住画面时以当前倍速的两倍播放，最高 4×。" },
    { name: "keyboardControl", label: "启用键盘控制", hint: "空格播放或暂停，左右键快退或快进，上下键调节音量，M 静音，F 切换全屏。" },
  ] },
  { id: "swipe", title: "滑动手势", items: [
    { name: "enableSlideVolumeBrightness", label: "左右侧滑动调节亮度/音量", hint: "手机上左侧调节当前窗口亮度，右侧调节播放音量。电脑上两侧均调节音量。" },
    { name: "enableShrinkVideoSize", label: "允许双指缩小画面", hint: "最小缩至 75%，放大上限为 200%。电脑上可按住 Ctrl 滚动滚轮缩放。" },
    { name: "enableSlideFS", label: "中间滑动进入/退出全屏" },
    { name: "fullScreenGestureReverse", label: "全屏手势反向", hint: "开启后在画面中间下滑进入全屏，上滑退出。" },
    { name: "useRelativeSlide", label: "滑动快进/快退使用相对时长", hint: "从一端滑到另一端时，按视频总时长的百分比跳转。" },
  ] },
  { id: "fullscreen", title: "全屏与播放控件", items: [
    { name: "showFSActionItem", label: "全屏显示互动按钮", hint: "全屏时显示点赞、投币、收藏、稍后再看和三连。" },
    { name: "enableOnlineTotal", label: "观看人数", hint: "在简介和全屏标题下显示同时在看人数。" },
    { name: "showFsLockBtn", label: "全屏显示锁定按钮", hint: "锁定后，轻触画面可显示解锁按钮。" },
    { name: "enableVerticalExpand", label: "竖屏扩大展示", hint: "横屏分栏时，竖屏视频按 9∶16 使用播放器区域。" },
    { name: "enableAutoEnter", label: "自动全屏", hint: "视频开始播放时进入全屏。" },
    { name: "enableAutoExit", label: "自动退出全屏", hint: "视频播完且没有下一集时退出全屏。" },
    { name: "enableLongShowControl", label: "延长播放控件显示时间", hint: "控件显示 30 秒，便于使用屏幕阅读器。" },
    { name: "showViewPoints", label: "显示视频分段信息", hint: "在进度条标记章节，点开分段列表可跳转。" },
  ] },
  { id: "subtitles", title: "字幕", items: [
    { name: "enableDragSubtitle", label: "拖动字幕", hint: "在字幕上上下滑动，松手后保存底部距离。" },
    { name: "inheritSubtitleState", label: "分 P 继承字幕状态", hint: "切换同一视频的分 P 时，沿用字幕开关和可用的语言。" },
  ] },
];
export type SettingsPopup = "mode" | "color" | "widths" | "speeds" | "display" | null;
type Category = Group["id"] | "account" | "danmaku" | "diagnostics";
const sections: { id: Category; title: string; hint: string; path: string; groups: Category[] }[] = [
  { id: "appearance", title: "外观设置", hint: "主题与颜色、布局与导航、图片", groups: ["appearance", "navigation"],
    path: "M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 2-3q-2-4 2-4h1q4 0 3-4a9 9 0 0 0-9-7Z M7 11h1 M10 7h1 M15 7h1 M17 10h1" },
  { id: "filter", title: "推荐与过滤", hint: "作者过滤、合作视频与失效订阅", groups: ["filter"],
    path: "M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20 M8 16l2-6 6-2-2 6Z" },
  { id: "search", title: "内容与互动", hint: "搜索、评论与热门推荐", groups: ["comments", "search"],
    path: "M3 4H17V14H7L3 18Z M8 17H17L21 21V8" },
  { id: "quality", title: "音视频设置", hint: "默认画质与音质", groups: ["quality"],
    path: "M2 5H16V19H2Z M16 10L22 6V18L16 14 M7 9L11 12 7 15Z" },
  { id: "playback", title: "播放器设置", hint: "播放行为、手势、全屏控件、弹幕与字幕",
    groups: ["playback", "controls", "swipe", "fullscreen", "subtitles", "danmaku"],
    path: "M3 6H7 M11 6H21 M3 12H13 M17 12H21 M3 18H7 M11 18H21 M7 4H11V8H7Z M13 10H17V14H13Z M7 16H11V20H7Z" },
  { id: "account", title: "账号与隐私", hint: "账号管理、备份与黑名单", groups: ["account"],
    path: "M12 2L3 6V11Q3 18 12 22Q21 18 21 11V6Z M8 12L11 15 16 9" },
  { id: "diagnostics", title: "日志与诊断", hint: "应用与播放日志、性能记录、导出诊断", groups: ["diagnostics"],
    path: "M3 12H7L10 5 14 19 17 12H21 M4 5V3H20V5 M4 19V21H20V19" },
];
export type SettingsSection = "all" | Category;
export const splitSettings = () => windowSize().width >= 600 && windowSize().width > windowSize().height;
const category = (id: SettingsSection) => sections.find(item => item.id === id) ?? sections[0];
export const settingsTitle = (id: SettingsSection) => id === "all" && !splitSettings() ? "设置" : category(id).title;

type SearchQuery = { (): string | null; set: (value: string | null) => void };

export function SettingsSearchBar(props: { query: SearchQuery }) {
  return <>
    <Input accessibilityLabel="搜索设置" autoFocus placeholder="搜索" value={props.query() ?? ""}
      onChange={({ value }) => props.query.set(value)}
      style={{ flex: 1, minWidth: 0, minHeight: 44, fontSize: 16,
        color: color.text, backgroundColor: color.background, placeholderColor: color.secondary }} />
    <Button accessibilityLabel={props.query() ? "清除设置搜索" : "关闭设置搜索"}
      tooltip={<Hint label={props.query() ? "清空" : "关闭"} />}
      onPress={() => props.query.set(props.query() ? "" : null)}
      style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 }}
      activeStyle={{ backgroundColor: color.divider }}>
      <HomeIcon name="clear" />
    </Button>
  </>;
}

const progressModes = ["始终展示", "始终隐藏", "仅全屏时展示", "仅全屏时隐藏"];
const subtitleModes = ["默认关闭", "优先人工字幕", "仅人工字幕", "静音时允许 AI 字幕"];

function DisplayChoices(props: {
  title: string; labels: string[]; value: number; disabled: boolean; change: (index: number) => void;
}) {
  return <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 4 }}>
    <Text style={{ color: color.text, fontSize: 15 }}>{props.title}</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      <Each of={props.labels}>
        {(label, index) => <Action compact label={label()} selected={props.value === index()}
          primary={props.value === index()} disabled={props.disabled} run={() => props.change(index())} />}
      </Each>
    </View>
  </View>;
}

const widthTitle = "列表宽度（dp）限制";

function CardWidthDialog(props: {
  preferences: Preferences; busy: boolean; error: string; cancel: () => void; save: (patch: Partial<Preferences>) => void;
}) {
  const recommend = signal(cardWidth(props.preferences.recommendCardWidth));
  const other = signal(cardWidth(props.preferences.smallCardWidth));
  const format = (value: number) => value + "dp";
  const slider = (label: string, width: typeof recommend) => <View style={{ gap: 4 }}>
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
      <Text style={{ color: color.text, fontSize: 15 }}>{label}</Text>
      <Text style={{ color: color.secondary, fontSize: 14 }}>{format(width())}</Text>
    </View>
    <MediaSlider label={label} min={150} max={500} step={10} value={width()} format={format}
      disabled={props.busy} commit={width.set} />
  </View>;
  return <ConfirmDialog title="列表最大列宽度（默认240dp）" confirmLabel="确定" disabled={props.busy}
    cancel={props.cancel} confirm={() => props.save({ recommendCardWidth: recommend(), smallCardWidth: other() })}>
    {slider("主页推荐流", recommend)}
    {slider("其他", other)}
    {!!props.error && <Text style={{ color: color.error, fontSize: 13 }}>{props.error}</Text>}
  </ConfirmDialog>;
}

export function Settings(props: {
  barEditor: { (): BarKey | null; set: (value: BarKey | null) => void };
  registerBack: (handler?: () => boolean) => void;
  themeVisible: { (): boolean; set: (value: boolean) => void };
  onChange: (next: AccountStatus) => void; manageRules: () => void; manageBlacklist: () => void; profile: () => void;
  diagnostics: () => void;
  query: SearchQuery;
  section: { (): SettingsSection; set: (value: SettingsSection) => void };
}) {
  const wide = splitSettings;
  const searching = computed(() => props.query() !== null);
  const keyword = () => props.query()?.trim().toLowerCase() ?? "";
  const index = () => props.section() === "all" && !wide() && !searching();
  const includes = (id: Category) => searching() || category(props.section()).groups.includes(id);
  const matches = (text: string) => text.toLowerCase().includes(keyword());
  const showProfile = () => includes("account") && matches("账号与备份 扫码登录 用途 导入 导出");
  const showDiagnostics = () => includes("diagnostics") && matches("日志与诊断 应用日志等级 播放日志等级 性能记录 采样间隔 CPU 内存 导出诊断 清除记录 logs");
  const showVideoQuality = () => matches("播放 默认画质 清晰度 1080P 720P 4K");
  const showAudioQuality = () => matches("播放 默认音质 音频 AAC");
  const showSpeed = () => matches("播放 默认播放倍速 自定义倍速 速度 倍速设置 管理倍速列表 默认倍速 添加倍速 重置倍速");
  const showThemeMode = () => matches("外观 主题模式 " + themeModes.join(" "));
  const showTheme = () => matches(themeSearch);
  const showDefault = () => matches("布局与导航 默认启动页 首页 动态 我的");
  const bars = [
    { key: "tabBarSort", label: "首页标签页", hint: "删除或调换首页标签页", terms: "直播 推荐 热门 分区 番剧 影视" },
    { key: "navBarSort", label: "Navbar编辑", hint: "删除或调换Navbar", terms: "导航栏 首页 动态 我的" },
  ] as const;
  const matchingBars = () => bars.filter(bar => matches(["布局与导航", bar.label, bar.hint, bar.terms, "排序"].join(" ")));
  const showDisplayMode = () => platform.os === "android" && matches("外观 屏幕帧率设置 刷新率 显示模式 Hz");
  const showWidths = () => matches("外观 " + widthTitle + " 列表最大列宽度 主页推荐流 其他 列数");
  const showHoldSpeed = () => matches("手势与键盘 动态长按倍速 默认长按倍速 自定义倍速");
  const showFastSeek = () => matches("手势与键盘 双击快进/快退时长 快退/快进");
  const showSlide = () => matches("滑动手势 滑动快进/快退时长 相对时长");
  const showProgress = () => matches("全屏与播放控件 底部进度条展示 " + progressModes.join(" "));
  const showSubtitles = () => matches("自动启用字幕 字幕选择偏好 自动生成 " + subtitleModes.join(" "));
  const showSubtitleStyle = () => matches("字幕样式 字幕预览 字幕大小 全屏大小 字幕字重 背景浓度 背景透明度 描边宽度 左右边距 底部距离 恢复默认字幕样式");
  const showOrientation = () => platform.os === "android" && matches("全屏与播放控件 全屏方向 " + fullscreenModes.join(" "));
  const showFit = () => matches("播放 画面比例 " + fitLabels.join(" "));
  const showOrder = () => matches("播放顺序 " + repeatLabels.join(" "));
  const showRules = () => matches("弹幕设置 管理弹幕屏蔽 关键词 正则表达式 用户 UID");
  const showDanmaku = () => includes("danmaku") && (matches(danmakuSearch) || showRules());
  const showBlacklist = () => includes("account") && matches("账号与隐私 管理黑名单");
  const results = () => groups.filter((group) => includes(group.id)).map((group) => ({
    ...group,
    items: group.items.filter((item) => (platform.os === "android" || (item.name !== "enableTapDm" && item.name !== "horizontalScreen")) && (matches([group.title, item.label, item.hint].join(" ")) ||
      (item.name === "isPureBlackTheme" && matches("深色页面的背景改为纯黑")) ||
      (item.name === "enableAutoLongPressSpeed" && showHoldSpeed()))),
  })).filter((group) => group.items.length || (group.id === "quality" && (showVideoQuality() || showAudioQuality())) ||
    (group.id === "navigation" && (showDefault() || matchingBars().length)) ||
    (group.id === "appearance" && (showThemeMode() || showTheme() || showWidths() || showDisplayMode())) ||
    (group.id === "controls" && (showHoldSpeed() || showFastSeek())) ||
    (group.id === "swipe" && showSlide()) ||
    (group.id === "subtitles" && (showSubtitles() || showSubtitleStyle())) ||
    (group.id === "fullscreen" && (showProgress() || showOrientation())) ||
    (group.id === "playback" && (showSpeed() || showOrder() || showFit())));
  const status = signal<AccountStatus | null>(null);
  const controls = computed(() => controlValues(status()?.preferences));
  const busy = signal(false);
  const error = signal("");
  const notice = signal("");
  let hideNotice: ReturnType<typeof setTimeout> | undefined;
  const subpage = () => props.themeVisible() || !!props.barEditor();
  const popup = signal<SettingsPopup>(null);
  const closePopup = () => {
    if (busy()) return;
    if (popup() === "widths" || popup() === "speeds" || popup() === "display") error.set("");
    popup.set(null);
  };
  props.registerBack(() => {
    if (props.barEditor()) {
      if (!busy()) {
        props.barEditor.set(null);
        error.set("");
        notice.set("");
      }
      return true;
    }
    if (!popup()) return false;
    closePopup();
    return true;
  });
  let alive = true;
  cleanup(() => {
    alive = false;
    clearTimeout(hideNotice);
    props.registerBack();
  });
  const run = async (preferences?: Partial<Preferences>, reset?: BarKey) => {
    if (busy()) return;
    const current = status();
    if (preferences && !current) return;
    busy.set(true);
    error.set("");
    clearTimeout(hideNotice);
    notice.set("");
    try {
      const next = reset && current
        ? await host.call<AccountStatus>("profile.command", { action: "resetBarOrder", revision: current.revision, key: reset })
        : preferences && current
        ? await host.call<AccountStatus>("profile.command", { action: "setPreferences", revision: current.revision, preferences })
        : await profileStatus();
      props.onChange(next);
      if (alive) {
        status.set(next);
        if (reset) {
          props.barEditor.set(null);
          notice.set("重置成功，下次启动时生效");
        } else if (preferences && (props.barEditor() || preferences.defaultHomePage !== undefined)) {
          notice.set("保存成功，下次启动时生效");
        }
        if (notice()) hideNotice = setTimeout(() => notice.set(""), 2500);
        if (popup() !== "display") popup.set(null);
      }
    } catch (failure) {
      if (alive) error.set(failure instanceof Error ? failure.message : "保存设置失败");
    } finally {
      if (alive) busy.set(false);
    }
  };
  void run();
  const themeProps = {
    preferences: () => status()?.preferences,
    popup,
    error,
    busy,
    save: run,
  };
  const widthSummary = () => `主页 ${cardWidth(status()?.preferences.recommendCardWidth)}dp  其他 ${cardWidth(status()?.preferences.smallCardWidth)}dp  屏幕宽度 ${Math.round(windowSize().width)}dp`;

  return (
    <View style={{ flex: 1, width: "100%", maxWidth: 960, alignSelf: "center", flexDirection: "column" }}>
      {!!error() && (!popup() || popup() === "mode") && (
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, gap: 8 }}>
          <Text style={{ flex: 1, color: color.text }}>{error()}</Text>
          <Action label="刷新设置" disabled={busy()} run={() => void run()} />
        </View>
      )}
      {props.themeVisible() && <ThemeSettings {...themeProps} />}
      {!!notice() && <Text style={{ color: color.primary, paddingHorizontal: 16, paddingVertical: 8 }}>{notice()}</Text>}
      {props.barEditor() && status() && <BarSettings bar={props.barEditor()!} saved={status()!.preferences[props.barEditor()!]}
        busy={busy()} save={order => void run({ [props.barEditor()!]: order })} reset={() => void run(undefined, props.barEditor()!)} />}
      {popup() === "widths" && status() && <CardWidthDialog preferences={status()!.preferences} busy={busy()}
        error={error()} cancel={closePopup} save={run} />}
      {popup() === "speeds" && status() && <SpeedSettings preferences={status()!.preferences} busy={busy()}
        error={error()} cancel={closePopup} save={run} />}
      {popup() === "display" && status() && <DisplayModeSettings saved={status()!.preferences.displayMode}
        busy={busy()} error={error()} close={closePopup} save={displayMode => void run({ displayMode })} />}
      <View style={{ display: subpage() ? "none" : "flex", flex: 1, flexDirection: wide() ? "row" : "column" }}>
      {!searching() && (index() || wide()) &&
        <Scroll testID="settings-index" scrollbar={showScrollbars}
          style={wide() ? { width: "40%", borderRightWidth: 1, borderRightColor: color.divider } : { flex: 1 }}
          contentStyle={{ paddingBottom: 100 }}>
          <Button accessibilityLabel="搜索设置" onPress={() => props.query.set("")}
            style={{ marginHorizontal: 16, marginBottom: 8, minHeight: 44, borderRadius: 24, backgroundColor: color.surface,
              flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 6 }}
            activeStyle={{ backgroundColor: color.divider }} hoverStyle={{ backgroundColor: color.surfaceContainerHigh }}>
            <HomeIcon name="search" />
            <Text style={{ color: color.text, fontSize: 14 }}>搜索</Text>
          </Button>
          <Each of={sections}>{(section) => {
            const selected = () => wide() && category(props.section()).id === section().id;
            return <Button accessibilityLabel={`设置分类 ${section().title}`} accessibilityHint={section().hint}
              selected={selected()} onPress={() => props.section.set(section().id)}
              style={{ flexDirection: "row", alignItems: "center", gap: 16, minHeight: 72, paddingHorizontal: 16,
                paddingVertical: 10, backgroundColor: selected() ? color.surface : "transparent" }}
              activeStyle={{ backgroundColor: color.divider }} hoverStyle={{ backgroundColor: color.surface }}
              focusVisibleStyle={{ backgroundColor: color.divider }}>
              <LineIcon size={24} stroke={selected() ? color.accent : color.text} path={section().path} />
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text style={{ fontSize: 16, color: color.text }}>{section().title}</Text>
                <Text style={{ fontSize: 12, lineHeight: 17, color: color.secondary }}>{section().hint}</Text>
              </View>
            </Button>;
          }}</Each>
        </Scroll>}
      <Each of={index() || (searching() && !keyword()) ? [] : [searching() ? "results" : props.section()]} key={(id) => id}>{() => {
        const motion = enterStyle("page");
        return <Scroll testID="settings-detail" scrollbar={showScrollbars}
          style={{ flex: 1, minWidth: 0, ...motion }} contentStyle={{ alignItems: "center", padding: 16 }}>
        <View style={{ width: "100%", maxWidth: 680, gap: 16 }}>
          {status() ? (
            <>
              {showProfile() && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: color.surface,
                  borderRadius: 20, padding: 12 }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                    <Text style={{ color: color.text, fontSize: 15 }}>账号与备份</Text>
                    <Text style={{ color: color.secondary, fontSize: 12, numberOfLines: 1 }}>
                      {status()?.roles[0] ? `主账号 · ${status()?.roles[0]}` : "扫码登录、分配用途或导入备份"}
                    </Text>
                  </View>
                  <Action label="管理" accessibilityLabel="管理账号与备份" disabled={busy()} run={props.profile} />
                </View>
              )}
              {showBlacklist() && (
                <View style={{ alignItems: "flex-start", paddingHorizontal: 8, paddingVertical: 4 }}>
                  {status()?.roles[0] ? <Action label="管理黑名单" disabled={busy()} run={props.manageBlacklist} />
                    : <Text style={{ color: color.secondary, padding: 6, fontSize: 13 }}>指定主账号后可管理黑名单</Text>}
                </View>
              )}
              {!showProfile() && !showBlacklist() && !showDanmaku() && !showDiagnostics() && !results().length && (
                <Text style={{ color: color.secondary, textAlign: "center", padding: 24 }}>没有匹配的设置</Text>
              )}
              <Each of={results()}>
                {(group) => (
                  <View style={{ gap: 8 }}>
                    <Text style={{ color: color.accent, fontSize: 14, fontWeight: "600", paddingHorizontal: 12 }}>
                      {group().title}
                    </Text>
                    <View style={{ backgroundColor: color.surface, borderRadius: 20, paddingVertical: 4 }}>
                      {group().id === "appearance" && showThemeMode() && !props.themeVisible() && (
                        <ThemeModeMenu {...themeProps} />
                      )}
                      <Each of={group().items}>
                        {(item) => {
                          const enabled = () => status()?.preferences[item().name] ?? defaults[item().name] ?? true;
                          const disabled = () => busy() || (item().name === "checkCooperativeAuthors" &&
                            status()?.preferences.filterBlockedAuthors === false);
                          return (
                            <Switch accessibilityLabel={item().label} accessibilityHint={item().hint}
                              checked={enabled()} disabled={disabled()}
                              onChange={({ checked }) => void run({ [item().name]: checked })}
                              style={{ flexDirection: "row", alignItems: "center", minHeight: 52,
                                paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16 }}
                              hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}
                              trackStyle={{ display: "none" }}>
                              {item().name === "isPureBlackTheme" && <View style={{ paddingRight: 12 }}>
                                <LineIcon size={22} stroke={color.secondary} path="M12 2Q4 10 4 14a8 8 0 0 0 16 0Q20 10 12 2Z M12 2V22" />
                              </View>}
                              <View style={{ flex: 1, minWidth: 0, paddingRight: 12, gap: 4 }}>
                                <Text style={{ fontSize: 15, color: disabled() ? color.secondary : color.text }}>{item().label}</Text>
                                {!!item().hint && <Text style={{ fontSize: 12, lineHeight: 17, color: color.secondary }}>{item().hint}</Text>}
                              </View>
                              <SwitchArt checked={enabled()} disabled={disabled()} />
                            </Switch>
                          );
                        }}
                      </Each>
                      {group().id === "navigation" && <>
                        {showDefault() && <DisplayChoices title="默认启动页" labels={destinations.map(item => item.label)}
                          value={status()?.preferences.defaultHomePage ?? 0} disabled={busy()} change={defaultHomePage => void run({ defaultHomePage })} />}
                        <Each of={matchingBars()}>{bar => <Button accessibilityLabel={bar().label} accessibilityDescription={bar().hint}
                          disabled={busy()} onPress={() => { error.set(""); notice.set(""); props.barEditor.set(bar().key); }}
                          style={{ minHeight: 64, paddingHorizontal: 14, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 16 }}
                          hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
                          <LineIcon size={22} stroke={color.secondary} path="M3 6H5 M8 6H21 M3 12H5 M8 12H21 M3 18H5 M8 18H21" />
                          <View style={{ flex: 1, gap: 4 }}>
                            <Text style={{ color: color.text, fontSize: 15 }}>{bar().label}</Text>
                            <Text style={{ color: color.secondary, fontSize: 12 }}>{bar().hint}</Text>
                          </View>
                          <LineIcon size={18} stroke={color.secondary} path="M9 5L16 12L9 19" />
                        </Button>}</Each>
                      </>}
                      {group().id === "appearance" && showTheme() && (
                        <ThemeRow {...themeProps} open={() => props.themeVisible.set(true)} />
                      )}
                      {group().id === "appearance" && showWidths() && (
                        <Button accessibilityLabel={widthTitle} accessibilityDescription={widthSummary()} hasPopup
                          expanded={popup() === "widths"} disabled={busy()} onPress={() => { error.set(""); popup.set("widths"); }}
                          style={{ minHeight: 64, paddingHorizontal: 14, paddingVertical: 10, flexDirection: "row",
                            alignItems: "center", gap: 12, borderRadius: 16 }}
                          hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
                          <LineIcon size={22} stroke={color.secondary} path="M3 4H21V20H3Z M9 4V20 M15 4V20" />
                          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                            <Text style={{ color: color.text, fontSize: 15 }}>{widthTitle}</Text>
                            <Text style={{ color: color.secondary, fontSize: 12, lineHeight: 17 }}>{widthSummary()}。宽度越小列数越多。</Text>
                          </View>
                        </Button>
                      )}
                      {group().id === "appearance" && showDisplayMode() && (
                        <Button accessibilityLabel="屏幕帧率" hasPopup expanded={popup() === "display"} disabled={busy()}
                          onPress={() => { error.set(""); popup.set("display"); }}
                          style={{ minHeight: 52, paddingHorizontal: 14, flexDirection: "row", alignItems: "center",
                            gap: 12, borderRadius: 16 }}
                          hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
                          <LineIcon size={22} stroke={color.secondary} path="M2 4H22V18H2Z M7 21H17 M5 12H8L11 7L14 15L16 10H19" />
                          <Text style={{ color: color.text, fontSize: 15 }}>屏幕帧率</Text>
                        </Button>
                      )}
                      {group().id === "playback" && showFit() && (
                        <View style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
                          <VideoFitMenu value={status()?.preferences.cacheVideoFit ?? 1} disabled={busy()}
                            change={(cacheVideoFit) => void run({ cacheVideoFit })} />
                        </View>
                      )}
                      {group().id === "playback" && showOrder() && (
                        <View style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
                          <PlaybackOrderMenu value={status()?.preferences.playRepeat ?? 0} disabled={busy()}
                            change={(playRepeat) => void run({ playRepeat })} />
                        </View>
                      )}
                      {group().id === "playback" && showSpeed() && (
                        <SpeedInput shortLabel title="默认播放倍速" value={status()?.preferences.speed ?? 1} values={controls().speedsList}
                          manage={() => { error.set(""); popup.set("speeds"); }}
                          disabled={busy()} change={(speed) => void run({ speed })} />
                      )}
                      {group().id === "quality" && showVideoQuality() && (
                        <Presets title="默认画质" values={[16, 32, 64, 74, 80, 112, 116, 120]} format={qualityLabel}
                          value={controls().defaultVideoQa} disabled={busy()} change={(defaultVideoQa) => void run({ defaultVideoQa })} />
                      )}
                      {group().id === "quality" && showAudioQuality() && (
                        <Presets title="默认音质" values={[30216, 30232, 30280]}
                          format={(id) => id === 30216 ? "64K" : id === 30232 ? "132K" : id === 30280 ? "192K" : "最高可用 AAC"}
                          value={controls().defaultAudioQa} disabled={busy()} change={(defaultAudioQa) => void run({ defaultAudioQa })} />
                      )}
                      {group().id === "controls" && showFastSeek() && (
                        <Presets title="双击快进/快退时长" values={[5, 10, 15]} suffix=" 秒" value={controls().fastForBackwardDuration}
                          disabled={busy()} change={(fastForBackwardDuration) => void run({ fastForBackwardDuration })} />
                      )}
                      {group().id === "controls" && showHoldSpeed() && !controls().enableAutoLongPressSpeed && (
                        <SpeedInput title="默认长按倍速" value={controls().longPressSpeedDefault} values={controls().speedsList}
                          disabled={busy()} change={(longPressSpeedDefault) => void run({ longPressSpeedDefault })} />
                      )}
                      {group().id === "swipe" && showSlide() && (
                        <Presets title="滑动快进/快退时长" values={[25, 50, 90, 100]} suffix={controls().useRelativeSlide ? "%" : " 秒"}
                          value={controls().sliderOffset} disabled={busy()} change={(sliderOffset) => void run({ sliderOffset })} />
                      )}
                      {group().id === "fullscreen" && showProgress() && (
                        <DisplayChoices title="底部进度条展示" labels={progressModes} value={controls().btmProgressBehavior}
                          disabled={busy()} change={(btmProgressBehavior) => void run({ btmProgressBehavior })} />
                      )}
                      {group().id === "subtitles" && showSubtitles() && (
                        <DisplayChoices title="自动启用字幕" labels={subtitleModes} value={controls().subtitlePreferenceV2}
                          disabled={busy()} change={(subtitlePreferenceV2) => void run({ subtitlePreferenceV2 })} />
                      )}
                      {group().id === "subtitles" && showSubtitleStyle() && (
                        <SubtitleSettings value={controls()} disabled={busy()} change={(patch) => void run(patch)} />
                      )}
                      {group().id === "fullscreen" && showOrientation() && (
                        <DisplayChoices title="全屏方向" labels={fullscreenModes} value={controls().fullScreenMode}
                          disabled={busy()} change={(fullScreenMode) => void run({ fullScreenMode })} />
                      )}
                    </View>
                  </View>
                )}
              </Each>
              {showDanmaku() && <View style={{ gap: 8 }}>
                <Text style={{ color: color.accent, fontSize: 14, fontWeight: "600", paddingHorizontal: 12 }}>弹幕设置</Text>
                <View style={{ backgroundColor: color.surface, borderRadius: 20, padding: 8 }}>
                  {showRules() && (status()?.roles[0] ?
                    <Action label="管理弹幕屏蔽" disabled={busy()} run={props.manageRules} /> :
                    <Text style={{ color: color.secondary }}>指定主账号后可管理弹幕屏蔽</Text>)}
                  {matches(danmakuSearch) && <DanmakuMenu value={danmakuValues(status()?.preferences)} query={keyword()} disabled={busy()}
                    change={(patch) => void run(patch)} />}
                </View>
              </View>}
            </>
          ) : busy() && <Loading label="正在读取设置…" />}
          {showDiagnostics() && <View style={{ flexDirection: "row", alignItems: "center", gap: 8,
            backgroundColor: color.surface, borderRadius: 20, padding: 12 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={{ color: color.text, fontSize: 15 }}>日志与诊断</Text>
              <Text style={{ color: color.secondary, fontSize: 12 }}>日志等级、性能记录和诊断导出</Text>
            </View>
            <Action label="查看" accessibilityLabel="查看日志与诊断" run={props.diagnostics} />
          </View>}
        </View>
        </Scroll>;
      }}</Each>
      </View>
    </View>
  );
}
