import { signal } from "nsh";

type Verification<Item> = {
  pending: (item: Item) => boolean;
  resolve: (item: Item, current: () => boolean) => Promise<Item | null>;
};

// Publish ordinary items immediately. Pending items are placeholders until verified.
// Commit the cursor only when every verification on its page has settled successfully.
export function createFilteredList<Item, Cursor, Page extends { items: Item[] }>(options: {
  first: Cursor;
  next: (page: Page, cursor: Cursor) => Cursor | null;
  key: (item: Item) => string;
  verify?: Verification<Item>;
}) {
  type Reader = (cursor: Cursor) => Promise<Page>;
  const items = signal<Item[]>([]);
  const loading = signal(false);
  const more = signal(false);
  const error = signal("");
  let generation = 0;
  let reader: Reader | undefined;
  let cursor = options.first;
  const visited = new Set<Cursor>();
  let committed: Item[] = [];
  let canPrefetch = false;
  const { key, verify } = options;

  const load = async (replace?: Reader) => {
    if (replace) {
      ++generation;
      cursor = options.first;
      visited.clear();
      committed = [];
      reader = replace;
      items.set([]);
      more.set(false);
    } else if (loading() || (!more() && !error())) return;
    if (!reader) return;
    canPrefetch = false;
    const owner = generation;
    const current = () => generation === owner;
    loading.set(true);
    error.set("");
    try {
      // Retry from the last committed prefix, even if a failed page showed some items.
      const seen = new Set(committed.map(key));
      for (let attempt = 0; attempt < 5; ++attempt) {
        const page = await reader(cursor);
        if (!current()) return;
        const added = page.items.filter((item) => {
          const id = key(item);
          if (seen.has(id)) return false;
          seen.add(id);
          return true;
        });
        items.set([...committed, ...added]);
        if (verify) {
          const unresolved = added.filter(verify.pending);
          const worker = async () => {
            while (current() && unresolved.length) {
              const item = unresolved.shift()!;
              const resolved = await verify.resolve(item, current);
              if (!current()) return;
              items.set(resolved === null ? items().filter((v) => v !== item)
                : items().map((v) => v === item ? resolved : v));
            }
          };
          if (unresolved.length) await Promise.all([worker(), worker()]);
          if (!current()) return;
        }
        const grew = items().length > committed.length;
        committed = items();
        visited.add(cursor);
        const next = options.next(page, cursor);
        if (next === null || visited.has(next)) {
          more.set(false);
          break;
        }
        cursor = next;
        more.set(true);
        if (grew) {
          canPrefetch = true;
          break;
        }
      }
    } catch (failure) {
      if (!current()) return;
      ++generation; // Stop the sibling worker before allowing an explicit retry.
      if (verify) items.set(items().filter((item) => !verify.pending(item)));
      error.set(failure instanceof Error ? failure.message : "读取列表失败，请重试");
      loading.set(false);
    } finally {
      if (current()) loading.set(false);
    }
  };
  return {
    items, loading, more, error, load,
    // Errors and five pages without growth require an explicit user action.
    prefetch: () => { if (canPrefetch) void load(); },
    started: () => reader !== undefined,
    dispose: () => { ++generation; reader = undefined; },
  };
}

export function createNumberedList<Item>(key: (item: Item) => string, verify?: Verification<Item>) {
  return createFilteredList<Item, number, { items: Item[]; hasMore: boolean }>({
    first: 1, next: (page, index) => page.hasMore && index < 100 ? index + 1 : null, key, verify,
  });
}
