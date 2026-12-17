import { computed, host, signal } from "nsh";

export type DownloadJob = { source: string; cid: string; quality: number; title: string; part: string };
type Transfer = { bytes: number; total: number };
type Row = Transfer & {
  id: string; job: DownloadJob;
  completed: boolean; running: boolean; stopping: boolean; error: string | null;
};
type Command = "startDownload" | "pauseDownload" | "removeDownload";
type Download = { id: string; title: string; part: string | null; completed: boolean };
type Index = { entries: Download[]; skipped: number; truncated: boolean };
const query = <T>(request: object) => host.call<T>("vod.query", request);
const message = (error: unknown) => error instanceof Error ? error.message : "下载操作失败";

export async function addDownload(job: DownloadJob) {
  let id: string | undefined;
  try {
    id = await query<string>({ action: "createDownload", job });
    await query({ action: "startDownload", id });
    return "已加入下载，可在下载页查看";
  } catch (error) {
    return id ? `已保存任务。${message(error)}` : message(error);
  }
}

function createManagedDownloads() {
  const rows = signal<Row[] | null>(null);
  const position = signal({ firstVisible: 0 });
  const active = signal<Row | undefined>(undefined);
  const progress = signal<Transfer | null>(null);
  const transfer = (row: Row) => row.running ? progress() ?? row : row;
  const error = signal("");
  const notice = signal("");
  const pending = signal("");
  const refreshing = signal(false);
  const busy = () => refreshing() || !!pending();
  let visible = false;
  let dirty = true;
  let revision = 0;
  let next: ReturnType<typeof setTimeout> | undefined;
  const invalidate = () => {
    ++revision;
    clearTimeout(next);
    refreshing.set(false);
  };
  const refresh = async (running?: Row) => {
    if (!visible || pending()) return;
    invalidate();
    const request = revision;
    try {
      if (running) {
        const update = await query<Transfer | null>({ action: "downloadProgress", id: running.id });
        if (request !== revision) return;
        if (update) {
          progress.set(update);
          error.set("");
          return;
        }
      }
      // A missing worker, a mutation or a user refresh requires a new snapshot.
      dirty = true;
      refreshing.set(true);
      const result = await query<Row[]>({ action: "downloadJobs" });
      if (request !== revision) return;
      dirty = false;
      progress.set(null);
      active.set(result.find((row) => row.running));
      rows.set(result);
      error.set("");
    } catch (failure) {
      if (request === revision) error.set(message(failure));
    } finally {
      if (request === revision) {
        refreshing.set(false);
        const current = active();
        if (current && !dirty) next = setTimeout(() => void refresh(current), 1000);
      }
    }
  };
  const command = async (action: Command, id: string) => {
    if (!visible || busy()) return;
    invalidate();
    const request = revision;
    dirty = true;
    pending.set(id);
    notice.set("");
    try {
      await query({ action, id });
    } catch (failure) {
      if (request === revision) notice.set(message(failure));
    } finally {
      if (request === revision) {
        pending.set("");
        void refresh();
      }
    }
  };
  const setVisible = (value: boolean) => {
    if (visible === value) return;
    visible = value;
    if (!visible) {
      // A command already submitted still owns its receipt while covered.
      if (!pending()) invalidate();
    } else if (dirty || active()) {
      void refresh(dirty ? undefined : active());
    }
  };
  return {
    rows, position, items: () => rows() ?? [], active, transfer, error, notice, busy,
    command, refresh, setVisible, dispose() { visible = false; invalidate(); },
  };
}

function createLegacyDownloads() {
  const index = signal<Index | null>(null);
  const filter = signal("");
  const position = signal({ firstVisible: 0 });
  const busy = signal(false);
  const error = signal("");
  let alive = true;
  const items = computed(() => {
    const entries = index()?.entries ?? [];
    const term = filter().trim().toLowerCase();
    return term ? entries.filter((row) => `${row.title} ${row.part ?? ""}`.toLowerCase().includes(term)) : entries;
  });
  const search = (value: string) => {
    if (filter() === value) return;
    filter.set(value);
    position.set({ firstVisible: 0 });
  };
  const load = async (pick = false) => {
    if (!alive || busy() || (!pick && index())) return;
    busy.set(true);
    error.set("");
    try {
      let result = pick
        ? await host.call<Index | null>("legacy.downloads", undefined, { timeout: 0 })
        : await query<Index | null>({ action: "offlineIndex" });
      if (alive && !pick && !result) result = await host.call<Index | null>("legacy.restore");
      if (!alive || !result) return;
      index.set(result);
      position.set({ firstVisible: 0 });
    } catch (failure) {
      if (alive) error.set(failure instanceof Error ? failure.message : "无法读取下载目录");
    } finally {
      if (alive) busy.set(false);
    }
  };
  return { index, filter, position, items, search, busy, error, load, dispose() { alive = false; } };
}

export function createDownloadSession() {
  const legacy = signal(false);
  const managed = createManagedDownloads();
  const directory = createLegacyDownloads();
  return {
    mode: "downloads" as const, legacy, managed, directory,
    async restore(address: string) {
      if (address.startsWith("offline:nsh-")) return;
      legacy.set(true);
      await directory.load();
      if (directory.error()) throw new Error(directory.error());
    },
    dispose() { managed.dispose(); directory.dispose(); },
  };
}

export type DownloadSession = ReturnType<typeof createDownloadSession>;
