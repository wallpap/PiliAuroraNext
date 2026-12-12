import { host, List, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color } from "./Controls";
import { createDiscoveryList, type AuthorChecks, type DiscoveryVideo } from "./DiscoveryList";
import { defaults, filterSummary, searchParameters, type VideoFilters } from "./SearchFilters";
import { VideoCard, VideoRow } from "./VideoRow";

const feeds = [
  { id: "recommendations", label: "推荐" },
  { id: "popular", label: "热门" },
  { id: "ranking", label: "排行榜" },
] as const;
type Feed = (typeof feeds)[number]["id"];
type Search = { keyword: string; filters: VideoFilters };

// The window owns the query, so opening a video or settings does not discard
// the results. Editing the input never changes the reader used by pagination.
export function createDiscoverySession(checks: AuthorChecks) {
  const input = signal("");
  const feed = signal<Feed>("recommendations");
  const category = signal(0);
  const search = signal<Search | null>(null);
  const editing = signal(false);
  const list = createDiscoveryList(checks);

  const refresh = () => {
    const selected = search();
    const query = selected
      ? { action: "search", keyword: selected.keyword, filters: searchParameters(selected.filters) }
      : feed() === "ranking" ? { action: "ranking", category: category() } : { action: feed() };
    void list.load((page) => host.call("vod.query", query.action === "ranking" ? query : { ...query, page }));
  };
  const submit = (keyword: string, filters = defaults) => {
    search.set({ keyword, filters });
    editing.set(false);
    refresh();
  };
  const selectFeed = (next: Feed) => {
    feed.set(next);
    input.set("");
    search.set(null);
    refresh();
  };
  return {
    input, feed, category, search, editing, submit, refresh, selectFeed,
    selectCategory: (id: number) => { category.set(id); refresh(); },
    loadMore: () => void list.load(),
    ...list,
  };
}

const categories = [
  { id: 0, title: "全站" }, { id: 1005, title: "动画" }, { id: 1003, title: "音乐" },
  { id: 1004, title: "舞蹈" }, { id: 1008, title: "游戏" }, { id: 1010, title: "知识" },
  { id: 1012, title: "科技" }, { id: 1018, title: "运动" }, { id: 1013, title: "汽车" },
  { id: 1020, title: "美食" }, { id: 1024, title: "动物" }, { id: 1007, title: "鬼畜" },
  { id: 1014, title: "时尚" }, { id: 1002, title: "娱乐" }, { id: 1001, title: "影视" },
];

const gridGap = 12;
const videoKey = (video: DiscoveryVideo) => video.bvid;

export function PendingAuthors(props: { height: number }) {
  return (
    <View style={{ height: props.height, justifyContent: "center", alignItems: "center",
      backgroundColor: color.surface, borderRadius: 8 }}>
      <Text style={{ color: color.secondary, fontSize: 13 }}>正在核对合作作者…</Text>
    </View>
  );
}

// Keep identifiers as strings, including those outside JavaScript's safe integer range.
export function creatorUid(value: string) {
  const id = value.trim();
  return /^[1-9][0-9]{0,19}$/.test(id) && (id.length < 20 || id <= "18446744073709551615") ? id : null;
}

export function Discovery(props: {
  session: ReturnType<typeof createDiscoverySession>;
  submit: (value: string) => void;
  openCreator: (mid: string) => void;
  shortcuts: readonly { label: string; run: () => void }[];
  open: (bvid: string) => void;
}) {
  const { input, search, feed, category, selectFeed, selectCategory, items, loading, more, error,
    refresh, loadMore, editing } = props.session;
  const width = signal(0);
  const wide = () => width() >= 760;
  const inset = () => wide() ? 24 : 12;
  const isRanking = () => !search() && feed() === "ranking";
  const showGrid = () => !search() && feed() !== "ranking";
  const gridWidth = () => Math.max(0, width() - 2 * inset());
  const columns = () => {
    const available = gridWidth();
    if (available < 2 * 140 + gridGap) return 1;
    return Math.max(2, Math.min(6, Math.floor((available + gridGap) / (192 + gridGap))));
  };
  const estimatedHeight = () => {
    const cellWidth = (gridWidth() - (columns() - 1) * gridGap) / columns();
    return Math.max(150, cellWidth * 9 / 16 + 74);
  };

  return (
    <View style={{ flex: 1 }} onLayout={({ bounds }) => {
      if (bounds.size.width !== width()) width.set(bounds.size.width);
    }}>
      <View style={{ paddingHorizontal: inset(), paddingTop: 12, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Input
            testID="vod-input" accessibilityLabel="搜索视频或输入链接"
            placeholder="搜索视频、BV 号或粘贴链接" returnKeyType="search"
            value={input()} onChange={({ value }) => input.set(value)}
            onSubmit={({ text }) => props.submit(text)}
            style={{
              flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 12, borderRadius: 10,
              color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary,
            }}
          />
          <Action label="搜索或打开" testID="vod-submit" primary run={() => props.submit(input())} />
        </View>
        {creatorUid(input()) && (
          <View style={{ alignItems: "flex-start" }}>
            <Action label={`打开 UID ${creatorUid(input())} 的空间`} run={() => {
              const mid = creatorUid(input());
              if (mid) props.openCreator(mid);
            }} />
          </View>
        )}
        {!search() && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {props.shortcuts.map((shortcut) => (
            <Button accessibilityLabel={shortcut.label} onPress={shortcut.run}
              style={{ minHeight: 44, paddingHorizontal: 10, borderRadius: 6, justifyContent: "center" }}
              hoverStyle={{ backgroundColor: color.surface }}
              focusVisibleStyle={{ backgroundColor: color.divider }}>
              <Text style={{ color: color.secondary, fontSize: 14 }}>{shortcut.label}</Text>
            </Button>
          ))}
        </View>}
      </View>
      <View style={{
        flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap",
        gap: 4, paddingHorizontal: inset(), borderBottomWidth: 1, borderBottomColor: color.divider,
      }}>
        {search() ? (
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={{ color: color.text, numberOfLines: 1 }}>{`搜索结果 · ${search()!.keyword}`}</Text>
              <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 2 }}>{filterSummary(search()!.filters)}</Text>
            </View>
            <Action label="筛选" run={() => editing.set(true)} />
          </View>
        ) : <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {feeds.map((tab) => (
            <Button accessibilityLabel={tab.label} selected={feed() === tab.id}
              onPress={() => selectFeed(tab.id)}
              style={{
                minHeight: 44, paddingHorizontal: 10, justifyContent: "center", borderBottomWidth: 2,
                borderBottomColor: "transparent",
              }}
              hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
              selectedStyle={{ borderBottomColor: color.accent }}>
              <Text style={{ color: feed() === tab.id ? color.accent : color.text, fontSize: 15 }}>
                {tab.label}
              </Text>
            </Button>
          ))}
        </View>}
        <Action label="刷新" disabled={loading()} run={refresh} />
      </View>
      {isRanking() && (
        <List each={categories} horizontal estimatedItemSize={72} keyExtractor={(entry) => entry.id.toString()}
          style={{ height: 48, marginTop: 8 }} contentStyle={{ paddingHorizontal: inset(), gap: 8 }}>
          {(entry) => <Action label={entry().title} primary={category() === entry().id}
            run={() => selectCategory(entry().id)} />}
        </List>
      )}
      {/* Keep the condition inside JSX: a recycled row's item can finish verification in place. */}
      {showGrid() ? (
        <List each={items()} keyExtractor={videoKey} numColumns={columns()} estimatedItemSize={estimatedHeight()}
          style={{ flex: 1 }} contentStyle={{ paddingHorizontal: inset(), paddingTop: 12, gap: gridGap }}>
          {(item) => <>{item().checkAuthors !== undefined ? <PendingAuthors height={estimatedHeight()} />
            : <VideoCard video={item()} open={() => props.open(item().bvid)} />}</>}
        </List>
      ) : (
        <List each={items()} keyExtractor={videoKey} estimatedItemSize={101}
          style={{ flex: 1 }} contentStyle={{ paddingHorizontal: inset() }}>
          {(item, index) => <>{item().checkAuthors !== undefined ? <PendingAuthors height={101} />
            : <VideoRow video={item()} open={() => props.open(item().bvid)}
              rank={isRanking() ? item().position ?? index() + 1 : undefined} />}</>}
        </List>
      )}
      {error() ? (
        <View style={{ padding: inset(), gap: 8 }}>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重试" run={loadMore} />
        </View>
      ) : loading() ? (
        <Text style={{ padding: inset(), color: color.secondary }}>正在加载视频…</Text>
      ) : more() ? (
        <View style={{ padding: 10, alignItems: "center", gap: 6 }}>
          {!!search() && !items().length && (
            <Text style={{ color: color.secondary }}>前几页暂无匹配视频，可继续查找或调整筛选。</Text>
          )}
          <Action label="加载更多" run={loadMore} />
        </View>
      ) : !items().length ? (
        <Text style={{ padding: inset(), color: color.secondary }}>没有找到视频</Text>
      ) : null}
    </View>
  );
}
