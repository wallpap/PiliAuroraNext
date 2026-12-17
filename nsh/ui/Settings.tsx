import { cleanup, host, Scroll, signal, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { SwitchArt } from "./Paint";
import { Action, color } from "./Controls";
import { profileStatus, type AccountStatus, type Preferences } from "./Profile";

type ToggleKey = Exclude<keyof Preferences, "speed">;
const groups: { id: "playback" | "filter" | "search"; title: string; items: { name: ToggleKey; label: string; hint?: string }[] }[] = [
  { id: "playback", title: "播放", items: [
    { name: "autoplay", label: "打开视频时自动播放" },
    { name: "resumePart", label: "恢复上次播放的分 P" },
  ] },
  { id: "filter", title: "内容过滤", items: [
    { name: "filterBlockedAuthors", label: "按主账号黑名单过滤作者" },
    { name: "checkCooperativeAuthors", label: "检查合作视频作者", hint: "缺少作者名单时额外查询详情。关闭后只检查主投稿者。" },
  ] },
  { id: "search", title: "搜索", items: [
    { name: "recordSearchHistory", label: "记录本机搜索历史", hint: "本机账号共用。关闭不会删除旧记录，可在「搜索历史」清空。" },
    { name: "searchSuggestion", label: "在线搜索联想", hint: "开启后，输入关键词时会使用推荐账号向哔哩哔哩查询。" },
  ] },
];
const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export function Settings(props: { onChange: (next: AccountStatus) => void; manageBlacklist: () => void }) {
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
            <Each of={groups}>
              {(group) => (
                <View style={{ gap: 8 }}>
                  <Text style={{ color: color.accent, fontSize: 14, fontWeight: "600", paddingHorizontal: 12 }}>
                    {group().title}
                  </Text>
                  <View style={{ backgroundColor: color.surface, borderRadius: 20, paddingVertical: 4 }}>
                    <Each of={group().items}>
                      {(item) => {
                        const enabled = () => status()?.preferences[item().name] ?? (item().name !== "searchSuggestion");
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
                    {group().id === "filter" && (
                      <View style={{ alignItems: "flex-start", paddingHorizontal: 8, paddingVertical: 4 }}>
                        {status()?.roles[0] ? <Action label="管理黑名单" disabled={busy()} run={props.manageBlacklist} />
                          : <Text style={{ color: color.secondary, padding: 6, fontSize: 13 }}>指定主账号后可管理黑名单</Text>}
                      </View>
                    )}
                    {group().id === "playback" && (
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
          </>
        ) : busy() && <Text style={{ color: color.secondary }}>正在读取设置…</Text>}
      </View>
    </Scroll>
  );
}
