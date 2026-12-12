import { signal } from "nsh";

type Request = <Result>(data: Record<string, unknown>) => Promise<Result>;
export type Contact = {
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

// The inbox and a recipient picker can be mounted together. Each owns its cursor and in-flight read.
function contactPages(request: Request, project: (row: Contact) => Contact) {
  let generation = 0;
  let active = false;
  const contacts = signal<Contact[]>([]);
  const loading = signal(false);
  const failure = signal<Failure | null>(null);
  const cursor = signal<string | null>(null);
  const seen = new Set<string>();
  const load = async (first: boolean) => {
    if (!active || (!first && (loading() || !cursor()))) return;
    const ticket = ++generation;
    loading.set(true);
    failure.set(null);
    try {
      const result = await request<Page<Contact>>({ kind: "sessions", cursor: first ? null : cursor() });
      if (ticket !== generation) return;
      const merged = new Map((first ? [] : contacts()).map((item) => [item.peer, item]));
      for (const item of result.items) {
        if (!merged.has(item.peer)) merged.set(item.peer, project(item));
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
  const stop = () => {
    active = false;
    ++generation;
    loading.set(false);
  };
  return {
    contacts, loading, failure, cursor, load, stop,
    start() { active = true; void load(true); return stop; },
    reconcile(peer: string) {
      if (active) contacts.set(contacts().map((item) => item.peer === peer ? project(item) : item));
    },
  };
}

export function createDirectMessages(request: Request) {
  let alive = true;
  let overview = 0;
  const selected = signal<Contact | null>(null);
  const unread = signal<number | null>(null);
  const chats = new Map<string, ReturnType<typeof chatState>>();
  const chat = (peer: string) => {
    if (!chats.has(peer)) chats.set(peer, chatState());
    return chats.get(peer)!;
  };
  const list = contactPages(request, (row) => {
    const state = chats.get(row.peer);
    if (!state) return row;
    const read = row.sequence && compare(state.confirmed, row.sequence) >= 0;
    const recalled = row.lastId && state.recalled.has(row.lastId);
    return { ...row, unread: read ? 0 : row.unread, preview: recalled ? "消息已撤回" : row.preview };
  });
  const refreshUnread = async () => {
    const ticket = ++overview;
    try {
      const total = await request<number | null>({ kind: "privateUnread" });
      if (!alive || ticket !== overview || (total !== null && typeof total !== "number")) return;
      const increased = (total ?? 0) > (unread() ?? 0);
      unread.set(total);
      if (increased && !list.loading()) void list.load(true);
    } catch {
      return;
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
      list.reconcile(peer);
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
    void list.load(true);
  };
  return {
    selected, list, unread, chat, refreshUnread, request, send, acknowledge,
    mount() {
      const stop = list.start();
      return () => { stop(); selected.set(null); };
    },
    dispose() {
      alive = false;
      list.stop();
      chats.clear();
    },
  };
}

export type Direct = ReturnType<typeof createDirectMessages>;

// A timeline belongs to the visible chat. Drafts, receipts and watermarks outlive this view.
export function openTimeline(direct: Direct, contact: Contact) {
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
      if (result.recalls.length || result.items.some((item) => item.recalled)) direct.list.reconcile(peer);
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
  const refresh = () => void load(true);
  state.refresh = refresh;
  refresh();
  return {
    items, loading, cursor, failure, load, state,
    rendered(messages: Message[]) {
      if (state.refresh !== refresh) return;
      for (const item of messages) {
        if (compare(item.sequence, state.rendered) > 0) state.rendered = item.sequence;
      }
      if (contact.unread || (contact.sequence && compare(state.rendered, contact.sequence) > 0)) {
        void direct.acknowledge(peer);
      }
    },
    dispose() {
      ++generation;
      if (state.refresh === refresh) state.refresh = null;
    },
  };
}
