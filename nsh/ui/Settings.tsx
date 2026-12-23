import { cleanup, host, Scroll, signal, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { danmakuValues, type DanmakuOptions } from "./Danmaku";
import { DanmakuMenu, danmakuSearch } from "./DanmakuMenu";
import { SwitchArt } from "./Paint";
import { repeatLabels } from "./PlaybackOrder";
import { PlaybackOrderMenu } from "./PlaybackOrderMenu";
import { fitLabels, VideoFitMenu } from "./VideoFit";
import { Action, color, Loading } from "./Controls";
import { profileStatus, type AccountStatus, type Preferences } from "./Profile";

type ToggleKey = Exclude<keyof Preferences, "speed" | "playRepeat" | "cacheVideoFit" | keyof DanmakuOptions>;
const groups: { id: "playback" | "filter" | "search" | "appearance"; title: string; items: { name: ToggleKey; label: string; hint?: string }[] }[] = [
  { id: "playback", title: "播放", items: [
    { name: "autoplay", label: "打开视频时自动播放" },
    { name: "resumePart", label: "恢复上次播放的分 P" },
  ] },
  { id: "appearance", title: "外观", items: [
    { name: "isPureBlackTheme", label: "纯黑主题", hint: "将深色页面的背景改为纯黑，保留卡片层次。" },
  ] },
  { id: "filter", title: "内容过滤", items: [
    { name: "filterBlockedAuthors", label: "按主账号黑名单过滤作者" },
    { name: "hideInvalidSubscriptionVideos", label: "隐藏订阅中的失效视频", hint: "清理订阅时在本机隐藏失效视频，关闭并刷新后恢复显示。" },
    { name: "checkCooperativeAuthors", label: "检查合作视频作者", hint: "缺少作者名单时额外查询详情。关闭后只检查主投稿者。" },
  ] },
  { id: "search", title: "搜索", items: [
    { name: "recordSearchHistory", label: "记录本机搜索历史", hint: "本机账号共用。关闭不会删除旧记录，可在「搜索历史」清空。" },
    { name: "searchSuggestion", label: "在线搜索联想", hint: "开启后，输入关键词时会使用推荐账号向哔哩哔哩查询。" },
    { name: "enableHotKey", label: "大家都在搜", hint: "在搜索页展示热搜词和完整榜单。" },
    { name: "enableSearchRcmd", label: "搜索发现", hint: "在搜索页展示推荐搜索词。" },
  ] },
];
const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export function Settings(props: {
  onChange: (next: AccountStatus) => void; manageRules: () => void; manageBlacklist: () => void; profile: () => void;
  query: { (): string; set: (value: string) => void };
}) {
  const matches = (text: string) => text.toLowerCase().includes(props.query().trim().toLowerCase());
  const showProfile = () => matches("账号与备份 扫码登录 用途 导入 导出");
  const showSpeed = () => matches("播放 默认播放倍速 速度");
  const showFit = () => matches("播放 画面比例 " + fitLabels.join(" "));
  const showOrder = () => matches("播放顺序 " + repeatLabels.join(" "));
  const showRules = () => matches("弹幕设置 管理弹幕屏蔽 关键词 正则表达式 用户 UID");
  const showDanmaku = () => matches(danmakuSearch) || showRules();
  const showBlacklist = () => matches("内容过滤 管理黑名单");
  const results = () => groups.map((group) => ({
    ...group,
    items: group.items.filter((item) => matches([group.title, item.label, item.hint].join(" "))),
  })).filter((group) => group.items.length || (group.id === "filter" && showBlacklist()) ||
    (group.id === "playback" && (showSpeed() || showOrder() || showFit())));
  const status = signal<AccountStatus | null>(null);
  const busy = signal(false);
  const error = signal("");
  let alive = true;
  cleanup(() => { alive = false; });
  const run = async (preferences?: Partial<Preferences>) => {
    if (busy()) return;
    const current = status();
    if (preferences && !current) return;
    busy.set(true);
    error.set("");
    try {
      const next = preferences && current
        ? await host.call<AccountStatus>("profile.command", { action: "setPreferences", revision: current.revision, preferences })
        : await profileStatus();
      props.onChange(next);
      if (alive) status.set(next);
    } catch (failure) {
      if (alive) error.set(failure instanceof Error ? failure.message : "保存设置失败");
    } finally {
      if (alive) busy.set(false);
    }
  };
  void run();

  return (
    <View style={{ flex: 1, flexDirection: "column" }}>
      <View style={{ width: "100%", maxWidth: 712, alignSelf: "center", paddingHorizontal: 16,
        paddingTop: 12, flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Input accessibilityLabel="搜索设置" placeholder="搜索设置" value={props.query()}
          onChange={({ value }) => props.query.set(value)}
          style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 16, borderRadius: 22,
            color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary }} />
        {!!props.query() && <Action quiet label="清除" accessibilityLabel="清除设置搜索" run={() => props.query.set("")} />}
      </View>
      <Scroll style={{ flex: 1 }} contentStyle={{ alignItems: "center", padding: 16 }}>
        <View style={{ width: "100%", maxWidth: 680, gap: 16 }}>
          {!!error() && (
            <View style={{ alignItems: "flex-start", gap: 8 }}>
              <Text style={{ color: color.text }}>{error()}</Text>
              <Action label="刷新设置" disabled={busy()} run={() => void run()} />
            </View>
          )}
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
              {!showProfile() && !showDanmaku() && !results().length && (
                <Text style={{ color: color.secondary, textAlign: "center", padding: 24 }}>没有匹配的设置</Text>
              )}
              <Each of={results()}>
                {(group) => (
                  <View style={{ gap: 8 }}>
                    <Text style={{ color: color.accent, fontSize: 14, fontWeight: "600", paddingHorizontal: 12 }}>
                      {group().title}
                    </Text>
                    <View style={{ backgroundColor: color.surface, borderRadius: 20, paddingVertical: 4 }}>
                      <Each of={group().items}>
                        {(item) => {
                          const enabled = () => status()?.preferences[item().name] ?? !["searchSuggestion", "isPureBlackTheme", "hideInvalidSubscriptionVideos"].includes(item().name);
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
                              <View style={{ flex: 1, minWidth: 0, paddingRight: 12, gap: 4 }}>
                                <Text style={{ fontSize: 15, color: disabled() ? color.secondary : color.text }}>{item().label}</Text>
                                {!!item().hint && <Text style={{ fontSize: 12, lineHeight: 17, color: color.secondary }}>{item().hint}</Text>}
                              </View>
                              <SwitchArt checked={enabled()} disabled={disabled()} />
                            </Switch>
                          );
                        }}
                      </Each>
                      {group().id === "filter" && showBlacklist() && (
                        <View style={{ alignItems: "flex-start", paddingHorizontal: 8, paddingVertical: 4 }}>
                          {status()?.roles[0] ? <Action label="管理黑名单" disabled={busy()} run={props.manageBlacklist} />
                            : <Text style={{ color: color.secondary, padding: 6, fontSize: 13 }}>指定主账号后可管理黑名单</Text>}
                        </View>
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
                        <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 4 }}>
                          <Text style={{ color: color.text, fontSize: 15 }}>默认播放倍速</Text>
                          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                            <Each of={speeds}>
                              {(speed) => {
                                const selected = () => (status()?.preferences.speed ?? 1) === speed();
                                return <View style={{ width: "25%" }}>
                                  <Action compact label={`${speed()}×`} selected={selected()} primary={selected()}
                                    disabled={busy()} run={() => void run({ speed: speed() })} />
                                </View>;
                              }}
                            </Each>
                          </View>
                        </View>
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
                  {matches(danmakuSearch) && <DanmakuMenu value={danmakuValues(status()?.preferences)} query={props.query()} disabled={busy()}
                    change={(patch) => void run(patch)} />}
                </View>
              </View>}
            </>
          ) : busy() && <Loading label="正在读取设置…" />}
        </View>
      </Scroll>
    </View>
  );
}
