import { cleanup, host, Scroll, signal, Text, View } from "nsh";
import { Action, color } from "./Controls";
import { profileStatus, type AccountStatus, type Preferences } from "./Profile";

const toggles = [
  { name: "autoplay", label: "打开视频时自动播放" },
  { name: "resumePart", label: "恢复上次播放的分 P" },
  { name: "filterBlockedAuthors", label: "按主账号黑名单过滤作者" },
] as const;
const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export function Settings(props: { onChange: (next: AccountStatus) => void }) {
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
    <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16 }}>
      <View style={{ width: "100%", maxWidth: 680, gap: 12 }}>
        {error() && (
          <View style={{ alignItems: "flex-start", gap: 8 }}>
            <Text style={{ color: color.text }}>{error()}</Text>
            <Action label="刷新设置" disabled={busy()} run={() => void run()} />
          </View>
        )}
        {status() ? (
          <>
            <Each of={toggles}>
              {(item) => {
                const enabled = () => status()?.preferences[item().name] ?? true;
                return (
                  <View style={{
                    flexDirection: "row", gap: 12, alignItems: "center", minHeight: 58,
                    borderBottomWidth: 1, borderBottomColor: color.divider,
                  }}>
                    <Text style={{ flex: 1, minWidth: 0, color: color.text }}>{item().label}</Text>
                    <Action label={enabled() ? "已开启" : "已关闭"} primary={enabled()} disabled={busy()}
                      accessibilityLabel={`${item().label}，${enabled() ? "已开启" : "已关闭"}`}
                      run={() => void run({ [item().name]: !enabled() })} />
                  </View>
                );
              }}
            </Each>
            <Text style={{ color: color.text, fontSize: 16, fontWeight: "600" }}>
              {`默认播放倍速 · ${status()?.preferences.speed ?? 1}×`}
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
