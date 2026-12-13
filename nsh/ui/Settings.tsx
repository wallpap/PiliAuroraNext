import { cleanup, host, Scroll, signal, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { Action, color } from "./Controls";
import { profileStatus, type AccountStatus, type Preferences } from "./Profile";

const toggles = [
  { name: "autoplay", label: "打开视频时自动播放" },
  { name: "resumePart", label: "恢复上次播放的分 P" },
  { name: "filterBlockedAuthors", label: "按主账号黑名单过滤作者" },
  { name: "checkCooperativeAuthors", label: "检查合作视频作者" },
  { name: "recordSearchHistory", label: "记录本机搜索历史" },
  { name: "searchSuggestion", label: "在线搜索联想" },
] as const;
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
            <Each of={toggles}>
              {(item) => {
                const enabled = () => status()?.preferences[item().name] ?? (item().name !== "searchSuggestion");
                return (
                  <Switch accessibilityLabel={item().label} checked={enabled()} disabled={busy() || (item().name === "checkCooperativeAuthors" &&
                    status()?.preferences.filterBlockedAuthors === false)}
                    onChange={({ checked }) => void run({ [item().name]: checked })}
                    style={{
                      flexDirection: "row-reverse", gap: 12, alignItems: "center", minHeight: 52,
                      borderBottomWidth: 1, borderBottomColor: color.divider,
                    }}
                    focusVisibleStyle={{ borderBottomColor: color.accent }}
                    trackStyle={{
                      width: 42, height: 24, padding: 3, borderRadius: 12, justifyContent: "center",
                      backgroundColor: enabled() ? color.accent : color.divider,
                      alignItems: enabled() ? "flex-end" : "flex-start",
                    }}
                    thumbStyle={{ width: 18, height: 18, borderRadius: 9, backgroundColor: enabled() ? color.background : color.text }}>
                    <Text style={{ flex: 1, minWidth: 0, color: color.text }}>{item().label}</Text>
                  </Switch>
                );
              }}
            </Each>
            <Text style={{ color: color.secondary, fontSize: 13 }}>
              合作视频缺少作者名单时会额外查询详情。关闭检查后只过滤主投稿者。
            </Text>
            <Text style={{ color: color.secondary, fontSize: 13 }}>
              搜索历史由本机账号共用，关闭记录不会删除旧词。可在首页「搜索历史」中清空。
            </Text>
            <Text style={{ color: color.secondary, fontSize: 13 }}>
              在线联想默认关闭。开启后，输入普通关键词时会在提交前使用推荐账号向哔哩哔哩查询。
            </Text>
            {status()?.roles[0] ? (
              <View style={{ alignItems: "flex-start" }}>
                <Action label="管理黑名单" disabled={busy()} run={props.manageBlacklist} />
              </View>
            ) : <Text style={{ color: color.secondary }}>指定主账号后可管理黑名单</Text>}
            <Text style={{ color: color.text, fontSize: 16, fontWeight: "600" }}>
              默认播放倍速
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <Each of={speeds}>
                {(speed) => <Action label={`${speed()}×`} primary={(status()?.preferences.speed ?? 1) === speed()}
                  disabled={busy()} run={() => void run({ speed: speed() })} />}
              </Each>
            </View>
          </>
        ) : busy() && <Text style={{ color: color.secondary }}>正在读取设置…</Text>}
      </View>
    </Scroll>
  );
}
