import { host, signal } from "nsh";
import { createDiscoveryList, type AuthorChecks } from "./DiscoveryList";
import { createNumberedList } from "./FilteredList";
import { defaults, searchParameters, userDefaults, type UserFilters, type VideoFilters } from "./SearchFilters";

export const feeds = [
  { id: "recommendations", label: "推荐" },
  { id: "popular", label: "热门" },
  { id: "ranking", label: "排行榜" },
] as const;
export const tabs = [
  { id: "video", label: "视频" },
  { id: "user", label: "用户" },
  { id: "bangumi", label: "番剧" },
  { id: "cinema", label: "影视" },
  { id: "live", label: "直播间" },
] as const;
type Feed = (typeof feeds)[number]["id"];
type Tab = (typeof tabs)[number]["id"];
type Search = { keyword: string; filters: VideoFilters; users: UserFilters };
export type SearchEntry = { id: string; title: string; cover: string | null } & (
  | { kind: "user"; fans: number | null; videos: number | null; signature: string }
  | { kind: "season"; label: string; areas: string; progress: string }
  | { kind: "live"; author: string; area: string }
);
const createCategoryList = () => createNumberedList<SearchEntry>((item) => item.id);
type Panel =
  | { tab: "video"; list: ReturnType<typeof createDiscoveryList> }
  | { tab: Exclude<Tab, "video">; list: ReturnType<typeof createCategoryList> };

type Read = <T>(query: Record<string, unknown>) => Promise<T>;

// A window keeps at most one reader per tab for the submitted keyword. Switching
// tabs never changes a reader's parameters or mixes another tab's retry cursor.
export function createDiscoverySession(checks: AuthorChecks, read: Read = (query) => host.call("vod.query", query)) {
  const input = signal("");
  const feed = signal<Feed>("recommendations");
  const category = signal(0);
  const search = signal<Search | null>(null);
  const editing = signal(false);
  const panels = new Map<Tab, Panel>();
  const panel = (tab: Tab): Panel => {
    const cached = panels.get(tab);
    if (cached) return cached;
    const next: Panel = tab === "video" ? { tab, list: createDiscoveryList(checks) }
      : { tab, list: createCategoryList() };
    panels.set(tab, next);
    return next;
  };
  const active = signal(panel("video"));
  const tab = () => active().tab;
  const current = () => active().list;
  // Both hosts run three queries concurrently. Do not occupy all three with
  // rapid tab changes, or keep paging empty results in a hidden tab. Each
  // list is serial, so it can have at most one page waiting for admission.
  let running = 0;
  const waiting = new Map<Panel, () => void>();
  const wake = (owner: Panel) => {
    const resume = waiting.get(owner);
    waiting.delete(owner);
    resume?.();
  };
  const request = async <T>(owner: Panel, query: Record<string, unknown>) => {
    while (panels.get(owner.tab) === owner) {
      if (running < 2 && owner === active()) {
        ++running;
        try { return await read<T>(query); }
        finally { --running; wake(active()); }
      }
      await new Promise<void>((resolve) => waiting.set(owner, resolve));
    }
    // The list has already revoked this reader's delivery rights.
    throw new Error("查询已更新");
  };
  const start = (next: Panel) => {
    const selected = search();
    if (next.tab !== "video") {
      if (!selected) return;
      const target = next.tab === "user" ? { kind: next.tab, ...selected.users } : { kind: next.tab };
      void next.list.load((page) => request(next, { action: "search", keyword: selected.keyword, target, page }));
      return;
    }
    const query = selected
      ? { action: "search", keyword: selected.keyword, filters: searchParameters(selected.filters) }
      : feed() === "ranking" ? { action: "ranking", category: category() } : { action: feed() };
    void next.list.load((page) => request(next, query.action === "ranking" ? query : { ...query, page }));
  };
  const selectTab = (id: Tab) => {
    const next = panel(id);
    active.set(next);
    if (next.list.started()) wake(next);
    else start(next);
  };
  const discard = (page: Panel) => {
    panels.delete(page.tab);
    page.list.dispose();
    wake(page);
  };
  const reload = () => { discard(active()); selectTab(tab()); };
  const dispose = () => { for (const page of panels.values()) discard(page); };
  // A new expression, account or blacklist invalidates even the hidden tabs.
  const refresh = (id = tab()) => { dispose(); selectTab(id); };
  const submit = (keyword: string, filters = defaults, id = tab()) => {
    search.set({ keyword, filters, users: userDefaults });
    editing.set(false);
    refresh(id);
  };
  const apply = (patch: Pick<Search, "filters"> | Pick<Search, "users">) => {
    const selected = search();
    if (!selected || !editing()) return;
    search.set({ ...selected, ...patch });
    editing.set(false);
    reload();
  };
  const selectFeed = (next: Feed) => {
    feed.set(next);
    input.set("");
    search.set(null);
    refresh("video");
  };
  return {
    input, feed, category, search, editing, tab, selectTab, apply, submit, refresh, selectFeed, dispose,
    searchCreator: (keyword: string, mid: string) => {
      input.set(keyword);
      submit(keyword, { ...defaults, creatorUid: mid }, "video");
    },
    selectCategory: (id: number) => { category.set(id); reload(); },
    reload,
    loadMore: () => void current().load(),
    started: () => current().started(),
    loading: () => current().loading(),
    error: () => current().error(),
    more: () => current().more(),
    empty: () => current().items().length === 0,
    items: () => { const p = active(); return p.tab === "video" ? p.list.items() : []; },
    entries: () => { const p = active(); return p.tab === "video" ? [] : p.list.items(); },
  };
}
