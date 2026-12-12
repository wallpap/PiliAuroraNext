import { host, signal } from "nsh";
import type { Video } from "./VideoRow";

export type DiscoveryVideo = Video & { position?: number; checkAuthors?: number };
type Page = { items: DiscoveryVideo[]; hasMore: boolean };
type Lookup = (bvid: string, roleRevision: number) => Promise<boolean>;
type Reader = (page: number) => Promise<Page>;

// Shared by the feed and related videos. A discarded reader relinquishes its place
// in the queue, but does not release a running request's slot before it settles.
export function createAuthorChecks(lookup: Lookup = (bvid, roleRevision) =>
  host.call<boolean>("vod.query", { action: "checkAuthors", bvid, roleRevision })) {
  let active = 0;
  const queue: Array<() => void> = [];
  const pending = new Map<string, { task: Promise<boolean>; owners: Set<() => boolean> }>();
  const run = async (bvid: string, revision: number, current: () => boolean) => {
    if (active === 2) await new Promise<void>((resolve) => queue.push(resolve));
    else ++active;
    try {
      if (!current()) return true;
      return await lookup(bvid, revision);
    } finally {
      const next = queue.shift();
      if (next) next();
      else --active;
    }
  };
  const check = (bvid: string, revision: number, current: () => boolean) => {
    const key = `${revision}:${bvid}`;
    const existing = pending.get(key);
    if (existing) {
      existing.owners.add(current);
      return existing.task;
    }
    const owners = new Set([current]);
    const task = run(bvid, revision, () => [...owners].some((owner) => owner())).finally(() => {
      if (pending.get(key)?.task === task) pending.delete(key);
    });
    pending.set(key, { task, owners });
    return task;
  };
  return { check, invalidate: () => pending.clear() };
}
export type AuthorChecks = ReturnType<typeof createAuthorChecks>;

export function createDiscoveryList(checks: AuthorChecks) {
  const items = signal<DiscoveryVideo[]>([]);
  const loading = signal(false);
  const more = signal(false);
  const error = signal("");
  let generation = 0;
  let nextPage = 1;
  let committed = 0;
  let reader: Reader | undefined;

  const load = async (replace?: Reader) => {
    if (replace) {
      ++generation;
      nextPage = 1;
      committed = 0;
      reader = replace;
      items.set([]);
      more.set(false);
    } else if (loading() || (!more() && !error())) return;
    if (!reader) return;
    const owner = generation;
    const current = () => generation === owner;
    loading.set(true);
    error.set("");
    try {
      // A failed verification can leave ordinary cards from an uncommitted
      // page visible. Rebuild only that suffix on retry to preserve server order.
      const seen = new Set(items().slice(0, committed).map((video) => video.bvid));
      // Count raw pages, not retained cards. Leave an explicit continuation after
      // five pages with no new items so an exhausted filter cannot loop forever.
      for (let attempt = 0; attempt < 5; ++attempt) {
        const page = await reader(nextPage);
        if (!current()) return;
        const before = committed;
        const added = page.items.filter((item) => {
          if (seen.has(item.bvid)) return false;
          seen.add(item.bvid);
          return true;
        });
        items.set([...items().slice(0, committed), ...added]);
        const unresolved = added.filter((item) => item.checkAuthors !== undefined);
        const worker = async () => {
          while (current()) {
            const video = unresolved.shift();
            if (!video) return;
            const blocked = await checks.check(video.bvid, video.checkAuthors!, current);
            if (!current()) return;
            items.set(blocked ? items().filter((v) => v !== video)
              : items().map((v) => v === video ? { ...video, checkAuthors: undefined } : v));
          }
        };
        if (unresolved.length) await Promise.all([worker(), worker()]);
        if (!current()) return;
        more.set(page.hasMore && nextPage < 100);
        ++nextPage;
        committed = items().length;
        if (!more() || committed > before) break;
      }
    } catch (failure) {
      if (!current()) return;
      // Invalidate the sibling worker, and retry the same page rather than
      // revealing an unverified card on transport or identity errors.
      ++generation;
      items.set(items().filter((item) => item.checkAuthors === undefined));
      error.set(failure instanceof Error ? failure.message : "读取视频失败，请重试");
      loading.set(false);
    } finally {
      if (current()) loading.set(false);
    }
  };
  return {
    items, loading, more, error, load,
    started: () => reader !== undefined,
    dispose: () => { ++generation; reader = undefined; },
  };
}
