import { signal } from "nsh";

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
  return {
    initialScrollIndex: Math.min(position.firstVisible, Math.max(0, list.items().length - 1)),
    onViewableItemsChange({ viewableItems }: { viewableItems: readonly { index: number }[] }) {
      if (position !== list.position() || !viewableItems.length) return;
      let first = Infinity;
      let last = -1;
      for (const { index } of viewableItems) {
        first = Math.min(first, index);
        last = Math.max(last, index);
      }
      const advancing = first > position.firstVisible;
      position.firstVisible = first;
      // A short page or a restored list is not a request for another page.
      const remaining = list.items().length - last - 1;
      if (advancing && remaining <= prefetchRows * (columns?.() ?? 1)) list.prefetch?.();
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
  let canPrefetch = false;
  let visible = true;
  let playbackRead: number | undefined;
  let inFlight: Promise<void> | undefined;
  let pending: (() => void) | undefined;
  const { key, verify } = options;

  const resume = () => {
    const wake = pending;
    pending = undefined;
    wake?.();
  };

  const readPage = async (replace?: Reader) => {
    if (replace) {
      ++generation;
      resume();
      cursor = options.first;
      visited.clear();
      committedKeys.clear();
      committed = [];
      reader = replace;
      items.set([]);
      more.set(false);
      if (generation > 1) position.set({ firstVisible: 0 });
    } else if (loading() || (!more() && !error())) return;
    if (!reader) return;
    canPrefetch = false;
    const owner = generation;
    const current = () => generation === owner;
    loading.set(true);
    error.set("");
    try {
      // Keep provisional keys local. A failed verification must allow the
      // same items on retry, without re-indexing all previous pages.
      const seen = new Set<string>();
      for (let attempt = 0; attempt < 5; ++attempt) {
        // Allow an in-flight page to finish, but defer the next host call
        // while a detail route covers the list. Keep the same read budget.
        while (!visible && playbackRead !== owner && current()) {
          await new Promise<void>((wake) => { pending = wake; });
        }
        if (!current()) return;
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
        visited.add(cursor);
        if (next === null || visited.has(next)) {
          more.set(false);
          break;
        }
        cursor = next;
        more.set(true);
        if (added.length) {
          canPrefetch = true;
          break;
        }
      }
    } catch (failure) {
      if (!current()) return;
      ++generation; // Stop the sibling worker before allowing an explicit retry.
      if (verify && items() !== committed) {
        const accepted = items().slice(committed.length).filter((item) => !verify.pending(item));
        items.set([...committed, ...accepted]);
      }
      error.set(failure instanceof Error ? failure.message : "读取列表失败，请重试");
      loading.set(false);
    } finally {
      if (current()) loading.set(false);
    }
  };
  const load = (replace?: Reader) => {
    if (!replace && loading()) return Promise.resolve();
    inFlight = readPage(replace);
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
    items, loading, more, error, load, loadForPlayback, position,
    // Errors and five pages without growth require an explicit user action.
    prefetch: () => { if (visible && canPrefetch) void load(); },
    setVisible(value: boolean) {
      visible = value;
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
