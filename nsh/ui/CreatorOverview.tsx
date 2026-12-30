import { cleanup, host, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { catalogGap, catalogGrid } from "./CatalogGrid";
import { Action, color, dateLabel, Loading } from "./Controls";
import { CreatorArticleCard, type CreatorArticle, type CreatorSeason } from "./CreatorListings";
import { RankingLink, type Ranking, type Supporters } from "./CreatorRankings";
import { FolderSummary } from "./Favorites";
import type { Folder } from "./FavoritesSession";
import { createRouteList, listViewport } from "./FilteredList";
import type { Preview } from "./Gallery";
import { LineIcon } from "./HomeIcon";
import { LibraryFooter } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { SeasonCard } from "./Seasons";
import { Cover, VideoStats } from "./VideoRow";

export type SpaceVideo = {
  address: string; title: string; cover: string | null; badge: string | null; duration: number | null;
  views: number | null; danmaku: number | null; published: number | null;
};
type Section<T> = { count: number | null; items: T[]; visible?: boolean };
export type RecentKind = "coins" | "likes";
type Overview = {
  upower?: Supporters | null; guards?: Supporters | null;
  filters: { value: string; label: string }[];
  videos: Section<SpaceVideo>; coins: Section<SpaceVideo>; likes: Section<SpaceVideo>;
  favorites: Section<Folder>; bangumi: Section<CreatorSeason>; articles: Section<CreatorArticle>;
};
const byAddress = (video: SpaceVideo) => video.address;
const recentTitles = { coins: "最近投币的视频", likes: "最近点赞的视频" };

export function createCreatorOverview(mid: string, revision?: number) {
  const target = { mid, roleRevision: revision ?? null };
  const data = signal<Overview>();
  const loading = signal(false);
  const error = signal("");
  let generation = 0;
  let dirty = true;
  let visible = false;
  const load = async () => {
    if (!visible || !dirty) return;
    const owner = ++generation;
    dirty = false;
    loading.set(true);
    error.set("");
    try {
      const result = await host.call<Overview>("vod.query", { action: "creatorOverview", ...target });
      if (owner === generation) data.set(result);
    } catch (failure) {
      if (owner === generation) error.set(failure instanceof Error ? failure.message : "空间主页加载失败");
    } finally {
      if (owner === generation) loading.set(false);
    }
  };
  const refresh = () => {
    ++generation;
    dirty = true;
    void load();
  };
  const feed = (kind: RecentKind) => createRouteList<SpaceVideo>(byAddress, (page) => host.call("vod.query", {
    action: "creatorListing", ...target, kind, page,
  }));
  const coins = feed("coins");
  const likes = feed("likes");
  cleanup(() => { ++generation; visible = false; coins.dispose(); likes.dispose(); });
  return {
    data, coins, likes, loading, error, refresh, refreshing: () => loading() && !!data(), label: "刷新空间主页",
    setVisible(value: boolean) { visible = value; void load(); },
  };
}

type Session = ReturnType<typeof createCreatorOverview>;
type GridProps = { width: number; preview: Preview; open: (address: string) => void };

function SpaceVideoCard(props: { item: SpaceVideo; preview: Preview; open: GridProps["open"]; details?: boolean }) {
  const preview = () => { if (props.item.cover) props.preview([props.item.cover], 0); };
  const date = () => props.item.published ? dateLabel(props.item.published) : "";
  return <View role="button" focusable accessibilityLabel={props.item.title}
    accessibilityDescription={[props.item.badge, props.item.views != null && props.item.views + " 次播放",
      props.item.danmaku != null && props.item.danmaku + " 条弹幕", date()].filter(Boolean).join("，")}
    onPress={() => props.open(props.item.address)} onLongPress={preview} onContextMenu={preview}
    hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}
    activeStyle={{ opacity: 0.75 }} style={{ minWidth: 0, backgroundColor: color.surface, borderRadius: 10, overflow: "hidden" }}>
    <Cover video={{ cover: props.item.cover, duration: props.item.duration ?? undefined }} />
    {!!props.item.badge && <Text style={{ position: "absolute", top: 6, right: 6, borderRadius: 5,
      color: color.background, backgroundColor: color.accent, fontSize: 11, paddingHorizontal: 5, lineHeight: 19 }}>{props.item.badge}</Text>}
    <View style={{ padding: 6, gap: 4 }}>
      <Text style={{ color: color.text, fontSize: 14, lineHeight: 20, height: 40, numberOfLines: 2 }}>{props.item.title}</Text>
      {props.details && <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <VideoStats views={props.item.views} danmaku={props.item.danmaku} />
        {!!date() && <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, textAlign: "right", color: color.secondary, fontSize: 11 }}>
          {date().slice(5)}
        </Text>}
      </View>}
    </View>
  </View>;
}

export function CreatorRecent(props: GridProps & { kind: RecentKind; session: Session; hidden: boolean }) {
  const { list, reload } = props.session[props.kind];
  const { columns, estimatedHeight } = catalogGrid(() => props.width, 138, 16 / 9, 71);
  return <View accessibilityElementsHidden={props.hidden} style={{ display: props.hidden ? "none" : "flex", flex: 1, flexDirection: "column",
    width: "100%", maxWidth: 792, alignSelf: "center", paddingHorizontal: 16, paddingBottom: 12, gap: 6 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Text style={{ flex: 1, color: color.secondary }}>{recentTitles[props.kind]}</Text>
      <LibraryTool name="refresh" label={"刷新" + recentTitles[props.kind]} disabled={list.loading()} run={reload} />
    </View>
    <Each of={props.width > 0 ? [list.position()] : []}>{() => {
      const viewport = listViewport(list, columns);
      return <List {...viewport} initialScrollIndex={viewport.initialScrollIndex || undefined}
        onRefresh={reload} refreshing={list.loading()} each={list.items()} keyExtractor={byAddress}
        numColumns={columns()} estimatedItemSize={estimatedHeight()} style={{ flex: 1 }} contentStyle={{ gap: catalogGap }}>
        {(item) => <SpaceVideoCard item={item()} open={props.open} preview={props.preview} details />}
      </List>;
    }}</Each>
    <LibraryFooter list={list} centerEmpty empty={"暂无" + recentTitles[props.kind]} />
  </View>;
}

function SectionHeader(props: { title: string; section: Section<unknown>; own: boolean; more: () => void }) {
  const visibility = () => props.own && props.section.visible != null ? (props.section.visible ? "公开" : "仅自己可见") : "";
  return <Button accessibilityLabel={"查看更多" + props.title} onPress={props.more}
    accessibilityDescription={[props.section.count, visibility()].filter((part) => part != null && part !== "").join("，")}
    style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 7, borderRadius: 8, paddingHorizontal: 4 }}
    hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
    <Text style={{ color: color.text, fontWeight: "600", fontSize: 15 }}>{props.title}</Text>
    {props.section.count != null && <Text style={{ color: color.secondary, fontSize: 13 }}>{String(props.section.count)}</Text>}
    {!!visibility() && <Text style={{ color: color.secondary, fontSize: 12 }}>{visibility()}</Text>}
    <View style={{ flex: 1 }} />
    <Text style={{ color: color.secondary, fontSize: 13 }}>更多</Text>
    <LineIcon path="M9 5L16 12 9 19" stroke={color.secondary} size={16} />
  </Button>;
}

export function CreatorOverview(props: GridProps & {
  session: Session; own: boolean; select: (id: string) => void; folder: (folder: Folder) => void;
  show: (section: "archive" | "favorites" | "bangumi" | "opus") => void;
  recent: (kind: RecentKind) => void;
  ranking: (kind: Ranking) => void;
}) {
  const { data, loading, error, refresh } = props.session;
  const videoGrid = catalogGrid(() => props.width, 138, 16 / 9, 52);
  const posterGrid = catalogGrid(() => props.width, 98, 3 / 4, 44);
  const wide = () => props.width >= 568;
  const empty = () => !data()?.upower && !data()?.guards &&
    ![data()?.videos, data()?.favorites, data()?.likes, data()?.coins, data()?.articles, data()?.bangumi]
    .some(section => section?.items.length);
  function Videos(section: { kind: "videos" | RecentKind }) {
    const kind = section.kind;
    const group = () => data()?.[kind];
    const limit = () => (wide() ? 4 : 2) * (kind === "videos" ? 2 : 1);
    return <>{!!group()?.items.length && <>
      <SectionHeader title={kind === "videos" ? "视频" : recentTitles[kind]} section={group()!} own={props.own}
        more={() => kind === "videos" ? props.show("archive") : props.recent(kind)} />
      <List viewport="parent" each={group()!.items.slice(0, limit())} keyExtractor={byAddress}
        numColumns={videoGrid.columns()} estimatedItemSize={videoGrid.estimatedHeight()} contentStyle={{ gap: catalogGap }}>
        {(item) => <SpaceVideoCard item={item()} preview={props.preview} open={props.open} />}
      </List>
    </>}</>;
  }
  return <>
    {!!error() && <>
      <Text style={{ color: color.secondary }}>{error()}</Text>
      <Action label="重试" run={refresh} />
    </>}
    {loading() && !data() && <Loading label="正在读取空间主页…" />}
    {data() && props.width > 0 && <>
      {!loading() && !error() && empty() && <Text style={{ color: color.secondary }}>空间主页暂无内容</Text>}
      {(!!data()!.upower || !!data()!.guards) && <View style={{ flexDirection: wide() ? "row" : "column", gap: 8 }}>
        {data()!.upower && <RankingLink kind="upower" summary={data()!.upower!} open={props.ranking} />}
        {data()!.guards && <RankingLink kind="guards" summary={data()!.guards!} open={props.ranking} />}
      </View>}
      <Videos kind="videos" />
      {!!data()!.favorites?.items.length && <>
        <SectionHeader title="收藏" section={data()!.favorites} own={props.own} more={() => props.show("favorites")} />
        <Each of={data()!.favorites.items}>{(folder) => {
          const preview = () => { if (folder().cover) props.preview([folder().cover!], 0); };
          return <View role="button" focusable accessibilityLabel={"收藏夹 · " + folder().title} onPress={() => props.folder(folder())}
            onLongPress={preview} onContextMenu={preview} hoverStyle={{ backgroundColor: color.surface }}
            focusVisibleStyle={{ backgroundColor: color.divider }} style={{ minHeight: 90, justifyContent: "center", borderRadius: 10 }}>
            <FolderSummary row={folder()} space />
          </View>;
        }}</Each>
      </>}
      <Videos kind="coins" />
      <Videos kind="likes" />
      {!!data()!.articles?.items.length && <>
        <SectionHeader title="图文" section={data()!.articles} own={props.own} more={() => props.show("opus")} />
        <CreatorArticleCard item={data()!.articles.items[0]} select={props.select} preview={props.preview} open={props.open} />
      </>}
      {!!data()!.bangumi?.items.length && <>
        <SectionHeader title="追番" section={data()!.bangumi} own={props.own} more={() => props.show("bangumi")} />
        <List viewport="parent" each={data()!.bangumi.items.slice(0, wide() ? 6 : 3)} keyExtractor={(item) => item.id}
          numColumns={posterGrid.columns()} estimatedItemSize={posterGrid.estimatedHeight()} contentStyle={{ gap: catalogGap }}>
          {(item) => <SeasonCard item={item()} open={props.open}
            preview={item().cover ? () => props.preview([item().cover!], 0) : undefined} />}
        </List>
      </>}
    </>}
  </>;
}
