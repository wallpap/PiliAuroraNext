import { cleanup, host, List, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color } from "./Controls";

type Download = { id: string; title: string; part: string | null; completed: boolean };
type Index = { entries: Download[]; skipped: number; truncated: boolean };

export function LegacyDownloads(props: { open: (address: string) => void }) {
  const index = signal<Index | null>(null);
  const filter = signal("");
  const busy = signal(false);
  const error = signal("");
  let alive = true;
  cleanup(() => { alive = false; });

  const load = async (pick: boolean) => {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const result = pick
        ? await host.call<Index | null>("legacy.downloads", undefined, { timeout: 0 })
        : await host.call<Index | null>("vod.query", { action: "offlineIndex" })
          ?? await host.call<Index | null>("legacy.restore");
      if (!alive || !result) return;
      index.set(result);
    } catch (failure) {
      if (alive) error.set(failure instanceof Error ? failure.message : "无法读取下载目录");
    } finally {
      if (alive) busy.set(false);
    }
  };
  void load(false);

  return (
    <View style={{ padding: 16, gap: 10, flex: 1 }}>
      <View style={{ alignItems: "flex-start" }}>
        <Action label="选择旧版 download 目录" disabled={busy()} run={() => void load(true)} />
      </View>
      {busy() && <Text style={{ color: color.secondary }}>正在读取目录…</Text>}
      {error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {index() && (
        <>
          <Text style={{ color: color.secondary }}>
            {`读取 ${index()!.entries.length} 项，跳过 ${index()!.skipped} 项${index()!.truncated ? "，目录过大，仅显示已扫描项目" : ""}`}
          </Text>
          <Input accessibilityLabel="搜索下载" placeholder="搜索下载" value={filter()} onChange={({ value }) => filter.set(value)}
            style={{ minHeight: 42, paddingHorizontal: 12, color: color.text, backgroundColor: color.surface }} />
          <List each={index()!.entries.filter((row) => `${row.title} ${row.part ?? ""}`.toLowerCase().includes(filter().trim().toLowerCase()))}
            estimatedItemSize={72} keyExtractor={(row) => row.id} style={{ flex: 1 }}>
            {(row) => (
              <View style={{
                minHeight: 72, flexDirection: "row", alignItems: "center", gap: 12,
                borderBottomWidth: 1, borderBottomColor: color.divider,
              }}>
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                  <Text style={{ color: color.text, numberOfLines: 2 }}>{row().title}</Text>
                  <Text style={{ color: color.secondary, numberOfLines: 1 }}>
                    {`${row().part ? `${row().part} · ` : ""}${row().completed ? "可离线播放" : "未完成或暂不可播放"}`}
                  </Text>
                </View>
                {row().completed && <Action label="播放" disabled={busy()} run={() => props.open(`offline:${row().id}`)} />}
              </View>
            )}
          </List>
        </>
      )}
    </View>
  );
}
