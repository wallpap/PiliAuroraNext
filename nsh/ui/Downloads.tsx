import { cleanup, List, signal, Text, View } from "nsh";
import { Progress } from "nsh/base";
import { Action, color } from "./Controls";
import { addDownload, type DownloadJob, type DownloadSession } from "./DownloadSession";
import { listViewport } from "./FilteredList";
import { qualityLabel } from "./Player";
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
        <Action label="我的下载" primary={!legacy()} run={() => legacy.set(false)} />
        <Action label="旧版目录" primary={legacy()} run={() => legacy.set(true)} />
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
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      <View style={{ alignItems: "flex-start" }}>
        <Action label="刷新下载" disabled={busy()} run={() => { confirm.set(""); void refresh(); }} />
      </View>
      {!!error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {!!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
      {!error() && !rows()?.length &&
        <Text style={{ color: color.secondary }}>{rows() ? "从视频或剧集详情添加下载" : "正在读取下载…"}</Text>}
      <List {...viewport} each={rows() ?? []} keyExtractor={(row) => row.id} estimatedItemSize={144}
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
            {!!row().error && <Text style={{ color: color.secondary }}>{row().error}</Text>}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {row().completed ? <Action label="离线播放" testID={`managed-play-${row().id}`} primary
                disabled={busy()} run={() => props.open(`offline:${row().id}`)} />
                : row().running ? <Action label="暂停" disabled={busy() || row().stopping}
                  run={() => void command("pauseDownload", row().id)} />
                : <Action label="继续下载" disabled={busy() || !!active()}
                  run={() => void command("startDownload", row().id)} />}
              {!row().running && (confirm() === row().id
                ? <>
                  <Action label="确认删除" disabled={busy()} run={() => void command("removeDownload", row().id)} />
                  <Action label="取消" run={() => confirm.set("")} />
                </>
                : <Action label="删除" disabled={busy()} run={() => confirm.set(row().id)} />)}
            </View>
          </View>
        )}
      </List>
    </View>
  );
}
