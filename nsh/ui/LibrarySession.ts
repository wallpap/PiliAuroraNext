import { host, signal } from "nsh";
import { createFilteredList, createNumberedList } from "./FilteredList";
import type { Video } from "./VideoRow";

export type LibraryMode = "history" | "favorites";
export type Folder = { id: string; title: string; count: number; selected: boolean };
export const orders = [["mtime", "最近收藏"], ["view", "最多播放"], ["pubtime", "最近投稿"]] as const;
type Order = (typeof orders)[number][0];
type Entry = { key: string; address: string; video: Video; cid?: string | null; positionMs?: number; completed?: boolean };
type Cursor = { max: string; viewed: string };
type Page<T> = { items: T[]; hasMore: boolean };
type Query =
  | { action: "history"; max: string; viewed: string }
  | { action: "searchHistory"; keyword: string; page: number }
  | { action: "folders" }
  | { action: "folder"; id: string; keyword: string; order: Order; page: number };
type Read = <T>(request: Query) => Promise<T>;

// Owned by the library route, not the list widget. Playback may temporarily
// unmount the widget; leaving the route or replacing its account ends all reads.
export function createLibrarySession(mode: LibraryMode, read: Read = (request) => host.call("vod.query", request)) {
  const favorites = mode === "favorites";
  const folders = createNumberedList<Folder>((folder) => folder.id);
  const folder = signal<Folder | null>(null);
  const directory = () => favorites && !folder();
  const input = signal("");
  const keyword = signal("");
  const order = signal<Order>("mtime");
  const timeline = createFilteredList<Entry, string, { items: Entry[]; cursor: Cursor | null }>({
    first: "0:0", key: (item) => item.key,
    // Compare cursor values rather than the identity of objects from the bridge.
    next: ({ cursor }) => cursor ? `${cursor.max}:${cursor.viewed}` : null,
  });
  const numbered = createNumberedList<Entry>((item) => item.key);
  const results = () => favorites || keyword() ? numbered : timeline;
  const active = () => directory() ? folders : results();
  let alive = true;
  let visible = true;
  let directoryDirty = false;

  const setVisible = (value: boolean) => {
    visible = value;
    folders.setVisible(value && directory());
    timeline.setVisible(value && !favorites && !keyword());
    numbered.setVisible(value && !directory() && (favorites || !!keyword()));
  };

  const reload = () => {
    if (!alive) return;
    const selected = folder();
    const term = keyword();
    const sort = order();
    if (directory()) {
      directoryDirty = false;
      void folders.load(async () => ({ items: await read<Folder[]>({ action: "folders" }), hasMore: false }));
    } else if (selected) {
      void numbered.load(async (page) => {
        const result = await read<Page<Video>>({ action: "folder", id: selected.id, keyword: term, order: sort, page });
        return { hasMore: result.hasMore, items: result.items.map((video) => ({ key: video.bvid, address: video.bvid, video })) };
      });
    } else if (term) {
      void numbered.load((page) => read({ action: "searchHistory", keyword: term, page }));
    } else {
      void timeline.load((cursor) => {
        const [max, viewed] = cursor.split(":");
        return read({ action: "history", max, viewed });
      });
    }
  };
  const submit = (value: string) => {
    input.set(value);
    keyword.set(value.trim());
    setVisible(visible);
    if (!favorites && !keyword()) {
      numbered.dispose();
      return;
    }
    reload();
  };
  const browse = (selected: Folder | null) => {
    numbered.dispose();
    folder.set(selected);
    input.set("");
    keyword.set("");
    order.set("mtime");
    setVisible(visible);
    if (selected || directoryDirty) reload();
  };
  reload();
  return {
    mode, favorites, folders: folders.items, folder, directory, input, keyword, order, browse, submit, reload, active, setVisible,
    items: () => results().items(),
    loading: () => active().loading(), error: () => active().error(), more: () => active().more(),
    empty: () => !active().items().length,
    loadMore: () => void active().load(),
    sort: (value: Order) => { if (value !== order()) { order.set(value); reload(); } },
    back() {
      if (keyword()) submit("");
      else if (folder()) browse(null);
      else return false;
      return true;
    },
    favoritesChanged() {
      if (!alive || !favorites) return;
      // Membership changes shift offsets. Re-read page one, never append to
      // the old prefix. The directory count is refreshed when it is visible.
      directoryDirty = true;
      reload();
    },
    dispose() {
      alive = false;
      folders.dispose();
      timeline.dispose();
      numbered.dispose();
    },
  };
}
export type LibrarySession = ReturnType<typeof createLibrarySession>;
