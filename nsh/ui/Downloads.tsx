import { cleanup, host, List, signal, Text, View } from "nsh";
import { Action, color } from "./Controls";
import { LegacyDownloads } from "./LegacyDownloads";

export type DownloadJob = { source: string; cid: string; quality: number; title: string; part: string };
type Row = {
  id: string; job: DownloadJob; bytes: number; total: number;
  completed: boolean; running: boolean; stopping: boolean; error: string | null;
};
type Command = "startDownload" | "pauseDownload" | "removeDownload";
const query = <T,>(request: object) => host.call<T>("vod.query", request);
const message = (error: unknown) => error instanceof Error ? error.message : "下载操作失败";
const size = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

export function DownloadVideo(props: { job?: DownloadJob }) {
  const busy = signal(false);
  const notice = signal({ key: "", text: "" });
  const key = () => props.job ? `${props.job.source}:${props.job.cid}:${props.job.quality}` : "";
  let alive = true;
  cleanup(() => { alive = false; });
  const add = async () => {
    const job = props.job;
    if (!job || busy()) return;
    const owner = key();
    let id: string | undefined;
    busy.set(true);
    notice.set({ key: owner, text: "" });
    try {
      id = await query<string>({ action: "createDownload", job });
      await query({ action: "startDownload", id });
      if (alive) notice.set({ key: owner, text: "已加入下载，可在下载页查看" });
    } catch (error) {
      if (alive) notice.set({
        key: owner, text: id ? `已保存任务。${message(error)}` : message(error),
      });
    } finally {
      if (alive) busy.set(false);
    }
  };
  return (
    <View style={{ gap: 6, alignItems: "flex-start" }}>
      <Action label={busy() ? "正在准备下载…" : "下载当前画质"}
        disabled={!props.job || busy()} run={() => void add()} />
      {notice().key === key() && notice().text &&
        <Text style={{ color: color.secondary }}>{notice().text}</Text>}
    </View>
  );
}

export function Downloads(props: { open: (address: string) => void }) {
  const legacy = signal(false);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingTop: 12 }}>
        <Action label="我的下载" primary={!legacy()} run={() => legacy.set(false)} />
        <Action label="旧版目录" primary={legacy()} run={() => legacy.set(true)} />
      </View>
      {legacy() ? <LegacyDownloads open={props.open} /> : <ManagedDownloads open={props.open} />}
    </View>
  );
}

function ManagedDownloads(props: { open: (address: string) => void }) {
  const rows = signal<Row[] | null>(null);
  const error = signal("");
  const notice = signal("");
  const pending = signal("");
  const refreshing = signal(false);
  const confirm = signal("");
  let alive = true;
  let revision = 0;
  let next: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => { alive = false; clearTimeout(next); });
  const refresh = async () => {
    if (!alive || refreshing() || pending()) return;
    clearTimeout(next);
    refreshing.set(true);
    const request = revision;
    try {
      const result = await query<Row[]>({ action: "downloadJobs" });
      if (!alive || request !== revision) return;
      rows.set(result);
      error.set("");
    } catch (failure) {
      if (alive && request === revision) error.set(message(failure));
    } finally {
      if (alive) {
        refreshing.set(false);
        if (request !== revision || rows()?.some((row) => row.running)) {
          next = setTimeout(() => void refresh(), 1000);
        }
      }
    }
  };
  const command = async (action: Command, id: string) => {
    if (pending()) return;
    ++revision;
    pending.set(id);
    confirm.set("");
    notice.set("");
    try {
      await query({ action, id });
    } catch (failure) {
      if (alive) notice.set(message(failure));
    } finally {
      if (alive) {
        pending.set("");
        void refresh();
      }
    }
  };
  void refresh();
  const progress = (row: Row) => {
    if (row.completed) return "可离线播放";
    const state = row.stopping ? "正在暂停" : row.running ? "下载中" : "已暂停";
    return `${state} · ${size(row.bytes)}${row.total > 0 ? ` / ${size(row.total)}` : ""}`;
  };
  return (
    <View style={{ flex: 1, padding: 16, gap: 8 }}>
      <View style={{ alignItems: "flex-start" }}>
        <Action label="刷新下载" disabled={refreshing() || !!pending()} run={() => void refresh()} />
      </View>
      {error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
      {!error() && !rows()?.length &&
        <Text style={{ color: color.secondary }}>{rows() ? "从视频或剧集详情添加下载" : "正在读取下载…"}</Text>}
      <List each={rows() ?? []} keyExtractor={(row) => row.id} estimatedItemSize={116} style={{ flex: 1 }}>
        {(row) => (
          <View style={{ minHeight: 110, paddingVertical: 8, gap: 6, borderBottomWidth: 1, borderBottomColor: color.divider }}>
            <Text style={{ color: color.text, numberOfLines: 2 }}>{row().job.title}</Text>
            <Text style={{ color: color.secondary, numberOfLines: 2 }}>
              {`${row().job.part} · ${progress(row())}`}
            </Text>
            {row().error && <Text style={{ color: color.secondary }}>{row().error}</Text>}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {row().completed ? <Action label="离线播放" run={() => props.open(`offline:${row().id}`)} />
                : row().running ? <Action label="暂停" disabled={!!pending() || row().stopping}
                  run={() => void command("pauseDownload", row().id)} />
                : <Action label="继续下载" disabled={!!pending() || !!rows()?.some((item) => item.running)}
                  run={() => void command("startDownload", row().id)} />}
              {!row().running && (confirm() === row().id
                ? <>
                  <Action label="确认删除" disabled={!!pending()} run={() => void command("removeDownload", row().id)} />
                  <Action label="取消" run={() => confirm.set("")} />
                </>
                : <Action label="删除" disabled={!!pending()} run={() => confirm.set(row().id)} />)}
            </View>
          </View>
        )}
      </List>
    </View>
  );
}
