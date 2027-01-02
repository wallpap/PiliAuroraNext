import { batch, computed, host, signal } from "nsh";
import { createFilteredList } from "./FilteredList";

export type Vote = "like" | "dislike";
export type CommentEmote = { text: string; url: string; fallback?: string[]; size: 20 | 40 };
export type Comment = {
  id: string; author: string; message: string; likes: number; replies: number; pinned: boolean;
  avatar?: string | null; created?: number | null; pictures?: string[];
  emotes?: CommentEmote[];
  vote: Vote | "none"; ownUid: string | null;
};
type Page = { items: Comment[]; count: number | null; offset: string | null; hasMore: boolean };
type Change =
  | { kind: "publish"; root: string | null; parent: string | null; message: string }
  | { kind: Vote; id: string; enabled: boolean }
  | { kind: "delete"; id: string; author: string };
type Receipt =
  | { state: "confirmed"; item: Comment | null; archiveError?: string }
  | { state: "rejected"; message: string }
  | { state: "unknown" };
export type Subject = { video: string } | { article: string } | { draw: string } | { dynamic: string }
  | { audio: string } | { course: string } | { match: string } | { music: string };
type Target = { subject: Subject; roleRevision: number | null };
type Read = Target & { action: "comments"; root: string | null; page: number; offset: string; hot: boolean };
type Write = Target & { action: "commentWrite"; request: Change };
export type CommentQuery = Read | Write;
type Request = <T>(query: CommentQuery) => Promise<T>;
type Patch = Partial<Pick<Comment, "vote" | "likes" | "replies">>;

// Each ordering and the open thread own their raw cursor. A guest's offset can
// cycle even when page numbers advance, so it is the actual key for that reader.
function createReader(target: Target, request: Request, hot: boolean, root: string | null) {
  const guest = root === null && target.roleRevision === null;
  const count = signal<number | null>(null);
  const uncertain = signal(false);
  const posted = signal<Comment[]>([]);
  const patches = signal(new Map<string, Patch>());
  const previous = signal<{ rows: Comment[]; position: { firstVisible: number } } | null>(null);
  let page = 1;
  const list = createFilteredList<Comment, number | string, Page>({
    first: guest ? "" : 1,
    key: (item) => item.id,
    next(result) {
      if (page === 1 && previous()) {
        posted.set([]);
        patches.set(new Map());
        previous.set(null);
      }
      if (page === 1 || result.count !== null) count.set(result.count);
      if (!result.hasMore || page >= 100) return null;
      ++page;
      return guest ? result.offset || null : page;
    },
  });
  list.setVisible(false);
  const read = (cursor: number | string) => request<Page>({
    ...target, action: "comments", root, hot, page, offset: typeof cursor === "string" ? cursor : "",
  });
  const position = () => previous()?.position ?? list.position();
  const items = computed(() => {
    const snapshot = previous();
    if (snapshot) return snapshot.rows;
    const rows = list.items();
    const additions = posted();
    if (!additions.length) return rows;
    const ids = new Set(additions.map((item) => item.id));
    const rest = rows.filter((row) => !ids.has(row.id));
    if (root) return rest.concat(additions);
    const first = rest.findIndex((row) => !row.pinned);
    return first < 0 ? rest.concat(additions) : [...rest.slice(0, first), ...additions, ...rest.slice(first)];
  });
  return {
    ...list, position, items, count, root, uncertain, previous,
    // Only a user refresh can retain the prior snapshot. Deletes and changes
    // to the filter must hide affected rows immediately, even if a read fails.
    reload(keep = false) {
      return batch(() => {
        page = 1;
        if (keep && items().length) previous.set({ rows: items(), position: position() });
        else {
          previous.set(null);
          count.set(null);
          posted.set([]);
          patches.set(new Map());
        }
        return list.load(read);
      });
    },
    show() {
      list.setVisible(true);
      if (!list.started()) void list.load(read);
    },
    // Apply confirmed changes only to rendered cells, including rows arriving
    // on a page that was already in flight in the other ordering.
    current(item: Comment) {
      const patch = patches().get(item.id);
      return patch ? { ...item, ...patch } : item;
    },
    patch(id: string, update: Patch) {
      const before = patches();
      patches.set(new Map(before).set(id, { ...before.get(id), ...update }));
    },
    published(item: Comment) {
      if (items().some((row) => row.id === item.id)) return;
      posted.set(root ? [...posted(), item] : [item, ...posted()]);
      if (count() !== null) count.set(count()! + 1);
    },
  };
}

type Reader = ReturnType<typeof createReader>;
type Draft = { text: string; state: "editing" | "unknown" | "review" };
const empty: Draft = { text: "", state: "editing" };

export function createCommentSession(subject: Subject, revision?: number,
  request: Request = (query) => host.call("vod.query", query)) {
  const target = { subject, roleRevision: revision ?? null };
  const popular = createReader(target, request, true, null);
  const latest = createReader(target, request, false, null);
  const main = signal(popular);
  const thread = signal<{ root: Comment; reader: Reader } | null>(null);
  const active = () => thread()?.reader ?? main();
  const parent = signal<Comment | null>(null);
  const drafts = new Map<string, Draft>();
  const draft = signal(empty);
  const deleting = signal<Comment | null>(null);
  const writing = signal(false);
  const composing = signal(false);
  const notice = signal("");
  const uncertain = () => active().uncertain();
  const needsReview = () => uncertain() || draft().state === "unknown";
  const busy = () => writing() || active().loading();
  const visible = signal(false);
  const canWrite = () => alive && visible() && revision !== undefined && !busy() && !uncertain() && !active().previous();
  let alive = true;
  let generation = 0;
  let invalidated = false;

  const setVisible = (value: boolean) => {
    if (!alive) return;
    visible.set(value);
    if (value) active().show();
    else active().setVisible(false);
  };
  const changeParent = (item: Comment | null) => {
    parent.set(item);
    draft.set(drafts.get(item?.id ?? "") ?? empty);
    deleting.set(null);
    notice.set("");
  };
  const setDraft = (next: Draft) => {
    const key = parent()?.id ?? "";
    if (next.text) drafts.set(key, next);
    else drafts.delete(key);
    draft.set(next);
  };
  const select = (next: Reader, root: Comment | null) => {
    ++generation;
    active().setVisible(false);
    thread()?.reader.dispose();
    batch(() => {
      composing.set(false);
      if (!root) main.set(next);
      thread.set(root ? { root, reader: next } : null);
      changeParent(root);
      if (visible()) next.show();
    });
  };
  const switchSort = (hot: boolean) => {
    const next = hot ? popular : latest;
    if (!alive || thread() || writing() || main() === next) return;
    select(next, null);
  };
  const openThread = (root: Comment) => {
    if (!alive || writing() || thread()) return;
    select(createReader(target, request, true, root.id), root);
  };
  const back = () => {
    if (writing()) return true;
    if (composing()) composing.set(false);
    else if (deleting()) deleting.set(null);
    else if (thread() && parent()?.id !== thread()!.root.id) changeParent(thread()!.root);
    else if (thread()) select(main(), null);
    else return false;
    return true;
  };
  const refresh = async (keep = true) => {
    if (!alive || writing()) return;
    const owner = ++generation;
    const selected = parent();
    deleting.set(null);
    notice.set("");
    await active().reload(keep);
    if (!alive || owner !== generation || active().error()) return;
    active().uncertain.set(false);
    if (parent() === selected && draft().state === "unknown") setDraft({ ...draft(), state: "review" });
  };
  const other = () => main() === popular ? latest : popular;
  const patch = (id: string, update: Patch) => {
    active().patch(id, update);
    if (!thread()) other().patch(id, update);
  };
  const updateReplies = (delta: number) => {
    const root = thread()?.root;
    if (!root) return;
    const replies = Math.max(0, main().current(root).replies + delta);
    popular.patch(root.id, { replies });
    latest.patch(root.id, { replies });
  };
  const invalidateOther = () => {
    if (!thread() && other().started()) void other().reload();
  };
  const invalidate = () => {
    if (!alive) return;
    if (writing()) { invalidated = true; return; }
    ++generation;
    if (thread()) select(main(), null);
    deleting.set(null);
    for (const reader of [popular, latest]) {
      if (reader.started()) void reader.reload();
    }
  };
  const submit = async (change: Change, item?: Comment) => {
    if (!canWrite()) return;
    const submitted = draft();
    writing.set(true);
    deleting.set(null);
    notice.set("");
    let result: Receipt;
    try {
      result = await request<Receipt>({ ...target, action: "commentWrite", request: change });
    } catch {
      result = { state: "unknown" };
    }
    if (!alive) return;
    writing.set(false);
    if (result.state === "rejected") {
      notice.set(result.message);
    } else if (result.state === "unknown") {
      if (change.kind === "publish") {
        composing.set(false);
        setDraft({ ...submitted, state: "unknown" });
      } else {
        active().uncertain.set(true);
        invalidateOther();
      }
    } else if (change.kind === "publish") {
      composing.set(false);
      setDraft(empty);
      updateReplies(1);
      if (result.item) {
        active().published(result.item);
        if (!thread() && other().started()) {
          if (other().previous()) void other().reload();
          else other().published(result.item);
        }
      } else {
        invalidateOther();
        void refresh(false);
      }
      notice.set(result.archiveError ? "已发布，本机记录保存失败" : "已发布");
    } else if (change.kind === "delete") {
      drafts.delete(change.id);
      if (parent()?.id === change.id) changeParent(thread()?.root ?? null);
      updateReplies(-1);
      // Numbered pages shift after removal. Restart affected readers only.
      invalidateOther();
      void refresh(false);
      notice.set(result.archiveError ? "已删除评论，本机记录清理失败" : "已删除评论");
    } else if (item) {
      const vote = change.enabled ? change.kind : "none";
      const likes = Math.max(0, item.likes + Number(vote === "like") - Number(item.vote === "like"));
      patch(item.id, { vote, likes });
    }
    if (invalidated) {
      invalidated = false;
      invalidate();
    }
  };
  return {
    signedIn: revision !== undefined, active, thread, parent, total: () => main().count(), hot: () => main() === popular,
    readers() {
      const current = active();
      const readers = [popular, latest].filter(reader => reader === current || reader.started());
      if (current.root) readers.push(current);
      return readers;
    },
    draft, composing, deleting, busy, canWrite, writing, notice, uncertain, needsReview,
    setVisible, switchSort, openThread, back, refresh, invalidate,
    closeThread() {
      if (alive && thread() && !writing()) select(main(), null);
    },
    replyTo(item: Comment, openComposer = false) {
      if (!alive || !thread() || writing()) return;
      changeParent(item);
      if (openComposer) composing.set(true);
    },
    edit(text: string) {
      if (alive && !writing() && draft().state === "editing") setDraft({ text, state: "editing" });
    },
    reviewed() {
      if (draft().state === "review") setDraft({ ...draft(), state: "editing" });
    },
    publish() {
      const message = draft().text.trim();
      if (!message || draft().state !== "editing") return;
      return submit({ kind: "publish", message, root: active().root, parent: parent()?.id ?? null });
    },
    vote(item: Comment, kind: Vote) {
      return submit({ kind, id: item.id, enabled: item.vote !== kind }, item);
    },
    remove() {
      const item = deleting();
      if (item?.ownUid) return submit({ kind: "delete", id: item.id, author: item.ownUid });
    },
    dispose() {
      alive = false;
      ++generation;
      popular.dispose();
      latest.dispose();
      thread()?.reader.dispose();
      drafts.clear();
    },
  };
}

export type CommentSession = ReturnType<typeof createCommentSession>;
