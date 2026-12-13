import { cleanup, host, List, signal, Text, View } from "nsh";
import { Progress } from "nsh/base";
import { Action, color } from "./Controls";
import { LegacyDownloads } from "./LegacyDownloads";

export type DownloadJob = { source: string; cid: string; quality: number; title: string; part: string };
type Transfer = { bytes: number; total: number };
type Row = Transfer & {
  id: string; job: DownloadJob;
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
      {notice().key === key() && !!notice().text &&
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
  const active = signal<Row | undefined>(undefined);
  const progress = signal<Transfer | null>(null);
  const transfer = (row: Row) => row.running ? progress() ?? row : row;
  const error = signal("");
  const notice = signal("");
  const pending = signal("");
  const refreshing = signal(false);
  const confirm = signal("");
  let alive = true;
  let revision = 0;
  let next: ReturnType<typeof setTimeout> | undefined;
  const invalidate = () => {
    ++revision;
    clearTimeout(next);
  };
  cleanup(() => { alive = false; invalidate(); });
  const refresh = async (running?: Row) => {
    if (!alive || pending()) return;
    invalidate();
    const request = revision;
    if (!running) refreshing.set(true);
    try {
      if (running) {
        const update = await query<Transfer | null>({ action: "downloadProgress", id: running.id });
        if (request !== revision) return;
        if (update) {
          progress.set(update);
          error.set("");
          return;
        }
        // The worker has stopped. Reconcile completion, pause or failure once.
        refreshing.set(true);
      }
      const result = await query<Row[]>({ action: "downloadJobs" });
      if (request !== revision) return;
      progress.set(null);
      active.set(result.find((row) => row.running));
      rows.set(result);
      error.set("");
    } catch (failure) {
      if (request === revision) error.set(message(failure));
    } finally {
      if (request === revision) {
        refreshing.set(false);
        const current = active();
        if (current) next = setTimeout(() => void refresh(current), 1000);
      }
    }
  };
  const command = async (action: Command, id: string) => {
    if (!alive || pending()) return;
    invalidate();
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
  return (
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      <View style={{ alignItems: "flex-start" }}>
        <Action label="刷新下载" disabled={refreshing() || !!pending()} run={() => void refresh()} />
      </View>
      {!!error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {!!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
      {!error() && !rows()?.length &&
        <Text style={{ color: color.secondary }}>{rows() ? "从视频或剧集详情添加下载" : "正在读取下载…"}</Text>}
      <List each={rows() ?? []} keyExtractor={(row) => row.id} estimatedItemSize={144}
        style={{ flex: 1 }} contentStyle={{ gap: 10 }}>
        {(row) => (
          <View style={{
            padding: 12, gap: 8, borderRadius: 10, borderWidth: 1, borderColor: color.divider,
          }}>
            <Text style={{ color: color.text, fontSize: 16, fontWeight: "600", numberOfLines: 2 }}>{row().job.title}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 4 }}>
              <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1, flexShrink: 1 }}>{row().job.part}</Text>
              <Text style={{ color: row().completed ? color.accent : color.secondary, fontSize: 13 }}>
                {row().completed ? "可离线播放" : row().stopping ? "正在暂停" : row().running ? "下载中" : "已暂停"}
              </Text>
            </View>
            {!row().completed && (
              <View style={{ gap: 4 }}>
                {transfer(row()).total > 0 && <Progress
                  value={transfer(row()).bytes / transfer(row()).total * 100} accessibilityLabel="下载进度"
                  trackStyle={{ height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: color.divider }}
                  indicatorStyle={{ height: "100%", backgroundColor: color.accent }}
                />}
                <Text style={{ color: color.secondary, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                  {`${size(transfer(row()).bytes)}${transfer(row()).total > 0 ? ` / ${size(transfer(row()).total)}` : ""}`}
                </Text>
              </View>
            )}
            {row().error && <Text style={{ color: color.secondary }}>{row().error}</Text>}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {row().completed ? <Action label="离线播放" primary run={() => props.open(`offline:${row().id}`)} />
                : row().running ? <Action label="暂停" disabled={!!pending() || row().stopping}
                  run={() => void command("pauseDownload", row().id)} />
                : <Action label="继续下载" disabled={!!pending() || !!active()}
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
