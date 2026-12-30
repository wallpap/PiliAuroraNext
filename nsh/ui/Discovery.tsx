import { Hint } from "./Hint";
import { type GestureResponderEvent, type JSX, type InputRef, type ListRef, type ViewRef, cleanup, Clipboard, computed, effect, List, reduceMotion, Scroll, signal, Text, View } from "nsh";
import { EmptyState } from "./EmptyState";
import { Button, Input } from "nsh/base";
import { Action, BackButton, color, Loading } from "./Controls";
import { cardWidth } from "./CatalogGrid";
import type { DiscoveryVideo } from "./DiscoveryList";
import { feeds, tabs, type createDiscoverySession } from "./DiscoverySession";
import { listViewport, paginationActive } from "./FilteredList";
import { articleDefaults, articleSummary, creatorUid, filterSummary, userDefaults, userSummary,
  VideoSearchBar } from "./SearchFilters";
import { RankingTabs, rankingRailWidth, SeasonRankRow } from "./RankingTabs";
import type { Preview } from "./Gallery";
import type { Preferences } from "./Profile";
import { PopularLinks } from "./PopularLinks";
import { HomeIcon, LineIcon } from "./HomeIcon";
import { channelSwipeGeneration, HomeTools, toolStyle, type HomeActions } from "./HomeNavigation";
import { ConfirmDialog } from "./ConfirmDialog";
import { SearchHints, type RecordingProps } from "./SearchHistory";
import { SearchHome } from "./SearchHome";
import type { Contest } from "./MatchCard";
import { SearchHighlights } from "./SearchHighlights";
import { SearchRow } from "./SearchRow";
import { cardDetailsHeight, rowCoverWidth, videoRowHeight, VideoCard, VideoRow } from "./VideoRow";
import { VideoSheet } from "./VideoSheet";
import { createAddWatchLater } from "./WatchLater";
import { WeeklyPicker } from "./WeeklyPicker";

const channels = [
  { id: "live", label: "直播" }, feeds[0], feeds[1], feeds[2],
  { id: "bangumi", label: "番剧" }, { id: "cinema", label: "影视" },
] as const;

type Channel = typeof channels[number];
export type EmbeddedChannel = "live" | "bangumi" | "cinema" | null;

export function DiscoveryMenu(props: {
  video: DiscoveryVideo; revision?: number; close: () => void; openCreator: (mid: string) => void;
  preview: (url: string) => void; registerBack: (handler?: () => void) => void;
}) {
  const { video, revision } = props;
  const later = video.aid && revision !== undefined ? createAddWatchLater({ aid: video.aid, revision }) : undefined;
  const notice = signal("");
  let alive = true;
  props.registerBack(() => { if (!later?.busy()) props.close(); });
  cleanup(() => { alive = false; props.registerBack(); });
  async function copy(value: string) {
    try {
      await Clipboard.writeText(value);
      if (alive) notice.set(value === video.bvid ? "已复制 BV 号" : "已复制视频链接");
    } catch {
      if (alive) notice.set("复制失败，请重试");
    }
  }
  return <VideoSheet title="视频操作" dismiss="关闭视频操作" close={props.close} locked={later?.busy()}>
    <View style={{ gap: 8 }}>
      <Text style={{ color: color.text, fontSize: 15, lineHeight: 21, numberOfLines: 2 }}>{video.title}</Text>
      {!!video.authorId && <Action label="访问 UP 主空间" disabled={later?.busy()} run={() => {
        props.close();
        props.openCreator(video.authorId!);
      }} />}
      {later && <Action primary label={later.added() ? "已加入稍后再看" : later.busy() ? "正在加入…" : "加入稍后再看"}
        disabled={later.disabled()} run={() => void later.add()} />}
      {!!later?.message() && <Text style={{ color: color.secondary }}>{later.message()}</Text>}
      {!!video.cover && <Action label="查看封面" disabled={later?.busy()} run={() => props.preview(video.cover!)} />}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ flex: 1 }}><Action label="复制 BV 号" run={() => void copy(video.bvid)} /></View>
        <View style={{ flex: 1 }}><Action label="复制链接" run={() => void copy(`https://www.bilibili.com/video/${video.bvid}`)} /></View>
      </View>
      {!!notice() && <Text style={{ color: color.secondary, textAlign: "center" }}>{notice()}</Text>}
    </View>
  </VideoSheet>;
}

const gridGap = 8;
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
  session: Session;
  panel: ReturnType<Session["active"]>;
  more: (video: DiscoveryVideo) => void;
  width: number;
  height: number;
  inset: number;
  preferences?: Preferences;
  preview: Preview;
  openMatch: (contest: Contest) => void;
  open: (bvid: string) => void;
  openCreator: (mid: string) => void;
}) {
  const panel = props.panel;
  const grid = panel.key === "recommendations";
  const searchVideos = panel.key === "video" || panel.key === "all";
  const curated = panel.tab === "video" && !grid && panel.key !== "video";
  const gridWidth = () => Math.max(0, props.width - 2 * props.inset);
  const columns = () => {
    // At the slider minimum the next column can leave less than one
    // duration badge and a two-line title. Keep each tile usable at the split.
    if (grid) {
      const maxWidth = cardWidth(props.preferences?.recommendCardWidth);
      const count = Math.ceil((gridWidth() - gridGap) / (maxWidth + gridGap));
      return Math.max(1, Math.min(count, Math.floor((gridWidth() + gridGap) / (140 + gridGap))));
    }
    // Flutter's horizontal video grid uses twice the configured small-card width.
    const count = Math.ceil(props.width / (2 * cardWidth(props.preferences?.smallCardWidth)));
    return Math.max(1, Math.min(count, Math.floor(props.width / (216 + 2 * props.inset))));
  };
  const cellWidth = () => (gridWidth() - (columns() - 1) * gridGap) / columns();
  const rowWidth = () => Math.max(1, props.width / columns() - 2 * props.inset);
  const estimatedHeight = () => Math.max(150, (cellWidth() - 2) / 1.6 + cardDetailsHeight);
  const viewport = listViewport(panel.list, grid || curated || searchVideos ? columns : undefined, grid ? 3 : 2);
  if (grid) effect(() => {
    const count = panel.list.items().length;
    if (!count || panel.list.loading() || !panel.list.more() || panel.list.error()) return;
    const rows = Math.ceil(count / columns());
    if (rows * (estimatedHeight() + gridGap) <= props.height) panel.list.prefetch?.();
  });
  let releaseScroll: (() => void) | undefined;
  const position = panel.list.position();
  const bindList = (list: ListRef) => {
    releaseScroll = props.session.bindScroll(() => list.scrollToOffset({ offset: 0, animated: !reduceMotion() }));
  };
  const rememberScroll = ({ offset }: { offset: { y: number } }) => {
    props.session.offsets.set(position, Math.max(0, offset.y));
  };
  cleanup(() => releaseScroll?.());
  const footer = <DiscoveryFooter session={props.session} inset={props.inset} columns={columns}
    layout={grid ? "grid" : "seasonType" in panel ? "poster" : curated ? "row" : undefined}
    width={grid ? cellWidth() : rowWidth()} height={grid ? estimatedHeight() : videoRowHeight} />;
  const refreshing = () => panel.list.retaining() && panel.list.loading();
  const rowStyle = () => ({ paddingHorizontal: props.inset, columnGap: 2 * props.inset, rowGap: 2,
    paddingTop: panel.key === "ranking" ? 7 : 0, paddingBottom: curated ? 100 : 0 });
  if ("seasonType" in panel) return (
    <List ref={bindList} {...viewport} onScroll={rememberScroll} footer={footer} each={panel.list.items()}
      keyExtractor={item => item.id} estimatedItemSize={videoRowHeight} numColumns={columns()}
      onRefresh={props.session.reload} refreshing={refreshing()}
      style={{ flex: 1 }} contentStyle={rowStyle()}>
      {item => <SeasonRankRow item={item()} width={rowWidth()} open={props.open} preview={props.preview} />}
    </List>
  );
  if (panel.tab !== "video" && panel.tab !== "all") return (
    <List ref={bindList} {...viewport} footer={footer} each={panel.list.items()} keyExtractor={(entry) => `${entry.kind}:${entry.id}`}
      estimatedItemSize={panel.tab === "bangumi" || panel.tab === "cinema" ? 168 : 104} style={{ flex: 1 }} contentStyle={{ paddingHorizontal: props.inset }}>
      {(entry) => <SearchRow item={entry()} open={props.open} openCreator={props.openCreator} />}
    </List>
  );
  // A recycled cell's item can finish author verification in place.
  if (grid) return (
    <List ref={bindList} {...viewport} onScroll={rememberScroll} footer={footer} each={panel.list.items()} keyExtractor={videoKey} numColumns={columns()}
      onRefresh={props.session.reload} refreshing={refreshing()}
      estimatedItemSize={estimatedHeight()} style={{ flex: 1 }}
      contentStyle={{ paddingHorizontal: props.inset, paddingTop: 8, gap: gridGap }}>
      {(item) => <>{item().checkAuthors !== undefined ? <PendingAuthors height={estimatedHeight()} />
        : <VideoCard video={item()} width={cellWidth()} more={() => props.more(item())} open={() => props.open(item().bvid)} />}</>}
    </List>
  );
  // An explicit index 0 scrolls past the shortcuts or search highlights.
  return (
    <List ref={bindList} {...viewport} onScroll={rememberScroll} footer={footer} each={panel.list.items()} keyExtractor={videoKey} estimatedItemSize={videoRowHeight}
      onRefresh={curated ? props.session.reload : undefined} refreshing={refreshing()}
      initialScrollIndex={viewport.initialScrollIndex || undefined}
      header={panel.key === "popular" && props.preferences?.showHotRcmd ? <PopularLinks select={props.session.selectPopular} />
        : panel.key === "all" && props.session.highlights() && <SearchHighlights openMatch={props.openMatch} data={props.session.highlights()!}
            open={props.open} openCreator={props.openCreator} />}
      numColumns={columns()} style={{ flex: 1 }} contentStyle={rowStyle()}>
      {(item, index) => <>{item().checkAuthors !== undefined ? <PendingAuthors height={videoRowHeight} />
        : <VideoRow video={item()} more={() => props.more(item())} open={() => props.open(item().bvid)} rowWidth={rowWidth()}
          rank={panel.key === "ranking" ? item().position ?? index() + 1 : undefined} />}</>}
    </List>
  );
}

type SkeletonLayout = "grid" | "poster" | "row";

function DiscoverySkeleton(props: {
  layout: SkeletonLayout; columns: number; gap: number; width: number; height: number; label: string;
}) {
  const grid = props.layout === "grid";
  const poster = props.layout === "poster";
  const coverWidth = () => grid ? props.width - 2 : poster ? 75 : rowCoverWidth(props.width);
  const bar = (width: number, height = 13) => <View style={{ width, maxWidth: "100%", height,
    borderRadius: 3, backgroundColor: color.surfaceContainerHighest }} />;
  const stats = () => <View style={{ flexDirection: "row", gap: 8 }}>{bar(40, 11)}{bar(40, 11)}</View>;
  return <View accessibilityLabel={props.label} style={{ gap: grid ? gridGap : 2 }}>
    <Each of={Array.from({ length: grid ? 3 : Math.ceil(10 / props.columns) }, (_, i) => i)}>{() => (
      <View style={{ flexDirection: "row", gap: grid ? gridGap : props.gap }}>
        <Each of={Array.from({ length: props.columns }, (_, i) => i)}>{() => (
          <View style={{ flex: 1, minWidth: 0, height: props.height, gap: grid ? 0 : 10,
            flexDirection: grid ? "column" : "row", alignItems: "center", justifyContent: "center" }}>
            <View style={{ width: coverWidth(), height: poster ? 100 : coverWidth() / 1.6, borderRadius: poster ? 6 : 9,
              backgroundColor: color.surfaceContainerHighest }} />
            <View style={{ flex: grid ? undefined : 1, minWidth: 0, width: grid ? "100%" : undefined,
              height: grid ? cardDetailsHeight : 100, paddingHorizontal: grid ? 6 : 0, paddingVertical: 7, gap: 5 }}>
              {bar(200)}{bar(145)}
              <View style={{ flex: 1 }} />
              {grid ? <>{stats()}{bar(75, 11)}</> : <>{bar(100)}{stats()}</>}
            </View>
          </View>
        )}</Each>
      </View>
    )}</Each>
  </View>;
}

function DiscoveryFooter(props: {
  session: Session; inset: number; columns: () => number; layout?: SkeletonLayout; width: number; height: number;
}) {
  const { search, tab, error, loading, empty, loadMore, feed } = props.session;
  const label = () => tab() === "all" ? "搜索结果" : tabs.find((entry) => entry.id === tab())!.label;
  const isWeekly = () => !search() && feed() === "weekly";
  return (
    <View>
      {props.session.active().list.retaining() ? null : error() && empty() ? (
        <View style={{ minHeight: 240 }}><EmptyState message={error()} action={{ label: "重试", run: loadMore }} /></View>
      ) : error() ? (
        <View style={{ padding: props.inset, gap: 8 }}>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重试" run={loadMore} />
        </View>
      ) : loading() && empty() && props.layout ? (
        <DiscoverySkeleton layout={props.layout} columns={props.columns()} gap={2 * props.inset}
          width={props.width} height={props.height} label={`正在加载${label()}…`} />
      ) : loading() ? (
        <Loading inset={props.inset} label={`正在加载${label()}…`} />
      ) : empty() ? (
        <View style={{ minHeight: 240 }}><EmptyState message={isWeekly() && !props.session.issues().length
          ? "暂无每周必看期数" : `没有找到${label()}`} /></View>
      ) : null}
    </View>
  );
}

function SearchTabs(props: { session: Session }) {
  const { tab, selectTab, counts, search, editing, videoFilters } = props.session;
  const videos = () => tab() === "all" || tab() === "video";
  const summary = () => {
    const selected = search();
    if (!selected) return "";
    if (tab() === "user") {
      const { group, order } = selected.users;
      return group === userDefaults.group && order === userDefaults.order ? "" : userSummary(selected.users);
    }
    if (tab() === "article") {
      const { categoryId, order } = selected.articles;
      return categoryId === articleDefaults.categoryId && order === articleDefaults.order ? "" : articleSummary(selected.articles);
    }
    return videos() && videoFilters().creatorUid ? filterSummary(videoFilters()) : "";
  };
  return <View style={{ minWidth: 0 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Scroll testID="search-tabs" horizontal style={{ flex: 1, minWidth: 0, height: 46 }}
        contentStyle={{ flexDirection: "row", alignItems: "center" }}>
        <Each of={tabs}>{(entry) => {
          const selected = () => tab() === entry().id;
          const count = () => counts()[entry().id];
          let chip: ViewRef | undefined;
          const reveal = () => { if (selected()) chip?.reveal({ horizontal: "nearest", animated: false }); };
          effect(reveal);
          return <Button accessibilityLabel={entry().label} selected={selected()} onPress={() => selectTab(entry().id)}
            accessibilityDescription={count() !== undefined ? String(count()) + " 条结果" : undefined}
            style={{ height: 46, justifyContent: "center", borderRadius: 22 }}
            hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
            <View ref={(node) => { chip = node; }} onLayout={reveal}
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, height: 30, paddingHorizontal: 11,
                borderRadius: 20, backgroundColor: selected() ? color.secondaryContainer : "transparent" }}>
              <Text style={{ color: selected() ? color.onSecondaryContainer : color.secondary, fontSize: 14, fontWeight: "500",
                minWidth: entry().label.length * 14, textAlign: "center" }}>
                {entry().label}
              </Text>
              {count() !== undefined && <Text style={{ color: selected() ? color.onSecondaryContainer : color.secondary, fontSize: 14, fontWeight: "500" }}>
                {count()! > 99 ? "99+" : String(count())}
              </Text>}
            </View>
          </Button>;
        }}</Each>
      </Scroll>
      {(tab() === "user" || tab() === "article") && <Action compact quiet label="筛选" run={() => editing.set(true)} />}
    </View>
    {videos() && search() && <VideoSearchBar session={props.session} />}
    {!!summary() && <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 2, paddingBottom: 6 }}>{summary()}</Text>}
  </View>;
}

export function Discovery(props: RecordingProps & {
  tools?: HomeActions;
  preferences?: Preferences;
  preview: Preview;
  more: (video: DiscoveryVideo) => void;
  desktop?: boolean;
  browse: () => void;
  history: () => void;
  back: () => void;
  embedded: () => EmbeddedChannel;
  selectEmbedded: (id: EmbeddedChannel) => void;
  content: () => JSX.Element;
  session: Session;
  submit: (value: string) => void;
  openCreator: (mid: string) => void;
  openMatch: (contest: Contest) => void;
  open: (bvid: string) => void;
}) {
  const { input, assist, search, feed, category, selectFeed, selectCategory, active, loading,
    reload } = props.session;
  const { setVisible, landing, searchHelp } = props.session;
  // Keep the focused native input mounted when the home field opens search.
  const fullBoard = computed(() => !!landing()?.full());
  const closeHelp = () => searchHelp.set(false);
  const home = () => !landing() && !search();
  const embedded = () => home() && props.embedded();
  effect(() => setVisible(paginationActive() && !landing() && !embedded()));
  cleanup(() => {
    setVisible(false);
    assist.cancel();
  });
  let field: InputRef | undefined;
  effect(() => {
    if (landing() && !landing()?.full()) field?.focus();
    else if (search()) field?.blur();
  });
  const width = signal(0);
  const height = signal(0);
  const inset = 12;
  const separateCreator = () => !landing() && width() < 390;
  const openCreator = () => {
    const mid = creatorUid(input());
    if (mid) props.openCreator(mid);
  };
  // Keyboard users can start typing straight away. Don't fetch two boards
  // or move the field under their pointer for a focus followed by a keystroke.
  let pending: ReturnType<typeof setTimeout> | undefined;
  const cancelBrowse = () => {
    if (pending !== undefined) clearTimeout(pending);
    pending = undefined;
  };
  const focus = () => {
    cancelBrowse();
    if (!search() && !landing() && !input().trim()) pending = setTimeout(props.browse, 150);
  };
  cleanup(cancelBrowse);
  const changeInput = (value: string) => {
    cancelBrowse();
    input.set(value);
    assist.change(value);
  };
  const isWeekly = () => !search() && feed() === "weekly";
  const isRanking = () => !search() && feed() === "ranking";
  const selectedChannel = () => props.embedded() ?? (props.session.hasChannelBack() ? "popular" : feed());
  const openChannel = (id: Channel["id"]) => {
    cancelBrowse();
    if (id === "live" || id === "bangumi" || id === "cinema") return props.selectEmbedded(id);
    if (!embedded() && feed() === id && !props.session.hasChannelBack()) return props.session.scrollToTop();
    props.selectEmbedded(null);
    selectFeed(id);
  };
  let swipe: { identifier: number; pageX: number; pageY: number; generation: number; keyword?: string } | undefined;
  const startSwipe = ({ identifier, pageX, pageY, touches }: GestureResponderEvent) => {
    swipe = touches.length === 1 ? {
      identifier, pageX, pageY, generation: channelSwipeGeneration(), keyword: search()?.keyword,
    } : undefined;
  };
  const endSwipe = ({ identifier, pageX, pageY }: GestureResponderEvent) => {
    const start = swipe;
    swipe = undefined;
    if (!start || start.identifier !== identifier || start.generation !== channelSwipeGeneration() || start.keyword !== search()?.keyword) return;
    const dx = pageX - start.pageX;
    if (Math.abs(dx) < Math.max(48, Math.abs(pageY - start.pageY) * 2)) return;
    if (search()) {
      const index = tabs.findIndex(tab => tab.id === props.session.tab());
      const target = tabs[index - Math.sign(dx)];
      if (target) props.session.selectTab(target.id);
      return;
    }
    if (!home()) return;
    const current = channels.findIndex(channel => channel.id === selectedChannel());
    const next = channels[current - Math.sign(dx)];
    if (next) openChannel(next.id);
  };
  const submitted = () => !!search() && input() === search()!.keyword;

  return (
    <View style={{ flex: 1 }} onLayout={({ bounds }) => {
      if (bounds.size.width !== width()) width.set(bounds.size.width);
      if (bounds.size.height !== height()) height.set(bounds.size.height);
    }}>
      {fullBoard() ? <View style={{ paddingLeft: 8, paddingTop: 8, alignItems: "flex-start" }}>
        <BackButton run={props.back} />
      </View> : !props.desktop && <View style={{ flex: landing() && input().trim() ? 1 : undefined,
        paddingHorizontal: home() ? 14 : 8, paddingTop: home() ? 6 : 0, gap: landing() ? 6 : 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: home() ? 46 : 60 }}>
          {(landing() || search()) && <BackButton run={props.back} />}
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center",
            minHeight: home() ? 44 : 48, borderRadius: 24,
            backgroundColor: home() ? color.onSecondaryContainer + "0d" : color.surfaceContainerHigh }}>
            <Button accessibilityLabel={submitted() ? "刷新" : "搜索或打开"} testID="vod-submit"
              disabled={submitted() && loading()} onPress={() => submitted() ? reload() : props.submit(input())}
              style={{ width: search() ? 48 : 44, height: 44, justifyContent: "center", alignItems: "center", borderRadius: 22 }}
              hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
              {search() ? <LineIcon size={20} stroke={color.secondary} path="M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 15L21 21" />
                : <HomeIcon name="search" stroke={home() ? color.onSecondaryContainer : color.secondary} />}
            </Button>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Input
                ref={(node) => { field = node; }} testID="vod-input" accessibilityLabel="搜索或输入内容编号、链接"
                autoFocus={!!landing()} placeholder={home() ? "" : "搜索"} returnKeyType="search"
                value={input()} onFocus={focus} onBlur={cancelBrowse} onChange={({ value }) => changeInput(value)}
                onSubmit={({ text }) => props.submit(text)}
                style={{
                  minWidth: 0, minHeight: 44, paddingRight: 8, borderRadius: 22,
                  fontSize: search() ? 16 : undefined, fontWeight: search() ? "500" : undefined,
                  color: color.text, backgroundColor: "transparent", placeholderColor: color.secondary,
                }}
              />
              {submitted() && <Button testID="search-edit-query" accessible={false} focusable={false}
                style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }} onPress={props.session.editKeyword} />}
            </View>
            {!separateCreator() && creatorUid(input()) && <Button accessibilityLabel={`打开 UID ${creatorUid(input())} 的空间`}
              tooltip={<Hint label="UID搜索用户" />} style={toolStyle} onPress={openCreator}><HomeIcon name="mine" /></Button>}
            {search() ? <Button accessibilityLabel="编辑关键词" tooltip={<Hint label="编辑关键词" />}
              onPress={props.session.editKeyword} style={{ ...toolStyle, width: 46 }}>
              <LineIcon size={18} stroke={color.secondary} path="M4 16L16 4L20 8L8 20H4Z M13 7L17 11" />
            </Button> : null}
            {!submitted() && !!input() ? <Button accessibilityLabel="清除搜索输入" tooltip={<Hint label="清空" />} style={toolStyle}
              onPress={() => {
                changeInput("");
                if (landing()) field?.focus();
              }}><HomeIcon name="clear" /></Button>
              : landing() && <Button accessibilityLabel="视频搜索语法" tooltip={<Hint label="视频搜索语法" />} style={toolStyle}
                onPress={() => searchHelp.set(true)}><HomeIcon name="help" /></Button>}
          </View>
          {landing() && searchHelp() && <ConfirmDialog title="视频搜索语法"
            message={'用引号要求标题包含连续短语，例如 “编码教程”。\n\n在词前加减号可排除标题包含该词的视频，例如 AV1 -测评。\n\n两种写法可以一起用，例如 AV1 “编码教程” -测评。'}
            confirmLabel="知道了" cancelLabel={null} confirm={closeHelp} cancel={closeHelp} />}
          {props.tools && <HomeTools actions={props.tools} />}
        </View>
        {separateCreator() && creatorUid(input()) && <Action compact quiet label={`打开 UID ${creatorUid(input())} 的空间`} run={openCreator} />}
        {landing() && !!input().trim() && <Button accessibilityLabel={`搜索：${input().trim()}`} onPress={() => props.submit(input())}
          style={{ flexDirection: "row", gap: 12, marginHorizontal: 4, paddingHorizontal: 12, paddingVertical: 8, alignItems: "center",
            minHeight: 48, borderRadius: 12, backgroundColor: color.surface }}
          hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
          <HomeIcon name="search" />
          <Text style={{ flex: 1, minWidth: 0, color: color.text, fontSize: 16, lineHeight: 22, numberOfLines: 2 }}>{input().trim()}</Text>
          <LineIcon path="M4 12H20M13 5L20 12L13 19" size={18} stroke={color.secondary} />
        </Button>}
        <SearchHints assist={assist} landing={!!landing()} submit={props.submit} />
        {!!assist.error() && search() && <Text style={{ color: color.secondary }}>{assist.error()}</Text>}
      </View>}
      {landing() ? <Each of={input().trim() ? [] : [landing()!]}>
        {(owner) => <SearchHome boards={owner()} assist={assist} wide={width() >= 620 && width() > height()}
          history={props.history} submit={props.submit} setRecording={props.setRecording}
          recordingDisabled={props.recordingDisabled} recordingError={props.recordingError} />}
      </Each> : <>
        {search() ? <View style={{ paddingHorizontal: 12 }}>
          <SearchTabs session={props.session} />
        </View> : <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", paddingTop: 4 }}>
          <Each of={channels}>{(item) => (
            <Button accessibilityLabel={item().label} selected={selectedChannel() === item().id}
              onPress={() => openChannel(item().id)}
              hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
              style={{ height: 42, flex: 1, maxWidth: 60, minWidth: 0,
                borderRadius: 12, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: selectedChannel() === item().id ? color.accent : color.secondary, fontSize: 14, fontWeight: "500" }}>
                {item().label}
              </Text>
              {selectedChannel() === item().id && <View style={{ position: "absolute", bottom: 0,
                width: 28, height: 3, borderRadius: 2, backgroundColor: color.accent }} />}
            </Button>
          )}</Each>
        </View>}
        <View style={{ flex: 1, minHeight: 0 }} onTouchStartCapture={startSwipe} onTouchEndCapture={endSwipe}
          onTouchCancelCapture={() => { swipe = undefined; }}>
          {embedded() ? props.content() : <>
            {!search() && props.session.hasChannelBack() && <View style={{ flexDirection: "row", alignItems: "center", gap: 12,
              paddingHorizontal: inset, minHeight: 56 }}>
              <BackButton run={props.back} />
              <Text style={{ color: color.text, flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 20 }}>
                {isRanking() ? "排行榜" : isWeekly() ? props.session.weeklyInfo().name || "每周必看" : "入站必刷"}
              </Text>
            </View>}
            {isWeekly() && props.session.issues().length > 0 && (
              <WeeklyPicker session={props.session} />
            )}
            {active().list.retaining() && !!props.session.error() && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: inset, paddingVertical: 4 }}>
                <Text style={{ flex: 1, minWidth: 0, numberOfLines: 2, color: color.secondary }}>{props.session.error()}</Text>
                <Action compact quiet="accent" label="重试" run={props.session.loadMore} />
              </View>
            )}
            <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
              {isRanking() && <RankingTabs selected={category()} select={selectCategory} />}
              <Each of={width() > 0 ? [active()] : []}>
                {(panel) => <Results openMatch={props.openMatch} session={props.session} more={props.more} panel={panel()}
                  width={width() - (isRanking() ? rankingRailWidth : 0)} inset={inset}
                  preferences={props.preferences} preview={props.preview}
                  height={props.desktop ? height() - 46 : 0}
                  open={props.open} openCreator={props.openCreator} />}
              </Each>
            </View>
          </>}
        </View>
      </>}
    </View>
  );
}
