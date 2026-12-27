import { host, signal } from "nsh";
import { createNumberedList } from "./FilteredList";
import { createLibraryWrite, type Receipt } from "./LibraryWrite";
import { createSubscriptionCleanup, type SubscriptionQuery } from "./SubscriptionCleanup";
import type { Video } from "./VideoRow";

export type Folder = { id: string; title: string; count: number; cover?: string | null; selected: boolean;
  kind?: "folder" | "season"; invalid?: boolean; author?: string; authorId?: string | null;
  public?: boolean; views?: number | null };
export const folderKey = (folder: Folder) => `${folder.kind ?? "folder"}:${folder.id}`;
export const orders = [["mtime", "最近收藏"], ["view", "最多播放"], ["pubtime", "最近投稿"]] as const;
type Order = (typeof orders)[number][0];
type Page<T> = { items: T[]; hasMore: boolean };
type FolderVideo = Video & { published?: number };
type SeasonPage = Page<FolderVideo> & { metadata?: Partial<Pick<Folder, "title" | "cover" | "count" | "author" | "authorId" | "views">> };
type Draft = { title: string; intro: string; public: boolean };
type Info = Draft & { id: string; defaultFolder: boolean; count: number };
type Change =
  | { kind: "create"; draft: Draft }
  | { kind: "edit"; original: Info; draft: Draft }
  | { kind: "delete"; original: Info };
type Query = SubscriptionQuery
  | { action: "folderDirectory"; page: number; collected?: boolean }
  | { action: "subscriptionSeason"; id: string; page: number }
  | { action: "folder"; collected?: boolean; id: string; keyword: string; order: Order; page: number }
  | { action: "folderInfo"; id: string }
  | { action: "manageFolder"; change: Change };
type Request = <T>(query: Query & { roleRevision: number }) => Promise<T>;

function createFolderEditor(read: <T>(query: Query) => Promise<T>, close: (refresh: boolean) => void) {
  const target = signal<Folder | "new" | null>(null);
  const original = signal<Info | null>(null);
  const loading = signal(false);
  const error = signal("");
  const deleting = signal(false);
  const title = signal("");
  const intro = signal("");
  const isPublic = signal(true);
  const notice = signal("");
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  const clearNotice = () => {
    clearTimeout(noticeTimer);
    notice.set("");
  };
  let generation = 0;
  const finish = (refresh: boolean) => {
    ++generation;
    target.set(null);
    mutation.reset();
    close(refresh);
  };
  const mutation = createLibraryWrite<Change>(
    (change) => read<Receipt>({ action: "manageFolder", change }), (change) => {
      notice.set({ create: "已创建收藏夹", edit: "已保存修改", delete: "已删除收藏夹" }[change.kind]);
      noticeTimer = setTimeout(clearNotice, 2500);
      finish(true);
    },
  );
  const open = async (folder: Folder | "new") => {
    if (mutation.saving()) return;
    clearNotice();
    const revision = ++generation;
    mutation.reset();
    deleting.set(false);
    original.set(null);
    error.set("");
    title.set("");
    intro.set("");
    isPublic.set(true);
    loading.set(folder !== "new");
    target.set(folder);
    if (folder === "new") return;
    try {
      const info = await read<Info>({ action: "folderInfo", id: folder.id });
      if (revision !== generation) return;
      original.set(info);
      title.set(info.title);
      intro.set(info.intro);
      isPublic.set(info.public);
    } catch (failure) {
      if (revision === generation) error.set(failure instanceof Error ? failure.message : "收藏夹读取失败");
    } finally {
      if (revision === generation) loading.set(false);
    }
  };
  const confirm = () => {
    const info = original();
    if (deleting()) {
      if (info && !info.defaultFolder) void mutation.submit({ kind: "delete", original: info });
      return;
    }
    const draft = { title: title().trim(), intro: intro(), public: isPublic() };
    if (!draft.title) return;
    if (info) void mutation.submit({ kind: "edit", original: info, draft });
    else if (target() === "new") void mutation.submit({ kind: "create", draft });
  };
  const cancel = () => {
    if (mutation.saving()) return;
    if (mutation.review()) finish(true);
    else if (deleting()) {
      deleting.set(false);
      mutation.reset();
    } else finish(false);
  };
  return {
    target, original, loading, error, title, intro, isPublic, deleting, mutation, open, confirm, cancel, notice,
    remove() { mutation.reset(); deleting.set(true); },
    dispose() { ++generation; clearTimeout(noticeTimer); mutation.dispose(); },
  };
}
export type FolderEditor = ReturnType<typeof createFolderEditor>;

export function createFavoritesSession(revision: number, request: Request = (query) => host.call("vod.query", query),
  mode: "favorites" | "subscriptions" = "favorites", hideInvalid = false) {
  const read = <T>(query: Query) => request<T>({ ...query, roleRevision: revision });
  const folders = createNumberedList<Folder>(folderKey);
  const folder = signal<Folder | null>(null);
  const directory = () => !folder();
  const input = signal("");
  const keyword = signal("");
  const order = signal<Order>("mtime");
  const videos = createNumberedList<FolderVideo>((video) => video.bvid);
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
    if (selected?.kind === "season") {
      void videos.load(async (page) => {
        const position = videos.position();
        const result = await read<SeasonPage>({ action: "subscriptionSeason", id: selected.id, page });
        if (page === 1 && result.metadata && alive && folder() === selected && videos.position() === position) {
          folder.set({ ...selected, ...result.metadata });
        }
        return result;
      });
    } else if (selected) {
      void videos.load((page) => read<Page<FolderVideo>>({
        action: "folder", ...(selected.kind === "folder" ? { collected: true } : {}), id: selected.id, keyword: term, order: sort, page,
      }));
    } else {
      directoryDirty = false;
      void folders.load((page) => read<Page<Folder>>({ action: "folderDirectory", page, collected: mode === "subscriptions" }));
    }
  };
  const cleanup = createSubscriptionCleanup(read, hideInvalid, reload);
  const removing = signal<Folder | null>(null);
  const closeRemoval = (refresh: boolean) => {
    if (removal.saving()) return;
    removing.set(null);
    removal.reset();
    if (refresh) reload();
  };
  const removal = createLibraryWrite<Extract<Query, { action: "unsubscribe" }>>(
    (change) => read<Receipt>(change), () => closeRemoval(true),
  );
  const cancelRemoval = () => closeRemoval(removal.review());
  const prepareRemoval = (row: Folder) => {
    if (alive && mode === "subscriptions" && cleanup.phase() === "closed" && directory() && row.kind && !removing()) removing.set(row);
  };
  const confirmRemoval = () => {
    const row = removing();
    if (row?.kind) return removal.submit({ action: "unsubscribe", kind: row.kind, id: row.id });
  };
  const submit = (value: string) => {
    input.set(value);
    keyword.set(value.trim());
    reload();
  };
  const browse = (selected: Folder | null) => {
    if (!alive || selected?.invalid || editor.target()) return;
    videos.dispose();
    folder.set(selected);
    input.set("");
    keyword.set("");
    order.set("mtime");
    setVisible(visible);
    if (selected || directoryDirty) reload();
  };
  const editor = createFolderEditor(read, (refresh) => {
    if (refresh) reload();
  });
  reload();
  return {
    mode, folders: folders.items, folder, directory, input, keyword, order, browse, submit,
    reload, active, setVisible, editor, items: videos.items,
    cleanup, removing, removal, prepareRemoval, cancelRemoval, confirmRemoval,
    sort: (value: Order) => { if (value !== order()) { order.set(value); reload(); } },
    back() {
      if (cleanup.phase() !== "closed") cleanup.close();
      else if (removing()) cancelRemoval();
      else if (editor.target()) editor.cancel();
      else if (keyword()) submit("");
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
    subscriptionsChanged() {
      if (!alive || mode !== "subscriptions") return;
      if (directory()) reload();
      else directoryDirty = true;
    },
    dispose() {
      alive = false;
      cleanup.dispose();
      removal.dispose();
      editor.dispose();
      folders.dispose();
      videos.dispose();
    },
  };
}
export type FavoritesSession = ReturnType<typeof createFavoritesSession>;
