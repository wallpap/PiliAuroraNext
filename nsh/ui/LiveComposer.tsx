import { cleanup, host, Image, type InputRef, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color, showScrollbars } from "./Controls";
import { LibraryTool } from "./LibraryRow";

type Emote = { label: string; url: string; unique: string | null; available: boolean };
type Package = { name: string | null; cover: string | null; items: Emote[] };
type Receipt = { state: "sent" | "unknown" } | { state: "rejected"; message: string };

// Keep unfinished text and the shared send lock while the room panel is collapsed.
export function createLiveDraft() {
  return { text: signal(""), sending: signal(false) };
}

export function LiveComposer(props: {
  room: string; revision: number; draft: ReturnType<typeof createLiveDraft>; refresh: () => void;
}) {
  const room = props.room;
  const roleRevision = props.revision;
  const { text, sending } = props.draft;
  const notice = signal("");
  const expanded = signal(false);
  const packages = signal<Package[]>([]);
  const group = signal(0);
  const loading = signal(false);
  const loadError = signal("");
  let alive = true;
  let field: InputRef | undefined;
  let selection = { start: text().length, end: text().length };
  cleanup(() => { alive = false; });

  async function read() {
    if (!alive || loading()) return;
    loading.set(true);
    loadError.set("");
    try {
      const result = await host.call<Package[]>("vod.query", { action: "liveEmotes", room, roleRevision });
      if (!alive) return;
      group.set(0);
      packages.set(result);
      if (!result.length) loadError.set("暂无直播表情");
    } catch {
      if (alive) loadError.set("直播表情读取失败");
    } finally {
      if (alive) loading.set(false);
    }
  }

  async function send(content: { text: string } | { emote: string }) {
    if (!alive || sending() || ("text" in content && !content.text.trim())) return;
    sending.set(true);
    notice.set("");
    let result: Receipt;
    try {
      result = await host.call<Receipt>("vod.query", { action: "sendLiveChat", room, roleRevision, content });
    } catch {
      result = { state: "unknown" };
    } finally {
      sending.set(false);
    }
    if (!alive) return;
    if (result.state === "rejected") {
      notice.set(result.message);
      return;
    }
    if (result.state === "sent") {
      if ("text" in content && text() === content.text) {
        text.set("");
        selection = { start: 0, end: 0 };
      }
      if (!text()) expanded.set(false);
      notice.set("发送成功");
    } else {
      notice.set("发送结果待确认，请先核对近期弹幕");
    }
    props.refresh();
  }

  function choose(item: Emote) {
    if (!alive || !item.available) return;
    if (item.unique) {
      void send({ emote: item.unique });
      return;
    }
    const { start, end } = selection;
    const caret = start + item.label.length;
    text.set(text().slice(0, start) + item.label + text().slice(end));
    selection = { start: caret, end: caret };
    field?.setSelection(caret);
  }

  return <View style={{ gap: 6 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Input accessibilityLabel="直播弹幕内容" placeholder="输入弹幕内容" value={text()} returnKeyType="go"
        ref={node => { field = node; }} onSelectionChange={range => { selection = range; }}
        onChange={({ value }) => { text.set(value); selection = { start: value.length, end: value.length }; }}
        onSubmit={({ text }) => void send({ text })}
        style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 12, borderRadius: 18,
          color: color.text, backgroundColor: color.divider, placeholderColor: color.secondary }} />
      <Action label="表情" accessibilityLabel="直播表情" compact selected={expanded()} run={() => {
        expanded.set(!expanded());
        if (expanded() && !packages().length) void read();
      }} />
      <Action label={sending() ? "发送中" : "发送"} accessibilityLabel="发送直播弹幕" primary compact
        disabled={sending() || !text().trim()} run={() => void send({ text: text() })} />
    </View>
    {!!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
    {expanded() && <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        {loading() || !!loadError() ? <Text style={{ flex: 1, color: color.secondary }}>
          {loading() ? "正在读取表情…" : loadError()}
        </Text> : <Scroll scrollbar={showScrollbars} horizontal style={{ flex: 1, minWidth: 0, height: 44 }}>
          <Each of={packages()}>{(pack, index) => <Button selected={group() === index()}
            accessibilityLabel={pack().name ?? "表情包 " + (index() + 1)} onPress={() => group.set(index())}
            style={{ minWidth: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 10,
              backgroundColor: group() === index() ? color.secondaryContainer : "transparent" }}>
            <Image src={pack().cover ?? pack().items[0].url} style={{ width: 26, height: 26 }} />
          </Button>}</Each>
        </Scroll>}
        <LibraryTool name="refresh" label="刷新直播表情" disabled={loading()} run={() => void read()} />
      </View>
      {!loading() && !loadError() && <Scroll scrollbar={showScrollbars} style={{ maxHeight: 184 }} contentStyle={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        <Each of={packages()[group()]?.items ?? []}>{item => <Button accessibilityLabel={
          (item().unique ? "发送表情 " : "插入表情 ") + item().label}
          disabled={!item().available || (!!item().unique && sending())} onPress={() => choose(item())}
          style={{ width: 48, height: 48, justifyContent: "center", alignItems: "center", borderRadius: 8 }}
          disabledStyle={{ opacity: 0.4 }} hoverStyle={{ backgroundColor: color.divider }}>
          <Image src={item().url} style={{ width: 36, height: 36 }} />
        </Button>}</Each>
      </Scroll>}
    </View>}
  </View>;
}
