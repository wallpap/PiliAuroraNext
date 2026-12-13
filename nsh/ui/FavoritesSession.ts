import { host, signal } from "nsh";
import { createNumberedList } from "./FilteredList";
import type { Video } from "./VideoRow";

export type Folder = { id: string; title: string; count: number; selected: boolean };
export const orders = [["mtime", "最近收藏"], ["view", "最多播放"], ["pubtime", "最近投稿"]] as const;
type Order = (typeof orders)[number][0];
type Page<T> = { items: T[]; hasMore: boolean };

export function createFavoritesSession(revision: number) {
  const read = <T>(query: object) => host.call<T>("vod.query", { ...query, roleRevision: revision });
  const folders = createNumberedList<Folder>((folder) => folder.id);
  const folder = signal<Folder | null>(null);
  const directory = () => !folder();
  const input = signal("");
  const keyword = signal("");
  const order = signal<Order>("mtime");
  const videos = createNumberedList<Video>((video) => video.bvid);
  const active = () => directory() ? folders : videos;
  let alive = true;
  let visible = true;
  let directoryDirty = false;

  const setVisible = (value: boolean) => {
    visible = value;
    folders.setVisible(value && directory());
    videos.setVisible(value && !directory());
  };

  const reload = () => {
    if (!alive) return;
    const selected = folder();
    const term = keyword();
    const sort = order();
    if (selected) {
      void videos.load((page) => read<Page<Video>>({ action: "folder", id: selected.id, keyword: term, order: sort, page }));
    } else {
      directoryDirty = false;
      void folders.load(async () => ({ items: await read<Folder[]>({ action: "folders" }), hasMore: false }));
    }
  };
  const submit = (value: string) => {
    input.set(value);
    keyword.set(value.trim());
    reload();
  };
  const browse = (selected: Folder | null) => {
    videos.dispose();
    folder.set(selected);
    input.set("");
    keyword.set("");
    order.set("mtime");
    setVisible(visible);
    if (selected || directoryDirty) reload();
  };
  reload();
  return {
    mode: "favorites" as const, folders: folders.items, folder, directory, input, keyword, order, browse, submit,
    reload, active, setVisible, items: videos.items,
    sort: (value: Order) => { if (value !== order()) { order.set(value); reload(); } },
    back() {
      if (keyword()) submit("");
      else if (folder()) browse(null);
      else return false;
      return true;
    },
    favoritesChanged() {
      if (!alive) return;
      // Membership changes shift offsets. Re-read page one, never append to
      // the old prefix. The directory count is refreshed when it is visible.
      directoryDirty = true;
      reload();
    },
    dispose() {
      alive = false;
      folders.dispose();
      videos.dispose();
    },
  };
}
export type FavoritesSession = ReturnType<typeof createFavoritesSession>;
