import { cleanup, Clipboard, computed, effect, host, lifecycle, List, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color, dateLabel, Loading, showScrollbars } from "./Controls";
import { ConfirmDialog } from "./ConfirmDialog";

const channels = { runtime: "应用", player: "播放" };
const labels = { trace: "跟踪", debug: "调试", info: "信息", warning: "警告", error: "错误", off: "关闭" };
const categories = {
  profile: "本机档案", settings: "设置", login: "登录", account: "账号", backup: "备份", local: "本机记录",
  discovery: "内容发现", search: "搜索", detail: "内容详情", social: "社区", messages: "消息", comments: "评论",
  downloads: "下载", library: "内容管理", live: "直播", media: "视频取流", episode: "剧集取流", course: "课堂取流",
  offline: "离线播放", liveMedia: "直播取流", metadata: "播放信息", progress: "播放进度", player: "播放器",
};
const outcomes = {
  success: "成功", failure: "失败", timeout: "请求超时", unavailable: "内容不可用",
  verification: "需要额外验证", loginRequired: "需要登录", network: "无法连接服务",
};
const playback = {
  loading: "正在加载", buffering: "正在缓冲", playing: "开始播放", paused: "已暂停", ended: "播放结束", failed: "播放失败",
};
type Level = keyof typeof labels;
type Channel = keyof typeof channels;
type Entry = {
  channel: Channel; level: Level; time: number; category: keyof typeof categories; elapsedMs: number | null;
  outcome: keyof typeof outcomes | { http: number } | { playback: keyof typeof playback };
};
type Sample = { time: number; residentBytes: number; cpuPercent: number | null };
type Snapshot = {
  runtime: Level; player: Level; records: Entry[]; samples: Sample[]; tracing: boolean; interval: number;
  dropped: number; storageError: boolean; sampleFailed: boolean;
};
type Edit = { kind: "clear" } | { kind: "level"; channel: Channel; level: Level } |
  { kind: "performance"; enabled: boolean; interval: number };
const levels = Object.keys(labels) as Level[];
const intervals = [250, 1000, 5000];
const time = (ms: number) => {
  const d = new Date(ms);
  return dateLabel(ms / 1000) + " " + [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, "0")).join(":");
};
const result = (entry: Entry) => {
  const value = entry.outcome;
  if (typeof value === "string") return value === "success" && entry.level === "warning" ? "请求较慢" : outcomes[value];
  return "http" in value ? "HTTP " + value.http : playback[value.playback];
};
const message = (entry: Entry) => categories[entry.category] + " · " + result(entry) +
  (entry.elapsedMs == null ? "" : " · " + entry.elapsedMs + " ms");
const details = (entry: Entry) => [time(entry.time), channels[entry.channel], labels[entry.level], message(entry)].join(" · ");
const metrics = (sample: Sample) => "CPU " + (sample.cpuPercent == null ? "暂不可用" : sample.cpuPercent.toFixed(1) + "%") +
  "   内存 " + (sample.residentBytes / 1048576).toFixed(1) + " MiB";

export function Diagnostics(props: { registerBack: (handler?: () => boolean) => void }) {
  const data = signal<Snapshot>();
  const busy = signal(false);
  const error = signal("");
  const notice = signal("");
  const query = signal("");
  const source = signal<Channel | "all">("all");
  const minimum = signal<Level>("trace");
  const dialog = signal<"settings" | "clear" | "filter" | null>(null);
  const selected = signal<Entry>();
  const filtered = computed(() => {
    const text = query().trim().toLowerCase();
    return (data()?.records ?? []).filter(entry => (source() === "all" || source() === entry.channel) &&
      levels.indexOf(entry.level) >= levels.indexOf(minimum()) &&
      (!text || details(entry).toLowerCase().includes(text) || entry.category.toLowerCase().includes(text)));
  });
  const close = () => {
    dialog.set(null);
    selected.set(undefined);
  };
  props.registerBack(() => {
    if (!dialog() && !selected()) return false;
    close();
    return true;
  });
  let alive = true;
  cleanup(() => { alive = false; props.registerBack(); });
  const run = async (task: () => Promise<void>, quiet = false) => {
    if (busy()) return;
    busy.set(true);
    if (!quiet) notice.set("");
    error.set("");
    try {
      await task();
    } catch (failure) {
      if (alive) error.set(failure instanceof Error ? failure.message : "诊断操作失败，请重试");
    } finally {
      if (alive) busy.set(false);
    }
  };
  const load = (edit?: Edit, quiet = false) => run(async () => {
    const next = await host.call<Snapshot>("profile.command", { action: "diagnostics", edit });
    if (!alive) return;
    data.set(next);
    if (edit?.kind === "clear") {
      notice.set("诊断记录已清除");
      close();
    }
  }, quiet);
  const save = () => run(async () => {
    const result = await host.call<{ saved: boolean } | null>("profile.export", "diagnostics", { timeout: 0 });
    if (alive && result?.saved) notice.set("诊断文件已导出");
  });
  const copy = (entry: Entry) => run(async () => {
    await Clipboard.writeText(details(entry));
    if (alive) {
      close();
      notice.set("日志已复制");
    }
  });
  const performance = (enabled: boolean, interval: number) => void load({ kind: "performance", enabled, interval });
  void load();
  effect(() => {
    if (!data()?.tracing || lifecycle() !== "active" || busy() || error() || selected() || dialog() === "clear") return;
    const timer = setTimeout(() => void load(undefined, true), 5000);
    cleanup(() => clearTimeout(timer));
  });

  return <View style={{ flex: 1, width: "100%", maxWidth: 800, alignSelf: "center" }}>
    <List scrollbar={showScrollbars} testID="diagnostic-records" each={filtered()} keyExtractor={(item, index) => item.time + "-" + index}
      style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 12, paddingVertical: 8 }} estimatedItemSize={74}
      header={<View style={{ gap: 8, paddingBottom: 8 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          <Action compact label="记录设置" disabled={!data()} run={() => dialog.set("settings")} />
          <Action compact quiet label="刷新" accessibilityLabel="刷新诊断记录" disabled={busy()} run={() => void load()} />
          <Action compact quiet label="导出 JSON" disabled={busy() || !data()} run={() => void save()} />
          <Action compact quiet label="清除记录" disabled={busy()} run={() => dialog.set("clear")} />
        </View>
        {!!error() && !dialog() && !selected() && <Text style={{ color: color.error }}>{error()}</Text>}
        {!!notice() && <Text style={{ color: color.accent }}>{notice()}</Text>}
        {busy() && !data() && <Loading label="正在读取诊断记录…" />}
        {data() && <>
          <View style={{ borderRadius: 16, backgroundColor: color.surface, padding: 12, gap: 6 }}>
            <Text style={{ color: color.text, fontSize: 15 }}>
              {"应用 · " + labels[data()!.runtime] + "    播放 · " + labels[data()!.player]}
            </Text>
            <Text style={{ color: color.secondary, fontSize: 13 }}>
              {(data()!.tracing ? "正在采样" : "未开启采样") + " · " + data()!.samples.length + " 条性能记录"}
            </Text>
            {!!data()!.samples.length && <Text style={{ color: color.text, fontSize: 14 }}>
              {metrics(data()!.samples[0]) + "\n" + time(data()!.samples[0].time)}
            </Text>}
            {data()!.sampleFailed && <Text style={{ color: color.error }}>读取进程性能失败，采样已停止</Text>}
            {data()!.storageError && <Text style={{ color: color.error }}>部分记录尚未写入本机，请检查存储空间后刷新</Text>}
            {!!data()!.dropped && <Text style={{ color: color.error }}>{"已丢弃 " + data()!.dropped + " 条记录"}</Text>}
          </View>
          <Text style={{ color: color.secondary, fontSize: 13 }}>导出包含本机所有账号的诊断记录和性能样本，不受筛选条件限制。</Text>
          <Input accessibilityLabel="搜索日志" placeholder="搜索日志内容或类别" value={query()} onChange={({ value }) => query.set(value)}
            style={{ minHeight: 44, paddingHorizontal: 14, borderRadius: 22, color: color.text, backgroundColor: color.surface,
              placeholderColor: color.secondary }} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
            <Each of={["all", "runtime", "player"] as const}>{(id) =>
              <Action compact label={id() === "all" ? "全部" : channels[id() as Channel]} selected={source() === id()}
                run={() => source.set(id())} />}</Each>
            <Action compact quiet label={minimum() === "trace" ? "全部等级" : labels[minimum()] + "及以上"}
              accessibilityLabel="筛选最低等级" run={() => dialog.set("filter")} />
          </View>
          <Text style={{ color: color.secondary, fontSize: 13 }}>
            {!data()!.records.length ? "暂无诊断日志" : !filtered().length ? "没有符合筛选条件的日志" :
              "最近日志 · " + filtered().length + " / " + data()!.records.length}
          </Text>
        </>}
      </View>}>
      {(entry) => <Button accessibilityLabel={message(entry())} onPress={() => selected.set(entry())}
        style={{ gap: 5, minHeight: 72, padding: 10, justifyContent: "center", borderBottomWidth: 1, borderColor: color.divider }}
        hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
        <Text style={{ color: entry().level === "error" ? color.error : entry().level === "warning" ? color.accent : color.text, fontSize: 15 }}>
          {message(entry())}
        </Text>
        <Text style={{ color: color.secondary, fontSize: 12 }}>
          {channels[entry().channel] + " · " + labels[entry().level] + " · " + time(entry().time)}
        </Text>
      </Button>}
    </List>
    {selected() && <ConfirmDialog title="日志详情" message={details(selected()!)} confirmLabel="复制日志" disabled={busy()}
      cancel={close} confirm={() => void copy(selected()!)}>
      {!!error() && <Text style={{ color: color.error }}>{error()}</Text>}
    </ConfirmDialog>}
    {dialog() === "clear" && <ConfirmDialog title="清除诊断记录？" message="停止采样，并清除本机所有账号的应用日志、播放日志和性能记录。此操作无法撤销。"
      confirmLabel="确认清除" disabled={busy()} cancel={close} confirm={() => void load({ kind: "clear" })}>
      {!!error() && <Text style={{ color: color.error }}>{error()}</Text>}
    </ConfirmDialog>}
    {dialog() === "filter" && <ConfirmDialog title="筛选最低等级" confirmLabel="完成" cancelLabel={null} cancel={close} confirm={close}>
      <Each of={levels.slice(0, -1)}>{(level) =>
        <Action label={level() === "trace" ? "全部等级" : labels[level()] + "及以上"} selected={minimum() === level()}
          run={() => { minimum.set(level()); close(); }} />}</Each>
    </ConfirmDialog>}
    {dialog() === "settings" && data() && <ConfirmDialog title="记录设置" cancelLabel={null} confirmLabel="完成" confirm={close} cancel={close}>
      <Text style={{ color: color.secondary, fontSize: 13 }}>仅保留最近 200 条日志和 240 条性能样本。等级越低，记录越详细。</Text>
      <Each of={["runtime", "player"] as const}>{(channel) =>
        <View style={{ gap: 4 }}>
          <Text style={{ color: color.text }}>{channels[channel()] + "日志等级"}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
            <Each of={levels}>{(level) =>
              <Action compact label={labels[level()]} accessibilityLabel={channels[channel()] + "日志 " + labels[level()]}
                selected={data()![channel()] === level()} disabled={busy()}
                run={() => void load({ kind: "level", channel: channel(), level: level() })} />}</Each>
          </View>
        </View>}</Each>
      <Text style={{ color: color.text }}>性能记录</Text>
      <Text style={{ color: color.secondary, fontSize: 13 }}>采集进程 CPU 和常驻内存，单核满载为 100%。离开此页仍会采样，重启后自动停止。</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        <Each of={intervals}>{(interval) =>
          <Action compact label={interval() < 1000 ? interval() + " 毫秒" : interval() / 1000 + " 秒"}
            selected={data()!.interval === interval()} disabled={busy()} run={() => performance(data()!.tracing, interval())} />}</Each>
      </View>
      <Action label={data()!.tracing ? "停止采样" : "开始采样"} disabled={busy()} run={() => performance(!data()!.tracing, data()!.interval)} />
      {!!error() && <Text style={{ color: color.error }}>{error()}</Text>}
    </ConfirmDialog>}
  </View>;
}
