import { host, signal } from "nsh";
import { createDiscoveryList, type AuthorChecks, type DiscoveryVideo } from "./DiscoveryList";
import { createNumberedList } from "./FilteredList";
import { createSearchAssist, hasTitleRules } from "./SearchAssist";
import { createSearchBoards, type SearchBoards } from "./SearchBoards";
import { hasHighlights, type SearchHighlights } from "./SearchHighlights";
import type { AccountStatus } from "./Profile";
import { articleDefaults, defaults, searchParameters, userDefaults, videoFiltered,
  type ArticleFilters, type UserFilters, type VideoFilters } from "./SearchFilters";

export const feeds = [
  { id: "recommendations", label: "推荐" },
  { id: "popular", label: "热门" },
  { id: "ranking", label: "分区" },
  { id: "weekly", label: "每周必看" },
  { id: "precious", label: "入站必刷" },
] as const;
export const tabs = [
  { id: "all", label: "综合" },
  { id: "video", label: "视频" },
  { id: "bangumi", label: "番剧" },
  { id: "cinema", label: "影视" },
  { id: "live", label: "直播间" },
  { id: "user", label: "用户" },
  { id: "article", label: "专栏" },
] as const;
type Feed = (typeof feeds)[number]["id"];
type Tab = (typeof tabs)[number]["id"];
type Category = Exclude<Tab, "video" | "all">;
const isCategory = (key: Tab | Feed): key is Category =>
  key !== "video" && key !== "all" && tabs.some((tab) => tab.id === key);
type Search = { keyword: string; all: VideoFilters; video: VideoFilters; users: UserFilters; articles: ArticleFilters };
type SearchPage<T> = SearchHighlights & { items: T[]; hasMore: boolean; numResults?: number };
export type SearchEntry = { id: string; title: string; cover: string | null } & (
  | { kind: "user"; fans: number | null; videos: number | null; signature: string }
  | { kind: "season"; label: string; areas: string; progress: string }
  | { kind: "live"; author: string; area: string }
  | { kind: "article"; category: string; description: string; views: number | null }
);
const createCategoryList = () => createNumberedList<SearchEntry>((item) => item.id);
type Issue = { number: number; name: string };
type WeeklyInfo = { name?: string | null; label?: string | null; reminder?: string | null };
type Directory = { revision: number | null; issues: Issue[] };
type Weekly = { directory: Directory | null; issue: number | null; info: WeeklyInfo };
const emptyWeekly: Weekly = { directory: null, issue: null, info: {} };
export type RankedSeason = {
  id: string; title: string; cover: string | null; position: number; status: string;
  views: number | null; follow: number | null;
};
export type RankCategory = number | { seasonType: number };
export const rankKey = (category: RankCategory) => typeof category === "number" ? category : `season:${category.seasonType}` as const;
const createSeasonRanking = () => createNumberedList<RankedSeason>(item => item.id);
type Panel = { cacheKey: Tab | Feed | ReturnType<typeof rankKey> } & (
  | { key: "ranking"; tab: "video"; seasonType: number; list: ReturnType<typeof createSeasonRanking> }
  | { key: Feed | "video"; tab: "video"; list: ReturnType<typeof createDiscoveryList> }
  | { key: "all"; tab: "all"; list: ReturnType<typeof createDiscoveryList> }
  | { key: Category; tab: Category; list: ReturnType<typeof createCategoryList> });

type Read = <T>(query: Record<string, unknown>) => Promise<T>;

// One reader per feed, ranking category and
// tab of the current search. Navigating back drops only the search readers.
export function createDiscoverySession(checks: AuthorChecks, read: Read = (query) => host.call("vod.query", query)) {
  const input = signal("");
  const feed = signal<Feed>("recommendations");
  const category = signal<RankCategory>(0);
  const search = signal<Search | null>(null);
  const counts = signal<Partial<Record<Tab, number>>>({});
  const highlights = signal<SearchHighlights | null>(null);
  let lastTab: Tab = "all";
  let profile: AccountStatus | null = null;
  let privateRevision: number | undefined;
  const editing = signal(false);
  const picker = signal<"begin" | "end" | "uid" | null>(null);
  const sorting = signal(false);
  const searchHelp = signal(false);
  const choosingIssue = signal(false);
  const weekly = signal(emptyWeekly);
  let previousWeekly = emptyWeekly;
  const panels = new Map<Panel["cacheKey"], Panel>();
  const panel = (key: Tab | Feed): Panel => {
    const rank = category();
    const cacheKey = key === "ranking" ? rankKey(rank) : key;
    const cached = panels.get(cacheKey);
    if (cached) return cached;
    let next: Panel;
    if (key === "ranking" && typeof rank !== "number") {
      next = { cacheKey, key, tab: "video", seasonType: rank.seasonType, list: createSeasonRanking() };
    } else if (isCategory(key)) {
      next = { cacheKey, key, tab: key, list: createCategoryList() };
    } else if (key === "all") {
      next = { cacheKey, key, tab: key, list: createDiscoveryList(checks) };
    } else {
      next = { cacheKey, key, tab: "video", list: createDiscoveryList(checks) };
    }
    panels.set(cacheKey, next);
    return next;
  };
  const active = signal(panel(feed()));
  const tab = () => active().tab;
  const videoFilters = () => tab() === "all" ? search()!.all : search()!.video;
  const current = () => active().list;
  // Keep the issue selector and title with the rows they describe, even
  // while the new issue's last cooperating author is still being checked.
  const weeklyDisplay = () => active().key === "weekly" && current().retaining() ? previousWeekly : weekly();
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
    let catalog = weekly().directory;
    if (!catalog) {
      catalog = await request<Directory>(owner, { action: "weeklyIssues" });
      if (panels.get("weekly") !== owner) throw new Error("期数列表已更新");
      const selected = catalog.issues.find((entry) => entry.number === weekly().issue) ?? catalog.issues[0];
      weekly.set({ directory: catalog, issue: selected?.number ?? null, info: {} });
    }
    const number = weekly().issue;
    if (number === null) return { items: [], hasMore: false };
    const page = await request<WeeklyInfo & { items: DiscoveryVideo[]; hasMore: boolean }>(owner, {
      action: "weekly", number, revision: catalog.revision,
    });
    if (panels.get("weekly") === owner) {
      weekly.set({ directory: catalog, issue: number, info: { name: page.name, label: page.label, reminder: page.reminder } });
    }
    return page;
  };
  const readSearch = async <T>(owner: Panel, query: Record<string, unknown>, page: number) => {
    const result = await request<SearchPage<T>>(owner, { ...query, page });
    if (page === 1 && panels.get(owner.cacheKey) === owner) {
      counts.set({ ...counts(), [owner.tab]: result.numResults });
      if (owner.key === "all") highlights.set(hasHighlights(result) ? result : null);
    }
    return result;
  };
  const start = (next: Panel) => {
    if ("seasonType" in next) {
      void next.list.load(() => request(next, { action: "seasonRanking", kind: next.seasonType }));
      return;
    }
    const selected = search();
    const privacy = privateRevision === undefined ? {} : { privateRevision };
    if (next.tab !== "video" && next.tab !== "all") {
      if (!selected) return;
      const target = next.tab === "user" ? { kind: next.tab, ...selected.users }
        : next.tab === "article" ? { kind: next.tab, ...selected.articles } : { kind: next.tab };
      const query = { action: "search", keyword: selected.keyword, target, ...privacy };
      void next.list.load(page => readSearch<SearchEntry>(next, query, page));
      return;
    }
    if (selected) {
      const filters = videoFilters();
      const query = { action: "search", keyword: selected.keyword, ...privacy };
      const videos = { ...query, filters: searchParameters(filters) };
      const mixed = next.key === "all" && !videoFiltered(filters);
      void next.list.load(page => readSearch<DiscoveryVideo>(next,
        mixed && page === 1 ? { ...query, target: { kind: "all" } } : videos, page));
      return;
    }
    if (next.key === "weekly") {
      void next.list.load(() => readWeekly(next));
      return;
    }
    const query = next.key === "ranking" ? { action: "ranking", category: next.cacheKey } : { action: next.key };
    void next.list.load((page) => request(next, query.action === "ranking" ? query : { ...query, page }));
  };
  const activate = (id: Tab | Feed) => {
    choosingIssue.set(false);
    assist.cancel();
    const next = panel(id);
    active().list.setVisible(false);
    active.set(next);
    next.list.setVisible(visible);
    if (next.list.started()) wake(next);
    else start(next);
  };
  const discard = (page: Panel) => {
    if (page.key === "weekly") {
      choosingIssue.set(false);
      previousWeekly = emptyWeekly;
    }
    if (page.key === "all") highlights.set(null);
    if (page.key === page.tab) counts.set({ ...counts(), [page.tab]: undefined });
    panels.delete(page.cacheKey);
    page.list.dispose();
    wake(page);
  };
  const reload = () => {
    const key = active().key;
    if (!search() && current().loading()) return;
    if (key === "weekly") {
      previousWeekly = weeklyDisplay();
      choosingIssue.set(false);
      weekly.set({ ...emptyWeekly, issue: previousWeekly.issue });
    }
    if (!search() && current().items().length) {
      current().refresh();
      return;
    }
    discard(active());
    activate(key);
  };
  let scrollToTop: (() => void) | undefined;
  const offsets = new WeakMap<object, number>();
  const topOrRefresh = () => {
    const position = current().position();
    if ((position.firstVisible > 0 || offsets.get(position)) && scrollToTop) scrollToTop();
    else if (!current().loading()) reload();
  };
  const resetSearch = () => {
    sorting.set(false);
    picker.set(null);
    editing.set(false);
    for (const { id } of tabs) {
      const page = panels.get(id);
      if (page) discard(page);
    }
  };
  const reset = () => {
    for (const page of panels.values()) discard(page);
    weekly.set(emptyWeekly);
  };
  const boards = signal<SearchBoards | null>(null);
  const landing = () => search() ? null : boards();
  const hasSearchBack = () => !!search() || !!boards();
  const createBoards = (status: AccountStatus | null) => createSearchBoards(status, (query) => read(query));
  const configure = (status: AccountStatus) => {
    profile = status;
    // A role refresh can replay the active tab. Discard private drafts and
    // submitted terms before activating a reader with a different identity.
    if (assist.incognito() !== !!status.incognito) {
      resetSearch();
      input.set("");
      search.set(null);
      lastTab = "all";
      const home = panel(feed());
      active.set(home);
      home.list.setVisible(visible && !boards());
    }
    privateRevision = status.incognito ? status.roleRevisions[2] : undefined;
    assist.configure(status);
    const owner = boards();
    if (owner && !owner.updateProfile(status)) {
      owner.dispose();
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
    lastTab = id;
    input.set(keyword);
    search.set({ keyword, all: defaults, video: filters, users: userDefaults, articles: articleDefaults });
    resetSearch();
    activate(id);
  };
  const updateVideo = (filters: VideoFilters) => {
    const selected = search();
    const key = tab();
    if (!selected || (key !== "all" && key !== "video")) return;
    const current = selected[key];
    const unchanged = current.order === filters.order && current.titleOnly === filters.titleOnly &&
        current.days === filters.days && current.duration === filters.duration && current.tids === filters.tids &&
        current.creatorUid === filters.creatorUid && current.range?.begin === filters.range?.begin &&
        current.range?.end === filters.range?.end;
    if (unchanged && current.picked === filters.picked) return;
    search.set({ ...selected, [key]: filters });
    if (!unchanged) reload();
  };
  const apply = (patch: { filters: VideoFilters; keepOpen?: boolean } | Pick<Search, "users"> | Pick<Search, "articles">) => {
    const selected = search();
    if (!selected || !editing()) return;
    if (!("filters" in patch && patch.keepOpen)) editing.set(false);
    if ("filters" in patch) return updateVideo(patch.filters);
    if ("users" in patch && patch.users.order === selected.users.order && patch.users.group === selected.users.group) return;
    if ("articles" in patch && patch.articles.order === selected.articles.order &&
        patch.articles.categoryId === selected.articles.categoryId) return;
    search.set({ ...selected, ...patch });
    reload();
  };
  // The ranking reader is shared by 分区 and the shortcut under 热门.
  const hasChannelBack = signal(false);
  const selectFeed = (next: Feed, fromPopular = false) => {
    if (search()) {
      resetSearch();
      lastTab = "all";
      input.set("");
      search.set(null);
    }
    hasChannelBack.set(fromPopular);
    feed.set(next);
    activate(next);
  };
  const editKeyword = (suggest: boolean) => {
    const submitted = search();
    if (!submitted) return;
    if (!boards()) boards.set(createBoards(profile));
    const owner = boards()!;
    if (suggest) owner.full.set(false);
    assist.cancel();
    input.set(owner.full() ? "" : submitted.keyword);
    resetSearch();
    search.set(null);
    active.set(panel(feed()));
    if (suggest) assist.change(submitted.keyword, true);
  };
  return {
    input, assist, feed, category, search, editing, picker, sorting, tab, counts, highlights, videoFilters, apply, refresh, selectFeed, dispose,
    browse, configure, hasSearchBack, hasChannelBack, landing, topOrRefresh, offsets, searchHelp,
    selectPopular: (next: Feed) => selectFeed(next, true),
    editKeyword: () => editKeyword(true),
    resetVideo: () => updateVideo(defaults),
    quickFilter(patch: Partial<Pick<VideoFilters, "order" | "titleOnly">>) {
      if (search() && !editing()) updateVideo({ ...videoFilters(), ...patch });
    },
    scrollToTop: () => scrollToTop?.(),
    bindScroll(handler: () => void) {
      scrollToTop = handler;
      return () => {
        if (scrollToTop === handler) scrollToTop = undefined;
      };
    },
    back() {
      const owner = boards();
      if (choosingIssue()) choosingIssue.set(false);
      else if (searchHelp()) searchHelp.set(false);
      else if (sorting()) sorting.set(false);
      else if (editing() && (picker() === "begin" || picker() === "end")) picker.set(null);
      else if (editing()) editing.set(false);
      else if (search()) {
        if (owner) editKeyword(false);
        else selectFeed(feed(), hasChannelBack());
      }
      else if (owner?.full()) owner.full.set(false);
      else if (owner) {
        lastTab = "all";
        assist.cancel();
        input.set("");
        owner.dispose();
        boards.set(null);
      } else if (hasChannelBack()) selectFeed("popular");
    },
    active, choosingIssue, issue: () => weeklyDisplay().issue, weeklyInfo: () => weeklyDisplay().info,
    issues: () => weeklyDisplay().directory?.issues ?? [],
    setVisible(value: boolean) {
      visible = value;
      active().list.setVisible(visible);
      if (visible) wake(active());
    },
    selectTab: (id: Tab) => {
      if (!search() || editing()) return;
      sorting.set(false);
      if (id === tab()) return scrollToTop?.();
      lastTab = id;
      activate(id);
    },
    selectIssue: (number: number) => {
      const { directory, issue } = weeklyDisplay();
      if (active().key !== "weekly" || number === issue || !directory?.issues.some(entry => entry.number === number)) return;
      weekly.set({ directory, issue: number, info: {} });
      discard(active());
      activate("weekly");
    },
    submit: (keyword: string) => {
      const needsVideo = lastTab !== "all" && lastTab !== "video" && hasTitleRules(keyword);
      searchFor(keyword, defaults, needsVideo ? "all" : lastTab);
      assist.remember(keyword);
    },
    // A creator fallback may be an automatically supplied nickname, not user input.
    searchCreator: (keyword: string, mid: string) => searchFor(keyword, { ...defaults, creatorUid: mid }, "video"),
    selectCategory: (id: RankCategory) => {
      if (active().key !== "ranking") return;
      if (rankKey(category()) === rankKey(id)) return scrollToTop?.();
      category.set(id);
      activate("ranking");
    },
    reload,
    loadMore: () => void current().load(),
    started: () => current().started(),
    loading: () => current().loading(),
    error: () => current().error(),
    more: () => current().more(),
    empty: () => current().items().length === 0 && !(tab() === "all" && highlights()),
    items: () => {
      const p = active();
      return !("seasonType" in p) && (p.tab === "video" || p.tab === "all") ? p.list.items() : [];
    },
    entries: () => { const p = active(); return p.tab === "video" || p.tab === "all" ? [] : p.list.items(); },
  };
}
