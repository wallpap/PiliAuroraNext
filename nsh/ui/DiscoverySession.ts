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

// A window keeps at most one reader per tab for the submitted keyword. Switching
// tabs never changes a reader's parameters or mixes another tab's retry cursor.
export function createDiscoverySession(checks: AuthorChecks) {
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
  const reload = (next = active()) => {
    const selected = search();
    if (next.tab !== "video") {
      if (!selected) return;
      const target = next.tab === "user" ? { kind: next.tab, ...selected.users } : { kind: next.tab };
      void next.list.load((page) => host.call("vod.query", { action: "search", keyword: selected.keyword, target, page }));
      return;
    }
    const query = selected
      ? { action: "search", keyword: selected.keyword, filters: searchParameters(selected.filters) }
      : feed() === "ranking" ? { action: "ranking", category: category() } : { action: feed() };
    void next.list.load((page) => host.call("vod.query", query.action === "ranking" ? query : { ...query, page }));
  };
  const selectTab = (id: Tab) => {
    const next = panel(id);
    if (!next.list.started()) reload(next);
    active.set(next);
  };
  const dispose = () => {
    for (const page of panels.values()) page.list.dispose();
    panels.clear();
  };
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
    reload: () => reload(),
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
