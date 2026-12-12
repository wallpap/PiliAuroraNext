import { signal } from "nsh";
import { createContactManagement } from "./ContactManagement";

export type Request = <Result>(data: Record<string, unknown>) => Promise<Result>;
export type Contact = {
  peer: string; name?: string; avatar?: string; sequence: string | null;
  preview: string; muted?: boolean; lastId?: string; timestamp?: number; unread: number;
};
type Message = {
  id: string; sequence: string; text: string; timestamp?: number;
  outgoing: boolean; recalled: boolean; image?: string; media?: string;
};
type Page<Row> = { items: Row[]; cursor: string | null };
export type VideoShare = { aid: string; title: string; author: string; authorId: string; cover: string | null };
type ShareDraft = { card: VideoShare; cardSent: boolean };
type Receipt = { state: "sent" | "unknown" } | { state: "rejected"; message: string };
type Failure = { first: boolean; message: string };
const compare = (left: string, right: string) =>
  left.length - right.length || (left === right ? 0 : left < right ? -1 : 1);
const failed = (error: unknown, first: boolean) => ({
  first, message: error instanceof Error ? error.message : "读取私信失败",
});

function chatState() {
  const phase = signal<"idle" | "sending" | "unknown" | "review">("idle");
  const share = signal<ShareDraft | null>(null);
  const note = signal("");
  const feedback = signal("");
  const clearShare = () => {
    share.set(null);
    note.set("");
    feedback.set("");
  };
  return {
    draft: signal(""), share, note, feedback, phase, clearShare,
    beginShare(card: VideoShare) {
      if (share() || phase() !== "idle") return () => {};
      const initial = { card, cardSent: false };
      feedback.set("");
      share.set(initial);
      // Closing a picker without editing or sending must not replace the text composer.
      return () => {
        if (share() === initial && phase() === "idle" && !note() && !feedback()) clearShare();
      };
    },
    review(sent: boolean) {
      if (phase() !== "review") return;
      const current = share();
      if (sent && current) {
        if (!current.cardSent && note().trim()) share.set({ ...current, cardSent: true });
        else clearShare();
      }
      feedback.set("");
      phase.set("idle");
    },
    sending: () => phase() === "sending",
    uncertain: () => phase() === "unknown" || phase() === "review",
    ackError: signal(false),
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
    removed(peer: string, confirmed: boolean) {
      // A page requested before the removal must never restore that row.
      ++generation;
      loading.set(false);
      if (confirmed) contacts.set(contacts().filter((item) => item.peer !== peer));
      if (active && !confirmed) void load(true);
    },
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
  const muted = new Set<string>();
  const notice = signal("");
  const pickers = new Set<ReturnType<typeof contactPages>>();
  const list = contactPages(request, (row) => {
    const state = chats.get(row.peer);
    const settings = { muted: muted.has(row.peer) };
    if (!state) return { ...row, ...settings };
    const read = row.sequence && compare(state.confirmed, row.sequence) >= 0;
    const recalled = row.lastId && state.recalled.has(row.lastId);
    return { ...row, ...settings, unread: read ? 0 : row.unread, preview: recalled ? "消息已撤回" : row.preview };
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
  const management = createContactManagement(request, {
    sending: (peer) => !!chats.get(peer)?.sending(),
    hasDraft(peer) {
      const state = chats.get(peer);
      return !!state && (!!state.draft() || !!state.share() || state.uncertain());
    },
    muted(peer, value) {
      if (value) muted.add(peer);
      else muted.delete(peer);
      list.reconcile(peer);
    },
    removed({ peer, name }, confirmed) {
      if (confirmed) {
        chats.delete(peer);
        muted.delete(peer);
      }
      list.removed(peer, confirmed);
      for (const picker of pickers) picker.removed(peer, confirmed);
      notice.set(confirmed ? "已移除会话" : `移除结果待确认，请核对会话列表（${name || peer}）。`);
      void refreshUnread();
    },
  });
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
  const deliver = async (data: Record<string, unknown>): Promise<Receipt> => {
    try {
      const result = await request<Receipt>(data);
      if (result?.state === "sent" || result?.state === "rejected") return result;
    } catch {
      // A lost bridge response is not evidence that the server rejected a write.
    }
    return { state: "unknown" };
  };
  const send = async (peer: string, share?: ShareDraft) => {
    const state = chat(peer);
    if (!alive || management.pending() === peer || state.phase() !== "idle") return;
    const text = share ? state.note() : state.draft();
    if (share) {
      if (state.share() !== share || (share.cardSent && !text.trim())) return;
    } else if (!state.refresh || state.share() || !text.trim()) return;

    // One lease across both writes. A confirmed card is never part of a note retry.
    state.phase.set("sending");
    state.feedback.set("");
    let receipt: Receipt;
    if (share && !share.cardSent) {
      receipt = await deliver({ kind: "sendVideo", peer, card: share.card });
      if (!alive) return;
      if (receipt.state === "sent" && text.trim()) {
        state.share.set({ ...share, cardSent: true });
        receipt = await deliver({ kind: "sendText", peer, text });
      }
    } else {
      receipt = await deliver({ kind: "sendText", peer, text });
    }
    if (!alive) return;
    const partial = state.share()?.cardSent;
    if (receipt.state === "sent") {
      if (share) state.clearShare();
      else if (state.draft() === text) state.draft.set("");
      state.feedback.set(share ? "分享已发送" : "已发送");
    } else if (receipt.state === "rejected") {
      state.feedback.set(partial ? `卡片已发送，附言未发送：${receipt.message}` : receipt.message);
    } else {
      const subject = partial ? "卡片已发送，附言" : share ? "分享卡片" : "";
      state.feedback.set(`${subject}发送结果待确认，请核对聊天记录。`);
    }
    state.phase.set(receipt.state === "unknown" ? "unknown" : "idle");
    if (receipt.state !== "rejected" || partial) {
      state.refresh?.();
      void list.load(true);
    }
  };
  return {
    selected, list, unread, chat, refreshUnread, request, send, acknowledge,
    management, notice,
    recipients() {
      const picker = contactPages(request, (row) => row);
      return {
        ...picker,
        start() {
          pickers.add(picker);
          const stop = picker.start();
          return () => { stop(); pickers.delete(picker); };
        },
      };
    },
    back() {
      if (management.back()) return true;
      if (!selected()) return false;
      selected.set(null);
      return true;
    },
    mount() {
      const stop = list.start();
      return () => { stop(); selected.set(null); management.close(); };
    },
    dispose() {
      alive = false;
      list.stop();
      for (const picker of pickers) picker.stop();
      pickers.clear();
      management.dispose();
      chats.clear();
    },
  };
}

export type Direct = ReturnType<typeof createDirectMessages>;

// A timeline belongs to the visible chat. Drafts, receipts and watermarks outlive this view.
export function openTimeline(direct: Direct, contact: Contact) {
  const peer = contact.peer;
  const state = direct.chat(peer);
  if (state.phase() === "review") state.phase.set("unknown");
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
      if (first && state.phase() === "unknown") state.phase.set("review");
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
