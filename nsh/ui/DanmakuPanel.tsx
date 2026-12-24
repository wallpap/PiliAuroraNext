import { cleanup, Clipboard, computed, host, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color, playbackTime } from "./Controls";
import { parsePlaybackTime } from "./TimeSeek";
import { ConfirmDialog } from "./ConfirmDialog";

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
const field = { minWidth: 0, flex: 1, minHeight: 44, paddingHorizontal: 12, borderRadius: 16,
  color: color.text, backgroundColor: color.background, placeholderColor: color.secondary };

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
    sending: signal(false), notice: signal(""), receipt: signal<Row | null>(null),
  };
}
type Draft = ReturnType<typeof createDanmakuDraft>;

function DanmakuComposer(props: { draft: Draft; locked: boolean; send: (text: string) => void }) {
  const { text, mode, size, ink } = props.draft;
  const choosing = signal(false);
  const custom = signal("");
  const valid = (hex: string) => /^#?[0-9a-f]{6}$/i.test(hex);
  function choose(hex: string) {
    ink.set(hex);
    choosing.set(false);
  }
  function apply(hex: string) {
    if (valid(hex)) choose("#" + hex.slice(-6).toLowerCase());
  }
  return <>{choosing() ? <View style={{ gap: 4 }}>
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center" }}>
      <Each of={palette}>{(item) =>
        <Button accessibilityLabel={"弹幕颜色" + item()[0]} selected={ink() === item()[1]}
          onPress={() => choose(item()[1])} focusVisibleStyle={{ borderColor: color.accent }}
          style={{ width: 40, height: 40, padding: 3, borderRadius: 12, borderWidth: 2,
            borderColor: ink() === item()[1] ? color.accent : "transparent" }}>
          <View style={{ flex: 1, backgroundColor: item()[1], borderRadius: 8, borderWidth: 1, borderColor: color.divider }} />
        </Button>}
      </Each>
    </View>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Input accessibilityLabel="自定义弹幕颜色" placeholder="#RRGGBB" maxLength={7} value={custom()}
        onChange={({ value }) => custom.set(value)} onSubmit={({ text }) => apply(text)} style={field} />
      <Action compact label="应用颜色" disabled={!valid(custom())} run={() => apply(custom())} />
      <Action compact label="返回" accessibilityLabel="返回弹幕输入" run={() => choosing.set(false)} />
    </View>
  </View> : <View style={{ gap: 4 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Input accessibilityLabel="弹幕内容" placeholder="发一条弹幕" maxLength={100} value={text()}
        onChange={({ value }) => { if (!props.locked) text.set(value); }} onSubmit={({ text }) => props.send(text)}
        returnKeyType="go" style={field} />
      <Action label="发送弹幕" primary disabled={props.locked || !text().trim()} run={() => props.send(text())} />
    </View>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Text style={{ color: color.secondary }}>弹幕字号</Text>
      <Each of={[18, 25]}>{(n) => <Action compact label={n() === 18 ? "小" : "标准"}
        accessibilityLabel={n() === 18 ? "小字号" : "标准字号"} disabled={props.locked}
        selected={size() === n()} primary={size() === n()} run={() => size.set(n())} />}</Each>
      <View style={{ flex: 1 }} />
      <Button accessibilityLabel="弹幕颜色" disabled={props.locked} onPress={() => choosing.set(true)}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 6 }}>
        <View style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: ink(), borderWidth: 1, borderColor: color.divider }} />
        <Text style={{ color: color.text }}>{ink().toUpperCase()}</Text>
      </Button>
    </View>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Text style={{ color: color.secondary }}>弹幕样式</Text>
      <Each of={[1, 5, 4]}>{(id) => <Action compact label={id() === 1 ? "滚动" : id() === 5 ? "顶部" : "底部"}
        disabled={props.locked} selected={mode() === id()} primary={mode() === id()} run={() => mode.set(id())} />}</Each>
    </View>
  </View>}</>;
}

export function DanmakuPanel(props: {
  draft: Draft; hit?: Row;
  target: { cid: string; bvid: string }; revision?: number; compose: boolean;
  position: number; duration: number; close: () => void; seek: (ms: number) => void;
}) {
  const { cid, bvid } = props.target;
  const roleRevision = props.revision;
  const signedIn = roleRevision !== undefined;
  const segmentAt = () => Math.floor(Math.max(0, Math.min(props.position, props.duration - 1)) / 360000) + 1;
  const segment = signal(props.hit ? Math.floor(props.hit.ms / 360000) + 1 : segmentAt());
  const page = signal(1);
  const rows = signal<Row[]>([]);
  const more = signal(false);
  const composing = props.compose;
  const selected = composing ? props.draft.receipt : signal<Row | null>(null);
  const timestamp = computed(() => {
    const match = selected()?.text.match(/(?:\d+[:：])?\d+[:：][0-5]?\d(?!\d)/);
    const ms = match && parsePlaybackTime(match[0]);
    return ms && ms < props.duration ? ms : undefined;
  });
  const stats = signal<Stats | null>(null);
  const busy = signal(false);
  const notice = composing ? props.draft.notice : signal("");
  const failed = signal(false);
  const draft = props.draft;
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
    busy.set(true);
    notice.set("");
    failed.set(false);
    selected.set(null);
    segment.set(next);
    page.set(number);
    rows.set([]);
    more.set(false);
    try {
      const result = await host.call<Page>("vod.query", { action: "danmakuPage", cid, roleRevision, segment: next, page: number });
      if (!alive) return;
      rows.set(result.items);
      more.set(result.hasMore);
    } catch {
      if (alive) { failed.set(true); notice.set("弹幕读取失败，请重试"); }
    } finally {
      if (alive) busy.set(false);
    }
  }
  async function inspect(row: Row) {
    if (busy() || !alive) return;
    selected.set(row);
    reason.set(0);
    explanation.set("");
    stats.set(null);
    notice.set("");
    if (!signedIn || row.id === "0") return;
    busy.set(true);
    try {
      const result = await host.call<Stats>("vod.query", { action: "danmakuAction", cid, roleRevision,
        operation: { kind: "stats", id: row.id } });
      if (alive) stats.set(result);
    } catch {
      if (alive) notice.set("未能读取点赞状态");
    } finally {
      if (alive) busy.set(false);
    }
  }
  async function write(operation: Operation) {
    if (!alive || !signedIn || locked()) return;
    if (composing) draft.sending.set(true);
    busy.set(true);
    notice.set("");
    let result: Receipt;
    try {
      result = await host.call<Receipt>("vod.query", { action: "danmakuAction", cid, roleRevision, operation });
    } catch {
      result = { state: "unknown" };
    }
    if (!alive && !composing) return;
    if (composing) draft.sending.set(false);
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
        stats.set({ liked: operation.liked, likes: Math.max(0, stats()!.likes + (operation.liked ? 1 : -1)) });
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
  const locked = () => busy() || uncertain() || (props.compose && draft.sending());
  async function copy(row: Row) {
    try {
      await Clipboard.writeText(row.text);
      if (alive && selected() === row) notice.set("弹幕已复制");
    } catch {
      if (alive && selected() === row) notice.set("复制失败，请重试");
    }
  }
  if (props.hit) void inspect(props.hit);
  else if (!props.compose) void load(segment());
  return <View style={{ gap: 4 }}>
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Text style={{ flex: 1, color: color.text }}>{props.compose ? "发弹幕 · " + playbackTime(props.position)
        : props.hit ? "弹幕互动 · " + playbackTime(props.hit.ms) : `第 ${segment()} 段 · 第 ${page()} 页`}</Text>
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
            : <Action label="读取点赞状态" disabled={busy()} run={() => void inspect(selected()!)} />)}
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
          onChange={({ value }) => explanation.set(value)} style={field} />}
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
      </View>
      {busy() ? <Text style={{ color: color.secondary }}>正在读取弹幕…</Text> : failed() ?
        <Action label="重试" run={() => void load(segment(), page())} /> :
        !rows().length && <Text style={{ color: color.secondary }}>暂无弹幕</Text>}
      <Each of={rows()}>{(row) => <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Action compact label={playbackTime(row().ms)} accessibilityLabel={`跳转弹幕 ${row().text}`}
          disabled={!props.duration || row().ms > props.duration} run={() => props.seek(row().ms)} />
        <Text style={{ flex: 1, minWidth: 0, color: color.text, numberOfLines: 2 }}>{row().text}</Text>
        <Action compact label="互动" accessibilityLabel={`互动 ${row().text}`}
          run={() => void inspect(row())} />
      </View>}</Each>
      <View style={{ flexDirection: "row" }}>
        {page() > 1 && <Action label="上一页" disabled={busy()} run={() => void load(segment(), page() - 1)} />}
        {more() && <Action label="下一页" disabled={busy()} run={() => void load(segment(), page() + 1)} />}
      </View>
    </>}
  </View>;
}
