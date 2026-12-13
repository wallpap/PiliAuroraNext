import { cleanup, List, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color } from "./Controls";
import type { DiscoveryVideo } from "./DiscoveryList";
import { feeds, tabs, type createDiscoverySession } from "./DiscoverySession";
import { creatorUid, filterSummary, userSummary } from "./SearchFilters";
import { SearchHints } from "./SearchHistory";
import { SearchRow } from "./SearchRow";
import { VideoCard, VideoRow } from "./VideoRow";
import { WeeklyPicker } from "./WeeklyPicker";

function Tab(props: { label: string; selected: boolean; run: () => void }) {
  return (
    <Button accessibilityLabel={props.label} selected={props.selected} onPress={props.run}
      style={{ minHeight: 44, paddingHorizontal: 6, justifyContent: "center", borderBottomWidth: 2,
        borderBottomColor: "transparent" }}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
      selectedStyle={{ borderBottomColor: color.accent }}>
      <Text style={{ color: props.selected ? color.accent : color.text, fontSize: 14 }}>{props.label}</Text>
    </Button>
  );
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

type Session = ReturnType<typeof createDiscoverySession>;

// Only the active reader owns a native list. Its cells can go away on
// navigation; the reader keeps the first visible item, not a pixel offset.
function Results(props: {
  panel: ReturnType<Session["active"]>;
  width: number;
  inset: number;
  open: (bvid: string) => void;
  openCreator: (mid: string) => void;
}) {
  const panel = props.panel;
  const grid = panel.tab === "video" && panel.key !== "video" && panel.key !== "ranking";
  const gridWidth = () => Math.max(0, props.width - 2 * props.inset);
  const columns = () => {
    const available = gridWidth();
    if (available < 2 * 140 + gridGap) return 1;
    return Math.max(2, Math.min(6, Math.floor((available + gridGap) / (192 + gridGap))));
  };
  const estimatedHeight = () => {
    const cellWidth = (gridWidth() - (columns() - 1) * gridGap) / columns();
    return Math.max(150, cellWidth * 9 / 16 + 74);
  };
  const viewport = {
    initialScrollIndex: Math.min(panel.firstVisible, Math.max(0, panel.list.items().length - 1)),
    onViewableItemsChange({ viewableItems }: { viewableItems: { index: number }[] }) {
      if (!viewableItems.length) return;
      let first = Infinity;
      let last = -1;
      for (const { index } of viewableItems) {
        first = Math.min(first, index);
        last = Math.max(last, index);
      }
      const advancing = first > panel.firstVisible;
      panel.firstVisible = first;
      // A short page or a restored list is not a request for another page.
      if (advancing && last + (grid ? columns() : 1) >= panel.list.items().length - 1) {
        panel.list.prefetch();
      }
    },
  };
  if (panel.tab !== "video") return (
    <List {...viewport} each={panel.list.items()} keyExtractor={(entry) => `${entry.kind}:${entry.id}`}
      estimatedItemSize={104} style={{ flex: 1 }} contentStyle={{ paddingHorizontal: props.inset }}>
      {(entry) => <SearchRow item={entry()} open={props.open} openCreator={props.openCreator} />}
    </List>
  );
  // A recycled cell's item can finish author verification in place.
  if (grid) return (
    <List {...viewport} each={panel.list.items()} keyExtractor={videoKey} numColumns={columns()}
      estimatedItemSize={estimatedHeight()} style={{ flex: 1 }}
      contentStyle={{ paddingHorizontal: props.inset, paddingTop: 12, gap: gridGap }}>
      {(item) => <>{item().checkAuthors !== undefined ? <PendingAuthors height={estimatedHeight()} />
        : <VideoCard video={item()} open={() => props.open(item().bvid)} />}</>}
    </List>
  );
  return (
    <List {...viewport} each={panel.list.items()} keyExtractor={videoKey} estimatedItemSize={101}
      style={{ flex: 1 }} contentStyle={{ paddingHorizontal: props.inset }}>
      {(item, index) => <>{item().checkAuthors !== undefined ? <PendingAuthors height={101} />
        : <VideoRow video={item()} open={() => props.open(item().bvid)}
          rank={panel.key === "ranking" ? item().position ?? index() + 1 : undefined} />}</>}
    </List>
  );
}

export function Discovery(props: {
  session: Session;
  submit: (value: string) => void;
  openCreator: (mid: string) => void;
  shortcuts: readonly { label: string; run: () => void }[];
  open: (bvid: string) => void;
}) {
  const { input, assist, search, feed, category, selectFeed, selectCategory, active, loading, more, error,
    reload, loadMore, editing, empty, tab, selectTab } = props.session;
  cleanup(assist.cancel);
  const label = () => tabs.find((entry) => entry.id === tab())!.label;
  const canFilter = () => tab() === "video" || tab() === "user";
  const width = signal(0);
  const wide = () => width() >= 760;
  const inset = () => wide() ? 24 : 12;
  const isWeekly = () => !search() && feed() === "weekly";
  const isRanking = () => !search() && feed() === "ranking";

  return (
    <View style={{ flex: 1 }} onLayout={({ bounds }) => {
      if (bounds.size.width !== width()) width.set(bounds.size.width);
    }}>
      <View style={{ paddingHorizontal: inset(), paddingTop: 12, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Input
            testID="vod-input" accessibilityLabel="搜索视频或输入链接"
            placeholder="搜索视频、BV 号或粘贴链接" returnKeyType="search"
            value={input()} onChange={({ value }) => { input.set(value); assist.change(value); }}
            onSubmit={({ text }) => props.submit(text)}
            style={{
              flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 12, borderRadius: 10,
              color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary,
            }}
          />
          <Action label="搜索或打开" testID="vod-submit" primary run={() => props.submit(input())} />
        </View>
        <SearchHints assist={assist} submit={props.submit} />
        {!!assist.error() && search() && <Text style={{ color: color.secondary }}>{assist.error()}</Text>}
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
        {search() && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {tabs.map((entry) => <Tab label={entry.label} selected={tab() === entry.id} run={() => selectTab(entry.id)} />)}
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
              {canFilter() && <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 2 }}>
                {tab() === "user" ? userSummary(search()!.users) : filterSummary(search()!.filters)}
              </Text>}
            </View>
            {canFilter() && <Action label="筛选" run={() => editing.set(true)} />}
          </View>
        ) : <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 2 }}>
          {feeds.map((entry) => <Tab label={entry.label} selected={feed() === entry.id} run={() => selectFeed(entry.id)} />)}
        </View>}
        <Action label="刷新" disabled={loading()} run={reload} />
      </View>
      {isWeekly() && props.session.issues().length > 0 && (
        <View style={{ paddingHorizontal: inset(), paddingTop: 8 }}><WeeklyPicker session={props.session} /></View>
      )}
      {isRanking() && (
        <List each={categories} horizontal estimatedItemSize={72} keyExtractor={(entry) => entry.id.toString()}
          style={{ height: 48, marginTop: 8 }} contentStyle={{ paddingHorizontal: inset(), gap: 8 }}>
          {(entry) => <Action label={entry().title} primary={category() === entry().id}
            run={() => selectCategory(entry().id)} />}
        </List>
      )}
      <Each of={width() > 0 ? [active()] : []}>
        {(panel) => <Results panel={panel()} width={width()} inset={inset()}
          open={props.open} openCreator={props.openCreator} />}
      </Each>
      {error() ? (
        <View style={{ padding: inset(), gap: 8 }}>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重试" run={loadMore} />
        </View>
      ) : loading() ? (
        <Text style={{ padding: inset(), color: color.secondary }}>{`正在加载${label()}…`}</Text>
      ) : more() ? (
        <View style={{ padding: 10, alignItems: "center", gap: 6 }}>
          {!!search() && empty() && (
            <Text style={{ color: color.secondary }}>{`前几页暂无匹配${label()}，可继续查找。`}</Text>
          )}
          <Action label="加载更多" run={loadMore} />
        </View>
      ) : empty() ? (
        <Text style={{ padding: inset(), color: color.secondary }}>
          {isWeekly() && !props.session.issues().length ? "暂无每周必看期数" : `没有找到${label()}`}
        </Text>
      ) : null}
    </View>
  );
}
