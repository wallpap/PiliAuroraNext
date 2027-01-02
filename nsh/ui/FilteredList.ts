import { effect, platform, signal, untracked } from "nsh";

// Resume only after Vod has reconciled the account revisions. Readers may
// outlive a mounted list, including one with no visible cells to wake it.
const active = signal(true);
const suspended = new Set<() => void>();
const backfillBatch = 5;
export const maxEmptyPages = backfillBatch * 2;
export const paginationActive = () => active();
export function setPaginationActive(value: boolean) {
  active.set(value);
  if (value) for (const resume of suspended) resume();
}

type Verification<Item> = {
  pending: (item: Item) => boolean;
  resolve: (item: Item, current: () => boolean) => Promise<Item | null>;
};

// A query owns its position even while the native cells are unmounted. Bind
// once per mount. A late viewability event belongs to the old query only.
type Position = { firstVisible: number };
export function listViewport(list: {
  position: () => Position;
  items: () => readonly unknown[];
  prefetch?: () => void;
}, columns?: () => number, prefetchRows = 1) {
  const position = list.position();
  const lastVisible = signal(-1);
  // Cells may be laid out before their cursor (or an author check) commits.
  // Re-evaluate the same visible tail when the reader is ready, including a
  // short first page and a list uncovered by returning from a detail.
  const prefetch = list.prefetch;
  if (prefetch) effect(() => {
    const last = lastVisible();
    if (last < 0 || position !== list.position() || !paginationActive()) return;
    const remaining = list.items().length - last - 1;
    const ahead = position.firstVisible ? prefetchRows * (columns?.() ?? 1) : 0;
    if (remaining <= ahead) prefetch();
  });
  return {
    scrollbar: platform.os !== "android",
    initialScrollIndex: Math.min(position.firstVisible, Math.max(0, list.items().length - 1)),
    onViewableItemsChange({ viewableItems }: { viewableItems: readonly { index: number }[] }) {
      if (position !== list.position()) return;
      let first = Infinity;
      let last = -1;
      for (const { index } of viewableItems) {
        first = Math.min(first, index);
        last = Math.max(last, index);
      }
      if (viewableItems.length) position.firstVisible = first;
      lastVisible.set(last);
    },
  };
}

// Publish ordinary items immediately. Pending items are placeholders until verified.
// Commit the cursor only when every verification on its page has settled successfully.
export function createFilteredList<Item, Cursor, Page extends { items: Item[] }>(options: {
  first: Cursor;
  next: (page: Page, cursor: Cursor, accepted: number) => Cursor | null;
  key: (item: Item) => string;
  verify?: Verification<Item>;
}) {
  type Reader = (cursor: Cursor) => Promise<Page>;
  const items = signal<Item[]>([]);
  const retained = signal<Item[] | null>(null);
  const displayed = () => retained() ?? items();
  const loading = signal(false);
  const more = signal(false);
  const error = signal("");
  const position = signal<Position>({ firstVisible: 0 });
  let generation = 0;
  let reader: Reader | undefined;
  let cursor = options.first;
  const visited = new Set<Cursor>();
  const committedKeys = new Set<string>();
  let committed: Item[] = [];
  const visible = signal(true);
  let playbackRead: number | undefined;
  let inFlight: Promise<void> | undefined;
  let pending: (() => void) | undefined;
  const { key, verify } = options;

  const resume = () => {
    suspended.delete(resume);
    const wake = pending;
    pending = undefined;
    wake?.();
  };

  const readPage = async (replace?: Reader, refresh = false) => {
    if (replace) {
      // Only an explicit refresh of the same reader can keep its last page on
      // screen. It must never seed the new cursor, keys or author checks.
      retained.set(refresh && displayed().length ? displayed() : null);
      ++generation;
      resume();
      cursor = options.first;
      visited.clear();
      committedKeys.clear();
      committed = [];
      reader = replace;
      items.set([]);
      more.set(false);
      if (generation > 1 && !refresh) position.set({ firstVisible: 0 });
    } else if (loading() || (!more() && !error())) return;
    if (!reader) return;
    const owner = generation;
    const current = () => generation === owner;
    loading.set(true);
    error.set("");
    try {
      // Keep provisional keys local. A failed verification must allow the
      // same items on retry, without re-indexing all previous pages.
      const seen = new Set<string>();
      for (let attempt = 0; current(); ++attempt) {
        // Allow a second batch for a filtered feed. A player waiting for the
        // next track gets one batch. Keep the cursor for an explicit retry
        // if the source keeps producing duplicates with fresh cursors.
        if (attempt === backfillBatch && playbackRead !== owner) {
          await new Promise<void>((resolve) => {
            const timeout = setTimeout(resume, 250);
            pending = () => { clearTimeout(timeout); resolve(); };
          });
        }
        while (current() && playbackRead !== owner && (!visible() || !paginationActive())) {
          await new Promise<void>((wake) => {
            pending = wake;
            if (!paginationActive()) suspended.add(resume);
          });
        }
        if (!current()) return;
        if (attempt >= (playbackRead === owner ? backfillBatch : maxEmptyPages)) {
          error.set("连续多页没有新增内容，请重试");
          break;
        }
        const page = await reader(cursor);
        if (!current()) return;
        const added = page.items.filter((item) => {
          const id = key(item);
          if (committedKeys.has(id) || seen.has(id)) return false;
          seen.add(id);
          return true;
        });
        if (added.length) items.set(committed.concat(added));
        else if (items() !== committed) items.set(committed);
        if (verify) {
          const unresolved = added.filter(verify.pending);
          const worker = async () => {
            while (current() && unresolved.length) {
              const item = unresolved.shift()!;
              const resolved = await verify.resolve(item, current);
              if (!current()) return;
              const index = added.indexOf(item);
              if (resolved === null) added.splice(index, 1);
              else added[index] = resolved;
              items.set(committed.concat(added));
            }
          };
          if (unresolved.length) await Promise.all([worker(), worker()]);
          if (!current()) return;
        }
        const next = options.next(page, cursor, items().length);
        for (const item of added) committedKeys.add(key(item));
        committed = items();
        retained.set(null);
        visited.add(cursor);
        if (next === null || visited.has(next)) {
          more.set(false);
          break;
        }
        cursor = next;
        more.set(true);
        if (added.length) break;
      }
    } catch (failure) {
      if (!current()) return;
      ++generation; // Stop the sibling worker before allowing an explicit retry.
      if (verify && items() !== committed) {
        const accepted = items().slice(committed.length).filter((item) => !verify.pending(item));
        items.set([...committed, ...accepted]);
      }
      error.set(failure instanceof Error && failure.message || "读取列表失败，请重试");
      loading.set(false);
    } finally {
      if (current()) loading.set(false);
    }
  };
  const load = (replace?: Reader) => {
    if (!replace && loading()) return Promise.resolve();
    inFlight = untracked(() => readPage(replace));
    return inFlight;
  };
  // A player at a page boundary can join the covered list's current read.
  // Grant only this query one read budget without making the list visible.
  const loadForPlayback = async () => {
    const owner = generation;
    playbackRead = owner;
    resume();
    try {
      await (loading() ? inFlight : load());
    } finally {
      if (playbackRead === owner) playbackRead = undefined;
    }
  };
  return {
    items: displayed, loading, more, error, load, loadForPlayback, position,
    retaining: () => retained() !== null,
    refresh() {
      if (!reader || loading()) return;
      inFlight = untracked(() => readPage(reader, true));
    },
    prefetch() {
      if (paginationActive() && visible() && !loading() && more() && !error() && reader) void load();
    },
    setVisible(value: boolean) {
      if (value === untracked(visible)) return;
      visible.set(value);
      if (value) resume();
    },
    started: () => reader !== undefined,
    dispose: () => { ++generation; reader = undefined; resume(); },
  };
}

// itemCount, when supplied, counts eligible items across all pages. The raw
// row total can include offline or filtered items and only informs hasMore.
type NumberedPage<Item> = { items: Item[]; hasMore: boolean; itemCount?: number | null };

export function createNumberedList<Item>(key: (item: Item) => string, verify?: Verification<Item>) {
  const itemCount = signal<number | null>(null);
  const list = createFilteredList<Item, number, NumberedPage<Item>>({
    first: 1, key, verify,
    next(page, index, accepted) {
      if (index === 1 || page.itemCount != null) itemCount.set(page.itemCount ?? null);
      const total = itemCount();
      if (total !== null && accepted >= total) return null;
      return page.hasMore && index < 100 ? index + 1 : null;
    },
  });
  return { ...list, itemCount };
}

// Start a route's query only when the corresponding list first becomes visible.
// Invalidate a visited list under a detail without fetching in the background.
export function createRouteList<Item>(
  key: (item: Item) => string,
  read: (page: number) => Promise<NumberedPage<Item>>,
) {
  const list = createNumberedList(key);
  let alive = true;
  const reload = () => { if (alive && list.started()) void list.load(read); };
  list.setVisible(false);
  return {
    list, reload,
    setVisible(visible: boolean) {
      if (!alive) return;
      list.setVisible(visible);
      if (visible && !list.started()) void list.load(read);
    },
    dispose() { alive = false; list.dispose(); },
  };
}
