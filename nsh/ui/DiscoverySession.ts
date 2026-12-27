import { host, signal } from "nsh";
import { createDiscoveryList, type AuthorChecks, type DiscoveryVideo } from "./DiscoveryList";
import { createNumberedList } from "./FilteredList";
import { createSearchAssist } from "./SearchAssist";
import { createSearchBoards, type SearchBoards } from "./SearchBoards";
import type { AccountStatus } from "./Profile";
import { defaults, searchParameters, userDefaults, type UserFilters, type VideoFilters } from "./SearchFilters";

export const feeds = [
  { id: "recommendations", label: "推荐" },
  { id: "popular", label: "热门" },
  { id: "ranking", label: "分区" },
  { id: "weekly", label: "每周必看" },
  { id: "precious", label: "入站必刷" },
] as const;
export const tabs = [
  { id: "video", label: "视频" },
  { id: "user", label: "用户" },
  { id: "bangumi", label: "番剧" },
  { id: "cinema", label: "影视" },
  { id: "live", label: "直播间" },
  { id: "article", label: "专栏" },
] as const;
type Feed = (typeof feeds)[number]["id"];
type Tab = (typeof tabs)[number]["id"];
const isCategory = (key: Tab | Feed): key is Exclude<Tab, "video"> =>
  key !== "video" && tabs.some((tab) => tab.id === key);
type Search = { keyword: string; filters: VideoFilters; users: UserFilters };
export type SearchEntry = { id: string; title: string; cover: string | null } & (
  | { kind: "user"; fans: number | null; videos: number | null; signature: string }
  | { kind: "season"; label: string; areas: string; progress: string }
  | { kind: "live"; author: string; area: string }
  | { kind: "article"; category: string; description: string; views: number | null }
);
const createCategoryList = () => createNumberedList<SearchEntry>((item) => item.id);
type Issue = { number: number; name: string };
type WeeklyInfo = { label?: string | null; reminder?: string | null };
type Directory = { revision: number | null; issues: Issue[] };
type Panel = { cacheKey: Tab | Feed | number } & (
  | { key: Feed | "video"; tab: "video"; list: ReturnType<typeof createDiscoveryList> }
  | { key: Exclude<Tab, "video">; tab: Exclude<Tab, "video">; list: ReturnType<typeof createCategoryList> });

type Read = <T>(query: Record<string, unknown>) => Promise<T>;

// One reader per feed, ranking category and
// tab of the current search. Navigating back drops only the search readers.
export function createDiscoverySession(checks: AuthorChecks, read: Read = (query) => host.call("vod.query", query)) {
  const input = signal("");
  const feed = signal<Feed>("recommendations");
  const category = signal(0);
  const search = signal<Search | null>(null);
  let privateRevision: number | undefined;
  const editing = signal(false);
  const searchHelp = signal(false);
  const directory = signal<Directory | null>(null);
  const issue = signal<number | null>(null);
  const weeklyInfo = signal<WeeklyInfo>({});
  const panels = new Map<Panel["cacheKey"], Panel>();
  const panel = (key: Tab | Feed): Panel => {
    const cacheKey = key === "ranking" ? category() : key;
    const cached = panels.get(cacheKey);
    if (cached) return cached;
    const next: Panel = isCategory(key)
      ? { cacheKey, key, tab: key, list: createCategoryList() }
      : { cacheKey, key, tab: "video", list: createDiscoveryList(checks) };
    panels.set(cacheKey, next);
    return next;
  };
  const active = signal(panel(feed()));
  const tab = () => active().tab;
  const current = () => active().list;
  // Both hosts run three queries concurrently. Do not occupy all three with
  // rapid tab changes, or keep paging empty results in a hidden tab. Each
  // list is serial, so it can have at most one page waiting for admission.
  let running = 0;
  let visible = true;
  const waiting = new Map<Panel, () => void>();
  const wake = (owner: Panel) => {
    const resume = waiting.get(owner);
    waiting.delete(owner);
    resume?.();
  };
  const run = async <T>(query: Record<string, unknown>) => {
    ++running;
    try { return await read<T>(query); }
    finally { --running; wake(active()); }
  };
  // Hints share the discovery budget, but never wait ahead of a result page.
  const assist = createSearchAssist(async (draft) =>
    running < 2 ? run<string[]>({ action: "searchSuggestions", ...draft }) : []);
  const request = async <T>(owner: Panel, query: Record<string, unknown>) => {
    while (panels.get(owner.cacheKey) === owner) {
      if (visible && running < 2 && owner === active()) return run<T>(query);
      await new Promise<void>((resolve) => waiting.set(owner, resolve));
    }
    // The list has already revoked this reader's delivery rights.
    throw new Error("查询已更新");
  };
  const readWeekly = async (owner: Panel) => {
    let catalog = directory();
    if (!catalog) {
      catalog = await request<Directory>(owner, { action: "weeklyIssues" });
      if (panels.get("weekly") !== owner) throw new Error("期数列表已更新");
      const selected = catalog.issues.find((entry) => entry.number === issue()) ?? catalog.issues[0];
      issue.set(selected?.number ?? null);
      directory.set(catalog);
    }
    if (issue() === null) return { items: [], hasMore: false };
    const page = await request<WeeklyInfo & { items: DiscoveryVideo[]; hasMore: boolean }>(owner, {
      action: "weekly", number: issue(), revision: catalog.revision,
    });
    if (panels.get("weekly") === owner) weeklyInfo.set({ label: page.label, reminder: page.reminder });
    return page;
  };
  const start = (next: Panel) => {
    const selected = search();
    const privacy = privateRevision === undefined ? {} : { privateRevision };
    if (next.tab !== "video") {
      if (!selected) return;
      const target = next.tab === "user" ? { kind: next.tab, ...selected.users } : { kind: next.tab };
      void next.list.load((page) => request(next, { action: "search", keyword: selected.keyword, target, page, ...privacy }));
      return;
    }
    if (next.key === "weekly") {
      void next.list.load(() => readWeekly(next));
      return;
    }
    const query = selected
      ? { action: "search", keyword: selected.keyword, filters: searchParameters(selected.filters), ...privacy }
      : next.key === "ranking" ? { action: "ranking", category: next.cacheKey } : { action: next.key };
    void next.list.load((page) => request(next, query.action === "ranking" ? query : { ...query, page }));
  };
  const activate = (id: Tab | Feed) => {
    assist.cancel();
    const next = panel(id);
    active().list.setVisible(false);
    active.set(next);
    next.list.setVisible(visible);
    if (next.list.started()) wake(next);
    else start(next);
  };
  const discard = (page: Panel) => {
    if (page.key === "weekly") weeklyInfo.set({});
    panels.delete(page.cacheKey);
    page.list.dispose();
    wake(page);
  };
  const reload = () => {
    const key = active().key;
    if (key === "weekly") directory.set(null);
    discard(active());
    activate(key);
  };
  let scrollToTop: (() => void) | undefined;
  const topOrRefresh = () => {
    if (current().position().firstVisible > 0 && scrollToTop) scrollToTop();
    else if (!current().loading()) reload();
  };
  const resetSearch = () => {
    for (const { id } of tabs) {
      const page = panels.get(id);
      if (page) discard(page);
    }
  };
  const reset = () => {
    for (const page of panels.values()) discard(page);
    directory.set(null);
    issue.set(null);
  };
  const boards = signal<SearchBoards | null>(null);
  const landing = () => search() ? null : boards();
  const hasSearchBack = () => !!search() || !!boards();
  const createBoards = (status: AccountStatus | null) => createSearchBoards(status, (query) => read(query));
  const configure = (status: AccountStatus) => {
    // A role refresh can replay the active tab. Discard private drafts and
    // submitted terms before activating a reader with a different identity.
    if (assist.incognito() !== !!status.incognito) {
      resetSearch();
      input.set("");
      search.set(null);
      editing.set(false);
      active.set(panel(feed()));
    }
    privateRevision = status.incognito ? status.roleRevisions[2] : undefined;
    assist.configure(status);
    if (boards()) {
      boards()!.dispose();
      boards.set(createBoards(status));
    }
  };
  const browse = (status: AccountStatus | null, resumeDraft = false) => {
    if (hasSearchBack() || (!resumeDraft && input().trim())) return false;
    boards.set(createBoards(status));
    return true;
  };
  const dispose = () => { boards()?.dispose(); assist.dispose(); reset(); };
  // Account and author-filter changes revoke every reader, including hidden feeds.
  const refresh = () => { reset(); activate(active().key); };
  const searchFor = (keyword: string, filters: VideoFilters, id: Tab) => {
    input.set(keyword);
    search.set({ keyword, filters, users: userDefaults });
    editing.set(false);
    resetSearch();
    activate(id);
  };
  const apply = (patch: Pick<Search, "filters"> | Pick<Search, "users">) => {
    const selected = search();
    if (!selected || !editing()) return;
    search.set({ ...selected, ...patch });
    editing.set(false);
    reload();
  };
  const selectFeed = (next: Feed) => {
    if (search()) {
      resetSearch();
      input.set("");
      search.set(null);
    }
    feed.set(next);
    activate(next);
  };
  return {
    input, assist, feed, category, search, editing, tab, apply, refresh, selectFeed, dispose,
    browse, configure, hasSearchBack, landing, topOrRefresh, searchHelp,
    bindScroll(handler?: () => void) { scrollToTop = handler; },
    back() {
      const owner = boards();
      if (searchHelp()) searchHelp.set(false);
      else if (editing()) editing.set(false);
      else if (search()) selectFeed(feed());
      else if (owner?.full()) owner.full.set(false);
      else if (owner) {
        assist.cancel();
        input.set("");
        owner.dispose();
        boards.set(null);
      }
    },
    active, issue, weeklyInfo, issues: () => directory()?.issues ?? [],
    setVisible(value: boolean) {
      visible = value;
      active().list.setVisible(visible);
      if (visible) wake(active());
    },
    selectTab: (id: Tab) => { if (search()) activate(id); },
    selectIssue: (number: number) => {
      if (active().key !== "weekly" || number === issue() ||
          !directory()?.issues.some((entry) => entry.number === number)) return;
      issue.set(number);
      discard(active());
      activate("weekly");
    },
    submit: (keyword: string) => {
      searchFor(keyword, defaults, tab());
      assist.remember(keyword);
    },
    // A creator fallback may be an automatically supplied nickname, not user input.
    searchCreator: (keyword: string, mid: string) => searchFor(keyword, { ...defaults, creatorUid: mid }, "video"),
    selectCategory: (id: number) => {
      if (active().key !== "ranking") return;
      if (category() === id) return scrollToTop?.();
      category.set(id);
      activate("ranking");
    },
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
