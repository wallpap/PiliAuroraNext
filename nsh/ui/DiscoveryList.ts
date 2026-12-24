import { host } from "nsh";
import { createNumberedList } from "./FilteredList";
import type { Video } from "./VideoRow";

export type DiscoveryVideo = Video & { aid?: string; authorId?: string; position?: number; checkAuthors?: number };
type Lookup = (bvid: string, roleRevision: number) => Promise<boolean>;

// Shared by discovery, related videos and dynamics. A discarded reader relinquishes its place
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
  return createNumberedList<DiscoveryVideo>((video) => video.bvid, {
    pending: (video) => video.checkAuthors !== undefined,
    resolve: async (video, current) => await checks.check(video.bvid, video.checkAuthors!, current)
      ? null : { ...video, checkAuthors: undefined },
  });
}
