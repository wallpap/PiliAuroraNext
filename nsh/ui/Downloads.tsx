import { cleanup, List, signal, Text, View } from "nsh";
import { Progress } from "nsh/base";
import { LibraryEmpty } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { Action, color, Tab } from "./Controls";
import { addDownload, type DownloadJob, type DownloadSession } from "./DownloadSession";
import { listViewport } from "./FilteredList";
import { qualityLabel } from "./PlayerSettings";
import { SheetChoice, VideoSheet } from "./VideoSheet";
import { LegacyDownloads } from "./LegacyDownloads";

const size = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

export function createVideoDownload(target: () => DownloadJob | undefined) {
  const busy = signal(false);
  const notice = signal({ key: "", text: "" });
  const key = (job = target()) => job ? `${job.source}:${job.cid}:${job.quality}` : "";
  let alive = true;
  cleanup(() => { alive = false; });
  const add = async (source: DownloadJob, quality: number) => {
    const job = target();
    if (!alive || !job || key(job) !== key(source) || busy()) return;
    const owner = key(job);
    busy.set(true);
    notice.set({ key: owner, text: "" });
    const text = await addDownload({ ...job, quality });
    if (!alive) return;
    notice.set({ key: owner, text });
    busy.set(false);
  };
  return { add, busy, message: () => notice().key === key() ? notice().text : "" };
}

export function DownloadSheet(props: {
  job?: DownloadJob; qualities?: number[]; close: () => void; add: (job: DownloadJob, quality: number) => void;
}) {
  const { job } = props;
  if (!job) return null;
  const choices = [...new Set([job.quality, ...(props.qualities ?? [])])].sort((a, b) => b - a);
  const selected = signal(job.quality);
  const valid = () => props.job?.source === job.source && props.job.cid === job.cid && props.job.quality === job.quality &&
    (selected() === job.quality || !!props.qualities?.includes(selected()));
  return (
    <VideoSheet title="下载画质" dismiss="取消下载" close={props.close}
      footer={<Action label={`确认下载 ${qualityLabel(selected())}`} primary disabled={!valid()} run={() => {
        if (!valid()) return;
        props.add(job, selected());
        props.close();
      }} />}>
      <View style={{ gap: 8 }}>
        <Text style={{ color: color.text, numberOfLines: 2 }}>{job.title}</Text>
        <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 2 }}>{job.part}</Text>
        <Each of={choices}>
          {(quality) => <SheetChoice label={`下载画质 ${qualityLabel(quality())}`} title={qualityLabel(quality())}
            hint={quality() === job.quality ? "当前播放画质" : undefined}
            selected={selected() === quality()} run={() => selected.set(quality())} />}
        </Each>
        {!valid() && <Text style={{ color: color.accent }}>播放源已变更，请重新选择下载画质。</Text>}
      </View>
    </VideoSheet>
  );
}

export function Downloads(props: { session: DownloadSession; open: (address: string) => void }) {
  const { legacy, managed, directory } = props.session;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingTop: 12 }}>
        <Tab label="我的下载" selected={!legacy()} run={() => legacy.set(false)} />
        <Tab label="旧版目录" selected={legacy()} run={() => legacy.set(true)} />
      </View>
      {legacy() ? <LegacyDownloads session={directory} open={props.open} />
        : <ManagedDownloads session={managed} open={props.open} />}
    </View>
  );
}

function ManagedDownloads(props: { session: DownloadSession["managed"]; open: (address: string) => void }) {
  const { rows, active, transfer, error, notice, busy, refresh, setVisible } = props.session;
  setVisible(true);
  cleanup(() => setVisible(false));
  const viewport = listViewport(props.session);
  const confirm = signal("");
  const command: typeof props.session.command = (action, id) => {
    confirm.set("");
    return props.session.command(action, id);
  };
  return (
    <View style={{ flex: 1, width: "100%", maxWidth: 940, alignSelf: "center", paddingHorizontal: 12, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 13, color: color.secondary }}>
          {rows() ? `共 ${rows()!.length} 项 · 已完成 ${rows()!.filter((item) => item.completed).length} 项` : "下载任务"}
        </Text>
        <LibraryTool name="refresh" label="刷新下载" disabled={busy()} run={() => { confirm.set(""); void refresh(); }} />
      </View>
      {!!error() && <Text style={{ color: color.error }}>{error()}</Text>}
      {!!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
      {!error() && !rows()?.length && (
        <LibraryEmpty message={rows() ? "从视频或剧集详情添加下载" : "正在读取下载…"} />
      )}
      <List {...viewport} each={rows() ?? []} keyExtractor={(row) => row.id} estimatedItemSize={144}
        style={{ flex: rows()?.length ? 1 : 0 }} contentStyle={{ gap: 10 }}>
        {(row) => (
          <View style={{
            padding: 12, gap: 8, borderRadius: 16, backgroundColor: color.surface,
          }}>
            <Text style={{ color: color.text, fontSize: 16, fontWeight: "600", numberOfLines: 2 }}>{row().job.title}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 4 }}>
              {!!row().job.quality && <Text style={{ color: color.onPrimaryContainer, fontSize: 12, paddingHorizontal: 5,
                borderRadius: 4, backgroundColor: color.primaryContainer }}>{qualityLabel(row().job.quality)}</Text>}
              <Text style={{ flex: 1, minWidth: 0, color: color.secondary, fontSize: 13, numberOfLines: 1 }}>{row().job.part}</Text>
              <Text style={{ color: row().completed || row().running ? color.accent : color.secondary, fontSize: 13 }}>
                {row().completed ? "可离线播放" : row().stopping ? "正在暂停" : row().running ? "下载中" : "已暂停"}
              </Text>
            </View>
            {!row().completed && (
              <View style={{ gap: 4 }}>
                {transfer(row()).total > 0 && <Progress
                  value={transfer(row()).bytes / transfer(row()).total * 100} accessibilityLabel="下载进度"
                  trackStyle={{ height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: color.secondaryContainer }}
                  indicatorStyle={{ height: "100%", backgroundColor: color.accent }}
                />}
                <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" }}>
                  <Text style={{ color: color.secondary, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                    {`${size(transfer(row()).bytes)}${transfer(row()).total > 0 ? ` / ${size(transfer(row()).total)}` : ""}`}
                  </Text>
                  {transfer(row()).total > 0 && <Text style={{ color: color.accent, fontSize: 12 }}>
                    {`${Math.min(100, Math.floor(transfer(row()).bytes / transfer(row()).total * 100))}%`}
                  </Text>}
                </View>
              </View>
            )}
            {!!row().error && <Text style={{ color: color.error }}>{row().error}</Text>}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {row().completed ? <Action label="离线播放" testID={`managed-play-${row().id}`} primary
                disabled={busy()} run={() => props.open(`offline:${row().id}`)} />
                : row().running ? <Action label="暂停" disabled={busy() || row().stopping}
                  run={() => void command("pauseDownload", row().id)} />
                : <Action label="继续下载" primary disabled={busy() || !!active()}
                  run={() => void command("startDownload", row().id)} />}
              {!row().running && (confirm() === row().id
                ? <>
                  <Action label="确认删除" disabled={busy()} run={() => void command("removeDownload", row().id)} />
                  <Action label="取消" run={() => confirm.set("")} />
                </>
                : <Action label="删除" quiet disabled={busy()} run={() => confirm.set(row().id)} />)}
            </View>
          </View>
        )}
      </List>
    </View>
  );
}
