import { cleanup, Clipboard, computed, host, List, signal, Text, View } from "nsh";
import { listViewport } from "./FilteredList";
import { Button, Input } from "nsh/base";
import { Action, color, playbackTime } from "./Controls";
import { parsePlaybackTime } from "./TimeSeek";
import { ConfirmDialog } from "./ConfirmDialog";
import { LibraryTool } from "./LibraryRow";
import { HomeIcon, SymbolIcon } from "./HomeIcon";
import { icon } from "./IconSource";
import { likePath } from "./Paint";
import { Hint } from "./Hint";

const likeIcon = icon(likePath, "secondary");
const likedIcon = icon(likePath, "accent");
const reportIcon = icon("M5 21V4L12 3L19 5V15L12 13L5 14", "secondary");
const recallIcon = icon("M10 4L4 10L10 16 M4 10H14A6 6 0 0 1 20 16V20", "secondary");
const formatIcon = icon("M5 16L10 4H14L19 16 M7 12H17 M3 20H21", "text");
const sendIcon = icon("M3 3L22 12L3 21L6 12Z M6 12H21", "accent");
const toolStyle = { width: 44, height: 44, alignItems: "center", justifyContent: "center" } as const;

export type Row = { id: string; ms: number; text: string; mine: boolean };
type Page = { items: Row[]; hasMore: boolean };
type Stats = { liked: boolean; likes: number };
type Receipt = { state: "saved" | "unknown"; id?: string } | { state: "rejected"; message: string };
type Operation = { kind: "send"; bvid: string; text: string; ms: number; mode: number; size: number; color: number }
  | { kind: "like"; id: string; liked: boolean }
  | { kind: "recall"; id: string }
  | { kind: "report"; id: string; reason: number; content: string };

const reasons = ["违法违禁", "色情低俗", "赌博诈骗", "人身攻击", "侵犯隐私", "垃圾广告", "引战", "剧透",
  "恶意刷屏", "视频无关", "其他", "青少年不良信息", "违法信息外链"];
const field = () => ({ minWidth: 0, flex: 1, minHeight: 44, paddingHorizontal: 12, borderRadius: 16,
  color: color.text, backgroundColor: color.background, placeholderColor: color.secondary });

const palette = [
  ["白色", "#ffffff"], ["红色", "#fe0302"], ["橙色", "#ff7204"], ["金橙", "#ffaa02"],
  ["金黄", "#ffd302"], ["黄色", "#ffff00"], ["黄绿", "#a0ee00"], ["绿色", "#00cd00"],
  ["青色", "#019899"], ["蓝色", "#4266be"], ["天蓝", "#89d5ff"], ["玫红", "#cc0273"],
  ["深灰", "#222222"], ["灰色", "#9b9b9b"],
];

export function createDanmakuDraft(owner: string) {
  return {
    owner,
    text: signal(""), mode: signal(1), size: signal(25), ink: signal("#ffffff"),
    sending: signal(false), interacting: signal(false), notice: signal(""), receipt: signal<Row | null>(null),
  };
}
type Draft = ReturnType<typeof createDanmakuDraft>;

const fontSizes = [{ id: 18, label: "小", name: "小字号" }, { id: 25, label: "标准", name: "标准字号" }];
const positions = [{ id: 1, label: "滚动" }, { id: 5, label: "顶部" }, { id: 4, label: "底部" }];

function StyleOptions(props: {
  label: string; options: { id: number; label: string; name?: string }[];
  value: number; change: (id: number) => void; disabled: boolean;
}) {
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
    <Text style={{ width: 69, fontSize: 15, color: color.text }}>{props.label}</Text>
    <Each of={props.options}>{(item) =>
      <Button accessibilityLabel={item().name ?? item().label} selected={props.value === item().id}
        onPress={() => props.change(item().id)} disabled={props.disabled}
        style={{ flex: 1, minHeight: 44, justifyContent: "center" }}>
        <View style={{ backgroundColor: props.value === item().id ? color.secondaryContainer : color.background,
          borderRadius: 8, paddingVertical: 6, alignItems: "center" }}>
          <Text style={{ color: props.value === item().id ? color.onSecondaryContainer : color.secondary }}>{item().label}</Text>
        </View>
      </Button>}
    </Each>
  </View>;
}

function DanmakuComposer(props: { draft: Draft; locked: boolean; send: (text: string) => void }) {
  const { text, mode, size, ink } = props.draft;
  const expanded = signal(true);
  const choosing = signal(false);
  const custom = signal("");
  const valid = (hex: string) => /^#?[0-9a-f]{6}$/i.test(hex);
  function choose(hex: string) {
    ink.set(hex);
    choosing.set(false);
  }
  function apply(hex: string) {
    if (!props.locked && valid(hex)) choose("#" + hex.slice(-6).toLowerCase());
  }
  return <>
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Button accessibilityLabel="弹幕样式设置" expanded={expanded()} tooltip={<Hint label="弹幕样式" />}
        style={toolStyle} onPress={() => expanded.set(!expanded())}>
        <SymbolIcon source={formatIcon} size={22} />
        <View style={{ width: 20, height: 3, backgroundColor: ink(), borderRadius: 2 }} />
      </Button>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center",
        borderRadius: 16, backgroundColor: color.background }}>
        <Input accessibilityLabel="弹幕内容" placeholder="输入弹幕内容" maxLength={100} value={text()}
          onChange={({ value }) => { if (!props.locked) text.set(value); }} onSubmit={({ text }) => props.send(text)}
          returnKeyType="go" style={field()} />
        {!!text() && <Button accessibilityLabel="清空弹幕内容" tooltip={<Hint label="清空" />}
          disabled={props.locked} style={toolStyle} onPress={() => text.set("")}>
          <HomeIcon name="clear" />
        </Button>}
      </View>
      <Button accessibilityLabel="发送弹幕" tooltip={<Hint label={props.draft.sending() ? "发送中" : "发送"} />}
        disabled={props.locked || !text().trim()} disabledStyle={{ opacity: 0.4 }} style={toolStyle}
        onPress={() => props.send(text())}>
        <SymbolIcon source={sendIcon} size={23} />
      </Button>
    </View>
    {expanded() && <View style={{ borderTopWidth: 1, borderColor: color.divider, paddingTop: 4 }}>
      {choosing() ? <View style={{ gap: 4 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center" }}>
          <Each of={palette}>{(item) =>
            <Button accessibilityLabel={"弹幕颜色" + item()[0]} selected={ink() === item()[1]} disabled={props.locked}
              tooltip={<Hint label={item()[0]} />}
              onPress={() => choose(item()[1])} focusVisibleStyle={{ borderColor: color.accent }}
              style={{ width: 40, height: 40, padding: 3, borderRadius: 12, borderWidth: 2,
                borderColor: ink() === item()[1] ? color.accent : "transparent" }}>
              <View style={{ flex: 1, backgroundColor: item()[1], borderRadius: 8, borderWidth: 1, borderColor: color.divider }} />
            </Button>}
          </Each>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <View style={{ width: 20, height: 20, borderRadius: 5, borderWidth: 1, borderColor: color.divider,
            backgroundColor: valid(custom()) ? "#" + custom().slice(-6) : ink() }} />
          <View style={{ width: 18, height: 18, borderRadius: 4, borderWidth: 1, borderColor: color.divider,
            backgroundColor: valid(custom()) ? "#" + custom().slice(-6) : ink() }} />
          <Input accessibilityLabel="自定义弹幕颜色" placeholder="#RRGGBB" maxLength={7} value={custom()}
            onChange={({ value }) => custom.set(value)} onSubmit={({ text }) => apply(text)} style={field()} />
          <Action compact label="应用颜色" disabled={props.locked || !valid(custom())} run={() => apply(custom())} />
          <Action compact label="返回" accessibilityLabel="返回弹幕输入" run={() => choosing.set(false)} />
        </View>
      </View> : <>
        <StyleOptions label="弹幕字号" options={fontSizes} value={size()} change={size.set} disabled={props.locked} />
        <StyleOptions label="弹幕样式" options={positions} value={mode()} change={mode.set} disabled={props.locked} />
        <Button accessibilityLabel="弹幕颜色" disabled={props.locked} onPress={() => choosing.set(true)}
          style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 }}>
          <Text style={{ width: 64, fontSize: 15, color: color.text }}>弹幕颜色</Text>
          <View style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: ink(), borderWidth: 1, borderColor: color.divider }} />
          <Text style={{ flex: 1, color: color.text }}>{ink().toUpperCase()}</Text>
          <Text style={{ color: color.secondary, fontSize: 20 }}>›</Text>
        </Button>
      </>}
    </View>}
  </>;
}

export function DanmakuPanel(props: {
  draft: Draft; hit?: Row; listHeight: number;
  target: { cid: string; bvid: string }; revision?: number; compose: boolean;
  position: number; duration: number; close: () => void; seek: (ms: number) => void;
}) {
  const { cid, bvid } = props.target;
  const roleRevision = props.revision;
  const signedIn = roleRevision !== undefined;
  const segmentAt = () => Math.floor(Math.max(0, Math.min(props.position, props.duration - 1)) / 360000) + 1;
  const segment = signal(props.hit ? Math.floor(props.hit.ms / 360000) + 1 : segmentAt());
  let nextPage = 1;
  let request = 0;
  const position = signal({ firstVisible: 0 });
  const rows = signal<Row[]>([]);
  const loading = signal(0);
  const composing = props.compose;
  const selected = composing ? props.draft.receipt : signal<Row | null>(null);
  const timestamp = computed(() => {
    const match = selected()?.text.match(/(?:\d+[:：])?\d+[:：][0-5]?\d(?!\d)/);
    const ms = match && parsePlaybackTime(match[0]);
    return ms && ms < props.duration ? ms : undefined;
  });
  const rowStats = signal<Record<string, Stats>>({});
  const stats = () => rowStats()[selected()?.id ?? ""];
  function publishStats(id: string, value: Stats) {
    rowStats.set({ ...rowStats(), [id]: value });
  }
  const busy = signal(false);
  const notice = composing ? props.draft.notice : signal("");
  const failedPage = signal(0);
  const draft = props.draft;
  // The draft belongs to the media and account, so reopening the panel keeps pending writes locked.
  const pending = composing ? draft.sending : draft.interacting;
  function send(text: string) {
    if (!text.trim() || locked() || selected() || !alive) return;
    void write({ kind: "send", bvid, text, mode: draft.mode(), ms: Math.floor(props.position),
      color: parseInt(draft.ink().slice(1), 16), size: draft.size() });
  }
  const reason = signal(0);
  const explanation = signal("");
  const confirm = signal<"recall" | "report" | null>(null);
  const uncertain = signal(false);
  let alive = true;
  cleanup(() => { alive = false; });

  async function load(next: number, number = 1) {
    if (!alive || busy()) return;
    const owner = ++request;
    loading.set(number);
    failedPage.set(0);
    if (number === 1) notice.set("");
    if (next !== segment()) {
      segment.set(next);
      rows.set([]);
      rowStats.set({});
      position.set({ firstVisible: 0 });
    }
    try {
      const result = await host.call<Page>("vod.query", { action: "danmakuPage", cid, roleRevision, segment: next, page: number });
      if (!alive || owner !== request) return;
      nextPage = result.hasMore && number < 667 ? number + 1 : 0;
      if (number === 1) {
        rowStats.set({});
        rows.set(result.items);
        position.set({ firstVisible: 0 });
      } else rows.set(rows().concat(result.items));
    } catch {
      if (alive && owner === request) failedPage.set(number);
    } finally {
      if (alive && owner === request) loading.set(0);
    }
  }
  function prefetch() {
    if (!loading() && !failedPage() && !selected() && nextPage) void load(segment(), nextPage);
  }
  async function readStats(row: Row) {
    busy.set(true);
    notice.set("");
    try {
      const result = await host.call<Stats>("vod.query", { action: "danmakuAction", cid, roleRevision,
        operation: { kind: "stats", id: row.id } });
      if (!alive) return;
      publishStats(row.id, result);
      return result;
    } catch {
      if (alive) notice.set("未能读取点赞状态");
    } finally {
      if (alive) busy.set(false);
    }
  }
  function inspect(row: Row, shortcut = false) {
    if (busy() || loading() === 1 || !alive) return;
    selected.set(row);
    reason.set(0);
    explanation.set("");
    notice.set("");
    if (shortcut) {
      if (row.mine) confirm.set("recall");
      else reason.set(6);
      return;
    }
    if (signedIn && row.id !== "0" && !stats() && !draft.interacting()) void readStats(row);
  }
  async function toggleLike(row: Row) {
    if (!alive || locked() || !signedIn || row.id === "0") return;
    const known = rowStats()[row.id];
    if (!known) {
      const current = await readStats(row);
      if (!current || current.liked) return;
    }
    await write({ kind: "like", id: row.id, liked: !known?.liked });
  }
  async function write(operation: Operation) {
    if (!alive || !signedIn || locked()) return;
    pending.set(true);
    busy.set(true);
    notice.set("");
    let result: Receipt;
    try {
      result = await host.call<Receipt>("vod.query", { action: "danmakuAction", cid, roleRevision, operation });
    } catch {
      result = { state: "unknown" };
    }
    pending.set(false);
    if (!alive && !composing) return;
    if (alive) busy.set(false);
    if (result.state === "rejected") { notice.set(result.message); return; }
    if (result.state === "unknown") {
      if (operation.kind === "send") draft.text.set("");
      if (alive) uncertain.set(true);
      notice.set("操作结果不明，请重新打开列表核对，勿重复提交");
      return;
    }
    switch (operation.kind) {
      case "send":
        draft.text.set("");
        notice.set("弹幕已发送");
        if (result.id) selected.set({ id: result.id, ms: operation.ms, text: operation.text, mine: true });
        break;
      case "recall":
        if (!composing) rows.set(rows().filter((row) => row.id !== operation.id));
        selected.set(null);
        notice.set("弹幕已撤回");
        break;
      case "report":
        selected.set(null);
        notice.set("举报已提交");
        break;
      case "like":
        const likes = rowStats()[operation.id].likes;
        publishStats(operation.id, { liked: operation.liked, likes: Math.max(0, likes + (operation.liked ? 1 : -1)) });
        notice.set(operation.liked ? "已点赞" : "已取消点赞");
    }
  }
  function submit() {
    const row = selected();
    const action = confirm();
    confirm.set(null);
    if (!row) return;
    if (action === "recall") void write({ kind: "recall", id: row.id });
    if (action === "report") void write({ kind: "report", id: row.id, reason: reason(), content: explanation() });
  }
  const locked = () => busy() || loading() === 1 || uncertain() || pending();
  async function copy(row: Row) {
    const current = () => alive && !busy() && (selected() === row || (!selected() && rows().includes(row)));
    try {
      await Clipboard.writeText(row.text);
      if (current()) notice.set("弹幕已复制");
    } catch {
      if (current()) notice.set("复制失败，请重试");
    }
  }
  function renderRow(row: () => Row) {
    return <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Action compact label={playbackTime(row().ms)} accessibilityLabel={`跳转弹幕 ${row().text}`}
          disabled={!props.duration || row().ms > props.duration} run={() => props.seek(row().ms)} />
        <View role="button" focusable accessibilityLabel={`互动 ${row().text}`} accessibilityHint="长按复制弹幕"
          onPress={() => void inspect(row())} onLongPress={() => void copy(row())} onContextMenu={() => void copy(row())}
          style={{ flex: 1, minWidth: 0, minHeight: 44, justifyContent: "center" }}
          hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
          <Text style={{ color: color.text, numberOfLines: 2 }}>{row().text}</Text>
        </View>
        {signedIn && row().id !== "0" && <>
          <Button style={toolStyle} disabled={locked()} selected={!!rowStats()[row().id]?.liked}
            accessibilityLabel={`${rowStats()[row().id]?.liked ? "取消点赞" : "点赞"}弹幕 ${row().text}`}
            tooltip={<Hint label={rowStats()[row().id]?.liked ? "取消点赞" : "点赞"} />}
            onPress={() => void toggleLike(row())}>
            <SymbolIcon source={rowStats()[row().id]?.liked ? likedIcon : likeIcon} size={19} />
            {rowStats()[row().id]?.likes > 0 && <Text style={{ fontSize: 11, color: color.secondary }}>
              {rowStats()[row().id].likes}
            </Text>}
          </Button>
          <Button style={toolStyle} disabled={locked()} accessibilityLabel={`${row().mine ? "撤回" : "举报"}弹幕 ${row().text}`}
            tooltip={<Hint label={row().mine ? "撤回弹幕" : "举报弹幕"} />} onPress={() => void inspect(row(), true)}>
            <SymbolIcon source={row().mine ? recallIcon : reportIcon} size={19} />
          </Button>
        </>}
    </View>;
  }
  if (props.hit) void inspect(props.hit);
  else if (!props.compose) void load(segment());
  return <View style={{ gap: 4 }}>
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Text style={{ flex: 1, color: color.text }}>{props.compose ? "发弹幕 · " + playbackTime(props.position)
        : props.hit ? "弹幕互动 · " + playbackTime(props.hit.ms) : `弹幕列表 · 第 ${segment()} 段`}</Text>
      {!composing && !props.hit && !selected() && <LibraryTool name="refresh" label="刷新弹幕列表"
        disabled={busy() || !!loading()} run={() => void load(segment())} />}
      <Action label="完成" accessibilityLabel="收起弹幕互动" run={props.close} />
    </View>
    {!!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
    {!signedIn && <Text style={{ color: color.secondary }}>设置主账号后可发送和互动</Text>}
    {selected() ? <View style={{ gap: 4 }}>
      <Text style={{ color: color.text }}>{selected()!.text}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {!!timestamp() && <Action label={`跳转至 ${playbackTime(timestamp()!)}`} run={() => props.seek(timestamp()!)} />}
        <Action label="复制弹幕" run={() => void copy(selected()!)} />
        {!props.hit && <Action label={props.compose ? "继续发送" : "返回列表"} disabled={busy() || (composing && draft.sending())}
          run={() => { selected.set(null); notice.set(""); }} />}
        {signedIn && selected()!.id !== "0" && <>
          {!props.compose && (stats() ?
            <Action label={`${stats()!.liked ? "取消点赞" : "点赞"} · ${stats()!.likes}`} disabled={locked()}
              run={() => void write({ kind: "like", id: selected()!.id, liked: !stats()!.liked })} />
            : <Action label="读取点赞状态" disabled={busy() || draft.interacting()} run={() => void inspect(selected()!)} />)}
          {selected()!.mine ? <Action label="撤回弹幕" disabled={locked()} run={() => confirm.set("recall")} />
            : <Action label="举报弹幕" disabled={locked()} run={() => reason.set(6)} />}
        </>}
      </View>
      {reason() > 0 && <>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          <Each of={reasons}>{(label, i) => <Action compact label={label()} primary={reason() === i() + 1}
            run={() => { reason.set(i() + 1); explanation.set(""); }} />}</Each>
        </View>
        {reason() === 11 && <Input accessibilityLabel="举报说明" value={explanation()} maxLength={200}
          onChange={({ value }) => explanation.set(value)} style={field()} />}
        <Action label="提交举报" disabled={locked() || (reason() === 11 && !explanation().trim())} run={() => confirm.set("report")} />
      </>}
      {confirm() && <ConfirmDialog title={confirm() === "recall" ? "撤回弹幕" : "举报：" + reasons[reason() - 1]}
        message={selected()!.text} confirmLabel={confirm() === "recall" ? "确认撤回" : "确认举报"}
        confirm={submit} cancel={() => confirm.set(null)} />}
    </View> : props.hit ? null : props.compose ? signedIn &&
      <DanmakuComposer draft={draft} locked={locked()} send={send} /> : <>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <Action compact label="上一段" disabled={busy() || segment() <= 1} run={() => void load(segment() - 1)} />
        <Action compact label="当前段" disabled={busy()} run={() => void load(segmentAt())} />
        <Action compact label="下一段" disabled={busy() || segment() * 360000 >= props.duration} run={() => void load(segment() + 1)} />
        {!!failedPage() && <Action compact label="重试" disabled={busy()} run={() => void load(segment(), failedPage())} />}
      </View>
      {!!failedPage() ? <Text style={{ color: color.secondary }}>弹幕读取失败，请重试</Text> : loading() ?
        <Text style={{ color: color.secondary }}>正在读取弹幕…</Text> :
        !rows().length && <Text style={{ color: color.secondary }}>暂无弹幕</Text>}
      <Each of={[position()]}>{() => {
        const viewport = listViewport({ position, items: rows, prefetch });
        return <List {...viewport} testID="danmaku-list" each={rows()} estimatedItemSize={44}
          keyExtractor={(row, index) => row.id === "0" ? "anonymous-" + index : row.id}
          style={{ height: Math.min(rows().length * 44, props.listHeight) }}>
          {renderRow}
        </List>;
      }}</Each>
    </>}
  </View>;
}
