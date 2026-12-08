import { cleanup, host, List, signal, Text, View } from "nsh";
import { Action, color } from "./Controls";

type Download = { id: string; title: string; part: string | null; completed: boolean; updatedAt: number };
type Index = { entries: Download[]; skipped: number; truncated: boolean };

export function LegacyDownloads() {
  const index = signal<Index | null>(null);
  const busy = signal(false);
  const error = signal("");
  let alive = true;
  cleanup(() => { alive = false; });

  const scan = async () => {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const result = await host.call<Index | null>("legacy.downloads", undefined, { timeout: 0 });
      if (!alive || !result) return;
      result.entries.sort((a, b) => b.updatedAt - a.updatedAt);
      const unique = new Map<string, Download>();
      for (const row of result.entries) {
        if (!unique.has(row.id)) unique.set(row.id, row);
      }
      index.set({ ...result, entries: [...unique.values()] });
    } catch (failure) {
      if (alive) error.set(failure instanceof Error ? failure.message : "无法读取下载目录");
    } finally {
      if (alive) busy.set(false);
    }
  };

  return (
    <View style={{ padding: 16, gap: 10, flex: 1 }}>
      <View style={{ alignItems: "flex-start" }}>
        <Action label="选择旧版 download 目录" disabled={busy()} run={() => void scan()} />
      </View>
      {busy() && <Text style={{ color: color.secondary }}>正在读取目录…</Text>}
      {error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {index() && (
        <>
          <Text style={{ color: color.secondary }}>
            {`读取 ${index()!.entries.length} 项，跳过 ${index()!.skipped} 项${index()!.truncated ? "，目录过大，仅显示已扫描项目" : ""}`}
          </Text>
          <List each={index()!.entries} estimatedItemSize={62} keyExtractor={(row) => row.id} style={{ flex: 1 }}>
            {(row) => (
              <View style={{ minHeight: 62, justifyContent: "center", borderBottomWidth: 1, borderBottomColor: color.divider }}>
                <Text style={{ color: color.text }}>{row().title}</Text>
                <Text style={{ color: color.secondary }}>
                  {`${row().part ? `${row().part} · ` : ""}${row().completed ? "媒体文件齐全" : "未完成或缺少媒体文件"}`}
                </Text>
              </View>
            )}
          </List>
        </>
      )}
    </View>
  );
}
