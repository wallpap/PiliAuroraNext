import { List, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color } from "./Controls";
import type { DiscoveryVideo } from "./DiscoveryList";
import { VideoCard, VideoRow } from "./VideoRow";

const feeds = [
  { id: "recommendations", label: "推荐" },
  { id: "popular", label: "热门" },
  { id: "ranking", label: "排行榜" },
] as const;
export type Feed = (typeof feeds)[number]["id"];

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

export function Discovery(props: {
  input: string;
  onInput: (value: string) => void;
  submit: (value: string) => void;
  shortcuts: readonly { label: string; run: () => void }[];
  feed: Feed;
  selectFeed: (feed: Feed) => void;
  category: number;
  selectCategory: (id: number) => void;
  keyword: string;
  items: readonly DiscoveryVideo[];
  loading: boolean;
  error: string;
  hasMore: boolean;
  refresh: () => void;
  loadMore: () => void;
  open: (bvid: string) => void;
}) {
  const width = signal(0);
  const wide = () => width() >= 760;
  const inset = () => wide() ? 24 : 12;
  const isRanking = () => !props.keyword && props.feed === "ranking";
  const showGrid = () => !props.keyword && props.feed !== "ranking";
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
            value={props.input} onChange={({ value }) => props.onInput(value)}
            onSubmit={({ text }) => props.submit(text)}
            style={{
              flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 12, borderRadius: 10,
              color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary,
            }}
          />
          <Action label="搜索或打开" testID="vod-submit" primary run={() => props.submit(props.input)} />
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {props.shortcuts.map((shortcut) => (
            <Button accessibilityLabel={shortcut.label} onPress={shortcut.run}
              style={{ minHeight: 44, paddingHorizontal: 10, borderRadius: 6, justifyContent: "center" }}
              hoverStyle={{ backgroundColor: color.surface }}
              focusVisibleStyle={{ backgroundColor: color.divider }}>
              <Text style={{ color: color.secondary, fontSize: 14 }}>{shortcut.label}</Text>
            </Button>
          ))}
        </View>
      </View>
      <View style={{
        flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap",
        gap: 4, paddingHorizontal: inset(), borderBottomWidth: 1, borderBottomColor: color.divider,
      }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {feeds.map((tab) => (
            <Button accessibilityLabel={tab.label} selected={!props.keyword && props.feed === tab.id}
              onPress={() => props.selectFeed(tab.id)}
              style={{
                minHeight: 44, paddingHorizontal: 10, justifyContent: "center", borderBottomWidth: 2,
                borderBottomColor: "transparent",
              }}
              hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
              selectedStyle={{ borderBottomColor: color.accent }}>
              <Text style={{ color: !props.keyword && props.feed === tab.id ? color.accent : color.text, fontSize: 15 }}>
                {tab.label}
              </Text>
            </Button>
          ))}
        </View>
        <Action label="刷新" disabled={props.loading} run={props.refresh} />
      </View>
      {!!props.keyword && <Text style={{
        paddingHorizontal: inset(), paddingTop: 10, color: color.secondary, fontSize: 14, numberOfLines: 1,
      }}>{`搜索结果 · ${props.keyword}`}</Text>}
      {isRanking() && (
        <List each={categories} horizontal estimatedItemSize={72} keyExtractor={(entry) => entry.id.toString()}
          style={{ height: 48, marginTop: 8 }} contentStyle={{ paddingHorizontal: inset(), gap: 8 }}>
          {(entry) => <Action label={entry().title} primary={props.category === entry().id}
            run={() => props.selectCategory(entry().id)} />}
        </List>
      )}
      {/* Keep the condition inside JSX: a recycled row's item can finish verification in place. */}
      {showGrid() ? (
        <List each={props.items} keyExtractor={videoKey} numColumns={columns()} estimatedItemSize={estimatedHeight()}
          style={{ flex: 1 }} contentStyle={{ paddingHorizontal: inset(), paddingTop: 12, gap: gridGap }}>
          {(item) => <>{item().checkAuthors !== undefined ? <PendingAuthors height={estimatedHeight()} />
            : <VideoCard video={item()} open={() => props.open(item().bvid)} />}</>}
        </List>
      ) : (
        <List each={props.items} keyExtractor={videoKey} estimatedItemSize={101}
          style={{ flex: 1 }} contentStyle={{ paddingHorizontal: inset() }}>
          {(item, index) => <>{item().checkAuthors !== undefined ? <PendingAuthors height={101} />
            : <VideoRow video={item()} open={() => props.open(item().bvid)}
              rank={isRanking() ? item().position ?? index() + 1 : undefined} />}</>}
        </List>
      )}
      {props.error ? (
        <View style={{ padding: inset(), gap: 8 }}>
          <Text style={{ color: color.text }}>{props.error}</Text>
          <Action label="重试" run={props.loadMore} />
        </View>
      ) : props.loading ? (
        <Text style={{ padding: inset(), color: color.secondary }}>正在加载视频…</Text>
      ) : props.hasMore ? (
        <View style={{ padding: 10, alignItems: "center" }}>
          <Action label="加载更多" run={props.loadMore} />
        </View>
      ) : !props.items.length ? (
        <Text style={{ padding: inset(), color: color.secondary }}>没有找到视频</Text>
      ) : null}
    </View>
  );
}
