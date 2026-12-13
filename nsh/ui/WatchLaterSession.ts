import { host, signal } from "nsh";
import { createNumberedList } from "./FilteredList";
import { createLibraryWrite, createSelection, type Receipt } from "./LibraryWrite";
import type { Video } from "./VideoRow";

export type LaterEntry = { aid: string; video: Video; completed?: boolean; positionMs?: number };
type Page = { items: LaterEntry[]; count?: number | null; hasMore: boolean };
type Filters = { keyword: string; viewed: 0 | 2; ascending: boolean };
type Read = (query: Filters & { page: number; roleRevision: number }) => Promise<Page>;
export const clearLabels = { invalid: "清空失效视频", completed: "清空已看完视频", all: "清空全部视频" } as const;
type Scope = keyof typeof clearLabels;
type Removal = { kind: "remove"; aids: string[] } | { kind: "clear"; scope: Scope };
type Change = Removal | { kind: "add"; aid: string };
export const saveLater = (roleRevision: number, change: Change) =>
  host.call<Receipt>("vod.query", { action: "manageWatchLater", roleRevision, change });

export function createWatchLaterSession(
  revision: number,
  read: Read = (query) => host.call("vod.query", { action: "watchLater", ...query }),
  write = saveLater,
) {
  const input = signal("");
  const filters = signal<Filters>({ keyword: "", viewed: 0, ascending: false });
  const list = createNumberedList<LaterEntry>((entry) => entry.aid);
  const count = signal<number | null>(null);
  const editing = signal<"select" | "clear" | null>(null);
  const { selection, toggle: toggleKey } = createSelection();
  const confirmation = signal<Removal | null>(null);
  const mutation = createLibraryWrite<Removal>((change) => write(revision, change), () => reload());
  const { saving, review, failure } = mutation;
  let alive = true;
  let visible = true;

  const setVisible = (value: boolean) => {
    visible = value;
    list.setVisible(value && !confirmation());
  };
  const cancel = () => {
    if (saving() || review()) return;
    failure.set("");
    if (confirmation()) {
      confirmation.set(null);
      list.setVisible(visible);
    } else {
      editing.set(null);
      selection.set(new Set());
    }
  };
  // Writes shift every subsequent offset. Only a new first page can establish
  // a usable boundary. Keep the input draft separate from the committed query.
  const reload = (patch: Partial<Filters> = {}) => {
    if (!alive || saving()) return;
    const query = { ...filters(), ...patch };
    filters.set(query);
    confirmation.set(null);
    editing.set(null);
    selection.set(new Set());
    mutation.reset();
    count.set(null);
    list.setVisible(visible);
    void list.load(async (page) => {
      const result = await read({ ...query, page, roleRevision: revision });
      if (alive && query === filters() && page === 1) count.set(result.count ?? null);
      return result;
    });
  };
  const submit = (text: string) => {
    if (saving() || confirmation()) return;
    input.set(text);
    reload({ keyword: text.trim() });
  };
  const canManage = () => alive && !list.loading() && !list.error() && !confirmation();
  const canClear = () => !filters().keyword && !filters().viewed;
  const toggle = (entry: LaterEntry) => {
    if (editing() !== "select" || confirmation()) return;
    toggleKey(entry.aid);
  };
  const prepare = (change: Removal) => {
    if (!canManage()) return;
    if (change.kind === "clear") {
      if (!canClear() || editing() !== "clear") return;
    } else {
      const available = new Set(list.items().map((item) => item.aid));
      if (!change.aids.length || change.aids.some((id) => !available.has(id))) return;
    }
    list.setVisible(false);
    confirmation.set(change);
  };
  const confirm = async () => {
    const change = confirmation();
    if (change) await mutation.submit(change);
  };
  reload();
  return {
    mode: "later" as const, input, filters, list, count, editing, selection, confirmation, saving, review, failure,
    setVisible, submit, reload, toggle, canManage, canClear, prepare, confirm, cancel,
    back() {
      if (saving()) return true;
      if (review()) return false;
      if (confirmation() || editing()) cancel();
      else if (filters().keyword) submit("");
      else return false;
      return true;
    },
    dispose() { alive = false; mutation.dispose(); list.dispose(); },
  };
}
export type WatchLaterSession = ReturnType<typeof createWatchLaterSession>;
