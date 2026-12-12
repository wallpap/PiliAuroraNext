import { cleanup, Image, List, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color } from "./Controls";

export function messageTime(seconds?: number) {
  if (!seconds) return "";
  const date = new Date(seconds * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function badge(label: string, count?: number | null) {
  return count ? `${label} · ${count > 99 ? "99+" : count}` : label;
}

type Request = <Result>(data: Record<string, unknown>) => Promise<Result>;
type Contact = {
  peer: string; name?: string; avatar?: string; sequence: string | null;
  preview: string; lastId?: string; timestamp?: number; unread: number;
};
type Message = {
  id: string; sequence: string; text: string; timestamp?: number;
  outgoing: boolean; recalled: boolean; image?: string; media?: string;
};
type Page<Row> = { items: Row[]; cursor: string | null };
type Receipt = { state: "sent" | "unknown" } | { state: "rejected"; message: string };
type Failure = { first: boolean; message: string };
const name = (contact: Contact) => contact.name || `UID ${contact.peer}`;
const compare = (left: string, right: string) =>
  left.length - right.length || (left === right ? 0 : left < right ? -1 : 1);
const failed = (error: unknown, first: boolean) => ({
  first, message: error instanceof Error ? error.message : "读取私信失败",
});

function chatState() {
  return {
    draft: signal(""), sending: signal(false), feedback: signal(""),
    uncertain: signal(false), checked: signal(false), ackError: signal(false),
    confirmed: "0", rendered: "0", acknowledging: false, recalled: new Set<string>(),
    refresh: null as (() => void) | null,
  };
}

export function createDirectMessages(request: Request) {
  let alive = true;
  let generation = 0;
  let overview = 0;
  let active = false;
  const selected = signal<Contact | null>(null);
  const contacts = signal<Contact[]>([]);
  const loading = signal(false);
  const failure = signal<Failure | null>(null);
  const cursor = signal<string | null>(null);
  const seen = new Set<string>();
  const unread = signal<number | null>(null);
  const chats = new Map<string, ReturnType<typeof chatState>>();
  const chat = (peer: string) => {
    if (!chats.has(peer)) chats.set(peer, chatState());
    return chats.get(peer)!;
  };
  const refreshUnread = async () => {
    const ticket = ++overview;
    try {
      const total = await request<number | null>({ kind: "privateUnread" });
      if (!alive || ticket !== overview || (total !== null && typeof total !== "number")) return;
      const increased = (total ?? 0) > (unread() ?? 0);
      unread.set(total);
      if (increased && active && !loading()) void load(true);
    } catch {
      return;
    }
  };
  const load = async (first: boolean) => {
    if (!active || !alive || (!first && (loading() || !cursor()))) return;
    const ticket = ++generation;
    loading.set(true);
    failure.set(null);
    try {
      const result = await request<Page<Contact>>({ kind: "sessions", cursor: first ? null : cursor() });
      if (ticket !== generation) return;
      const merged = new Map((first ? [] : contacts()).map((item) => [item.peer, item]));
      for (const item of result.items) {
        const state = chats.get(item.peer);
        if (state && item.sequence && compare(state.confirmed, item.sequence) >= 0) item.unread = 0;
        if (item.lastId && state?.recalled.has(item.lastId)) item.preview = "消息已撤回";
        merged.set(item.peer, item);
      }
      contacts.set([...merged.values()]);
      if (first) seen.clear();
      cursor.set(result.cursor && !seen.has(result.cursor) ? result.cursor : null);
      if (result.cursor) seen.add(result.cursor);
    } catch (error) {
      if (ticket === generation) failure.set(failed(error, first));
    } finally {
      if (ticket === generation) loading.set(false);
    }
  };
  const acknowledge = async (peer: string, retry = false) => {
    const state = chat(peer);
    const sequence = state.rendered;
    if (!alive || !state.refresh || state.acknowledging || compare(sequence, state.confirmed) <= 0 ||
        (state.ackError() && !retry)) return;
    state.acknowledging = true;
    state.ackError.set(false);
    try {
      await request({ kind: "readConversation", peer, sequence });
      if (!alive) return;
      state.confirmed = sequence;
      ++generation;
      loading.set(false);
      contacts.set(contacts().map((item) => item.peer === peer && item.sequence && compare(sequence, item.sequence) >= 0
        ? { ...item, unread: 0 } : item));
      void refreshUnread();
    } catch {
      if (alive) state.ackError.set(true);
    } finally {
      state.acknowledging = false;
      if (alive && compare(state.rendered, sequence) > 0) void acknowledge(peer, true);
    }
  };
  const send = async (peer: string) => {
    const state = chat(peer);
    const text = state.draft();
    if (!alive || !state.refresh || !text.trim() || state.sending() || state.uncertain()) return;
    state.sending.set(true);
    state.feedback.set("");
    let receipt: Receipt;
    try {
      receipt = await request<Receipt>({ kind: "sendText", peer, text });
    } catch {
      receipt = { state: "unknown" };
    }
    if (!alive) return;
    state.sending.set(false);
    if (receipt.state === "rejected") {
      state.feedback.set(receipt.message);
      return;
    }
    if (receipt.state === "sent") {
      if (state.draft() === text) state.draft.set("");
      state.feedback.set("已发送");
    } else {
      state.uncertain.set(true);
      state.checked.set(false);
      state.feedback.set("发送结果待确认，请核对聊天记录。");
    }
    state.refresh?.();
    if (active) void load(true);
  };
  return {
    selected, contacts, loading, failure, cursor, unread, chat, load, refreshUnread, request, send, acknowledge,
    mount() {
      active = true;
      void load(true);
      return () => {
        active = false;
        ++generation;
        loading.set(false);
        selected.set(null);
      };
    },
    dispose() {
      alive = false;
      ++generation;
      chats.clear();
    },
  };
}

type Direct = ReturnType<typeof createDirectMessages>;

type DirectProps = { direct: Direct; openVideo: (address: string) => void; visible: () => boolean };
const mediaLabel = (address: string) => address.startsWith("live") ? "进入直播间"
  : address.startsWith("ep") ? "查看剧集" : "查看视频";

function Conversation(props: DirectProps & { contact: Contact }) {
  const { direct, contact } = props;
  const peer = contact.peer;
  const state = direct.chat(peer);
  const items = signal<Message[]>([]);
  const failure = signal<Failure | null>(null);
  const cursor = signal<string | null>(null);
  const loading = signal(false);
  const recalled = state.recalled;
  const seen = new Set<string>();
  let generation = 0;
  const load = async (first: boolean) => {
    if (!first && (loading() || !cursor())) return;
    const ticket = ++generation;
    loading.set(true);
    failure.set(null);
    try {
      const result = await direct.request<Page<Message> & { recalls: string[] }>({
        kind: "conversation", peer, cursor: first ? null : cursor(),
      });
      if (ticket !== generation) return;
      const merged = new Map((first ? [] : items()).map((message) => [message.id, message]));
      for (const key of result.recalls) recalled.add(key);
      for (const message of result.items) {
        if (message.recalled) recalled.add(message.id);
        merged.set(message.id, message);
      }
      if (contact.lastId && recalled.has(contact.lastId)) {
        direct.contacts.set(direct.contacts().map((row) => row.peer === peer && row.lastId === contact.lastId
          ? { ...row, preview: "消息已撤回" } : row));
      }
      items.set([...merged.values()].map((message) => recalled.has(message.id)
        ? { ...message, text: "消息已撤回", image: undefined, media: undefined, recalled: true } : message)
        .sort((left, right) => compare(right.sequence, left.sequence)));
      if (first) seen.clear();
      cursor.set(result.cursor && !seen.has(result.cursor) ? result.cursor : null);
      if (result.cursor) seen.add(result.cursor);
      if (first && state.uncertain()) state.checked.set(true);
      if (first && state.ackError()) void direct.acknowledge(peer, true);
    } catch (error) {
      if (ticket === generation) failure.set(failed(error, first));
    } finally {
      if (ticket === generation) loading.set(false);
    }
  };
  state.refresh = () => void load(true);
  cleanup(() => { ++generation; state.refresh = null; });
  state.refresh();
  return (
    <View style={{ flex: 1, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, minWidth: 0, color: color.text, fontSize: 17, numberOfLines: 1 }}>{name(contact)}</Text>
        {cursor() && <Action label="更早记录" disabled={loading()} run={() => void load(false)} />}
        <Action label="刷新记录" disabled={loading()} run={() => void load(true)} />
      </View>
      <List each={items()} inverted keyExtractor={(message) => message.id} estimatedItemSize={84}
        style={{ flex: 1 }} onViewableItemsChange={({ viewableItems }) => {
          if (!state.refresh || !props.visible()) return;
          for (const { item } of viewableItems) {
            if (compare(item.sequence, state.rendered) > 0) state.rendered = item.sequence;
          }
          if (contact.unread || (contact.sequence && compare(state.rendered, contact.sequence) > 0)) {
            void direct.acknowledge(peer);
          }
        }}>
        {(message) => (
          <View style={{ width: "100%", paddingVertical: 7, gap: 4, alignItems: message().outgoing ? "flex-end" : "flex-start" }}>
            <Text style={{ fontSize: 12, color: color.secondary }}>{messageTime(message().timestamp)}</Text>
            <View style={{ maxWidth: "85%", borderRadius: 10, padding: 10,
              backgroundColor: message().outgoing ? color.accent : color.surface }}>
              {message().media ? (
                <Button accessibilityLabel={mediaLabel(message().media!)} onPress={() => {
                  const address = message().media;
                  if (address && !recalled.has(message().id)) props.openVideo(address);
                }} style={{ width: 208, maxWidth: "100%", gap: 6 }}>
                  {message().image && <Image src={message().image!} style={{ width: "100%", aspectRatio: 16 / 9, borderRadius: 6 }} />}
                  <Text style={{ color: message().outgoing ? color.background : color.text, numberOfLines: 2, fontSize: 15 }}>
                    {message().text}
                  </Text>
                  <Text style={{ color: message().outgoing ? color.background : color.accent, fontSize: 13 }}>
                    {mediaLabel(message().media!)}
                  </Text>
                </Button>
              ) : message().image ? <Image src={message().image!} style={{ width: 172, height: 144, objectFit: "contain" }} />
                : <Text style={{ color: message().outgoing ? color.background : color.text, fontSize: 15 }}>{message().text}</Text>}
            </View>
          </View>
        )}
      </List>
      {loading() ? <Text style={{ color: color.secondary }}>正在读取聊天记录…</Text>
        : failure() ? <Action label={`${failure()!.message}，重试`} run={() => void load(failure()!.first)} />
          : !items().length && <Text style={{ color: color.secondary }}>暂无聊天记录</Text>}
      {state.ackError() && <Action label="重试已读确认" run={() => void direct.acknowledge(peer, true)} />}
      {!!state.feedback() && <Text style={{ color: color.secondary }}>{state.feedback()}</Text>}
      {state.uncertain() && state.checked() && <Action label="已核对，继续编辑" run={() => {
        state.uncertain.set(false);
        state.feedback.set("");
      }} />}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Input accessibilityLabel="私信正文" placeholder="输入私信" multiline maxLength={500}
          readonly={state.sending() || state.uncertain()} value={state.draft()} onChange={({ value }) => {
            if (!state.sending() && !state.uncertain()) state.draft.set(value);
          }} style={{ flex: 1, minWidth: 0, minHeight: 44, maxHeight: 120, padding: 10, fontSize: 15,
            backgroundColor: color.surface, color: color.text, borderRadius: 8 }} />
        <Action label={state.sending() ? "发送中…" : "发送"} primary
          disabled={!state.draft().trim() || state.sending() || state.uncertain()} run={() => void direct.send(peer)} />
      </View>
    </View>
  );
}

export function DirectMessages(props: DirectProps) {
  const direct = props.direct;
  cleanup(direct.mount());
  return (
    <>
      <View accessibilityElementsHidden={!!direct.selected()} style={{
        flex: 1, flexDirection: "column", gap: 8, display: direct.selected() ? "none" : "flex",
      }}>
        <List each={direct.contacts()} estimatedItemSize={80} keyExtractor={(item) => item.peer} style={{ flex: 1 }}>
          {(item) => (
            <Button accessibilityLabel={`与${name(item())}的私信`} onPress={() => direct.selected.set(item())}
              style={{ width: "100%", minHeight: 72, alignItems: "center", flexDirection: "row", padding: 8,
                gap: 10, borderBottomWidth: 1, borderBottomColor: color.divider }}
              hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}>
              {item().avatar && <Image src={item().avatar!} style={{ width: 42, height: 42, borderRadius: 21 }} />}
              <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                <Text style={{ color: color.text, fontWeight: "600", numberOfLines: 1 }}>{badge(name(item()), item().unread)}</Text>
                <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 2 }}>{item().preview || "暂无消息"}</Text>
              </View>
              <Text style={{ color: color.secondary, fontSize: 12 }}>{messageTime(item().timestamp).slice(5)}</Text>
            </Button>
          )}
        </List>
        {direct.loading() ? <Text style={{ color: color.secondary }}>正在读取会话…</Text>
          : direct.failure() ? <Action label={`${direct.failure()!.message}，重试`}
              run={() => void direct.load(direct.failure()!.first)} />
            : direct.cursor() ? <Action label="更多会话" run={() => void direct.load(false)} />
              : !direct.contacts().length && <Text style={{ color: color.secondary }}>暂无一对一私信</Text>}
        <Action label="刷新会话" disabled={direct.loading()} run={() => {
          void direct.load(true);
          void direct.refreshUnread();
        }} />
      </View>
      <Each of={direct.selected() ? [direct.selected()!] : []}>
        {(contact) => <Conversation direct={direct} contact={contact()} openVideo={props.openVideo} visible={props.visible} />}
      </Each>
    </>
  );
}
