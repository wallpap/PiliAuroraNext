import { List, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color } from "./Controls";
import type { DownloadSession } from "./DownloadSession";
import { listViewport } from "./FilteredList";

type Props = { session: DownloadSession["directory"]; open: (address: string) => void };

export function LegacyDownloads(props: Props) {
  const { index, filter, position, busy, error, load, search } = props.session;
  void load();

  return (
    <View style={{ padding: 16, gap: 10, flex: 1 }}>
      <View style={{ alignItems: "flex-start" }}>
        <Action label="选择旧版 download 目录" disabled={busy()} run={() => void load(true)} />
      </View>
      {busy() && <Text style={{ color: color.secondary }}>正在读取目录…</Text>}
      {!!error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {index() && (
        <>
          <Text style={{ color: color.secondary }}>
            {`读取 ${index()!.entries.length} 项，跳过 ${index()!.skipped} 项${index()!.truncated ? "，目录过大，仅显示已扫描项目" : ""}`}
          </Text>
          <Input accessibilityLabel="搜索下载" placeholder="搜索下载" value={filter()} onChange={({ value }) => search(value)}
            style={{ minHeight: 42, paddingHorizontal: 12, color: color.text, backgroundColor: color.surface }} />
          <Each of={[position()]}>{() => <LegacyRows {...props} />}</Each>
        </>
      )}
    </View>
  );
}

function LegacyRows(props: Props) {
  const viewport = listViewport(props.session);
  return (
    <List {...viewport} each={props.session.items()} estimatedItemSize={72} keyExtractor={(row) => row.id} style={{ flex: 1 }}>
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
          {row().completed && <Action label="播放" testID={`legacy-play-${row().id}`} disabled={props.session.busy()}
            run={() => props.open(`offline:${row().id}`)} />}
        </View>
      )}
    </List>
  );
}
