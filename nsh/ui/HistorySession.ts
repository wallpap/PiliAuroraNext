import { host, signal } from "nsh";
import { createFilteredList, createNumberedList } from "./FilteredList";
import { createLibraryWrite, createSelection, type Receipt } from "./LibraryWrite";
import type { Video } from "./VideoRow";

// Heartbeat revision and, only when unassigned, the fallback main revision.
type Owner = [number, number | null];
type Entry = {
  key: string; address: string; video: Video; removable?: boolean;
  viewAt?: number | null; cid?: string | null; positionMs?: number; completed?: boolean;
};
type Cursor = { max: string; viewed: string };
type Change = { kind: "remove"; keys: string[] } | { kind: "clear" } | { kind: "pause"; paused: boolean };
type Query =
  | { action: "history"; max: string; viewed: string }
  | { action: "searchHistory"; keyword: string; page: number }
  | { action: "historyStatus" }
  | { action: "manageHistory"; change: Change };
type Request = <T>(query: Query & { owner: Owner }) => Promise<T>;

export function createHistorySession(owner: Owner, request: Request = (query) => host.call("vod.query", query)) {
  const input = signal("");
  const keyword = signal("");
  const timeline = createFilteredList<Entry, string, { items: Entry[]; cursor: Cursor | null }>({
    first: "0:0", key: (item) => item.key,
    next: ({ cursor }) => cursor ? `${cursor.max}:${cursor.viewed}` : null,
  });
  const search = createNumberedList<Entry>((item) => item.key);
  const active = () => keyword() ? search : timeline;
  const items = () => active().items();
  const editing = signal(false);
  const paused = signal<boolean | null>(null);
  const statusError = signal("");
  const { selection, toggle } = createSelection();
  const confirmation = signal<Change | null>(null);
  let visible = true;
  let alive = true;
  let statusRevision = 0;

  const setVisible = (value: boolean) => {
    visible = value;
    timeline.setVisible(value && !confirmation() && !keyword());
    search.setVisible(value && !confirmation() && !!keyword());
  };
  const reload = () => {
    if (!alive || editing()) return;
    const term = keyword();
    if (term) {
      void search.load((page) => request({ action: "searchHistory", owner, keyword: term, page }));
    } else {
      void timeline.load((cursor) => {
        const [max, viewed] = cursor.split(":");
        return request({ action: "history", owner, max, viewed });
      });
    }
  };
  const submit = (text: string) => {
    if (!alive || editing()) return;
    input.set(text);
    keyword.set(text.trim());
    setVisible(visible);
    if (!keyword()) {
      search.dispose();
      if (timeline.started()) return;
    }
    reload();
  };
  const readStatus = async () => {
    const revision = ++statusRevision;
    paused.set(null);
    statusError.set("");
    try {
      const value = await request<boolean>({ action: "historyStatus", owner });
      if (revision !== statusRevision) return;
      if (typeof value !== "boolean") throw new Error("暂停状态不可用");
      paused.set(value);
    } catch (error) {
      if (revision === statusRevision) statusError.set(error instanceof Error ? error.message : "暂停状态读取失败");
    }
  };
  const closeConfirmation = () => {
    confirmation.set(null);
    mutation.reset();
    setVisible(visible);
  };
  const finishEditing = () => {
    ++statusRevision;
    editing.set(false);
    selection.set(new Set());
    closeConfirmation();
  };
  const refresh = (change: Change) => {
    if (change.kind === "pause") {
      closeConfirmation();
      void readStatus();
      return;
    }
    finishEditing();
    // A search deletion also invalidates the covered timeline. Rebuild it
    // lazily when the user clears the search, even if its old read finishes.
    if (keyword()) timeline.dispose();
    reload();
  };
  const mutation = createLibraryWrite<Change>(
    (change) => request<Receipt>({ action: "manageHistory", owner, change }),
    (change) => {
      if (change.kind === "pause") {
        paused.set(change.paused);
        closeConfirmation();
      } else refresh(change);
    },
  );
  const ready = () => alive && !active().loading() && !active().error() && !confirmation();
  const manage = () => {
    if (!ready() || editing()) return;
    editing.set(true);
    if (!keyword()) void readStatus();
  };
  const prepare = (change: Change) => {
    if (!editing() || !ready()) return;
    if (change.kind === "remove") {
      const available = new Set(items().filter((item) => item.removable).map((item) => item.key));
      if (!change.keys.length || change.keys.some((key) => !available.has(key))) return;
    } else if (keyword() || (change.kind === "pause" && paused() !== !change.paused)) return;
    confirmation.set(change);
    setVisible(visible);
  };
  const cancel = () => {
    if (mutation.saving() || mutation.review()) return;
    if (confirmation()) closeConfirmation();
    else finishEditing();
  };
  reload();
  return {
    mode: "history" as const, input, keyword, active, items, submit, reload, setVisible,
    ready, editing, manage, selection, toggle, paused, statusError, readStatus,
    confirmation, prepare, mutation, refresh, cancel,
    back() {
      if (mutation.review()) return false;
      if (editing()) cancel();
      else if (keyword()) submit("");
      else return false;
      return true;
    },
    dispose() {
      alive = false;
      ++statusRevision;
      mutation.dispose();
      timeline.dispose();
      search.dispose();
    },
  };
}
export type HistorySession = ReturnType<typeof createHistorySession>;
