import { cleanup, host, List, Text, View } from "nsh";
import { catalogGap, catalogGrid } from "./CatalogGrid";
import { color } from "./Controls";
import { createRouteList, listViewport } from "./FilteredList";
import type { Preview } from "./Gallery";
import { LibraryFooter } from "./LibraryControls";
import { SeasonCard } from "./Seasons";
import { Cover, rowTitle, Stat, VideoRow } from "./VideoRow";

export type CreatorSeason = { id: string; title: string; cover: string | null };
type CreatorCourse = CreatorSeason & { status: string | null; badge: string | null };
export type CreatorArticle = CreatorSeason & { opus: boolean; published: string | null; views: number | null; replies: number | null };

const articleKey = (item: CreatorArticle) => (item.opus ? "opus:" : "cv:") + item.id;

export function createCreatorListings(mid: string, revision?: number) {
  const query = { action: "creatorListing", mid, roleRevision: revision ?? null };
  const bangumi = createRouteList<CreatorSeason>((item) => item.id, (page) =>
    host.call("vod.query", { ...query, kind: "bangumi", page }));
  const articles = createRouteList<CreatorArticle>(articleKey, (page) =>
    host.call("vod.query", { ...query, kind: "article", page }));
  const courses = createRouteList<CreatorCourse>((item) => item.id, (page) =>
    host.call("vod.query", { ...query, kind: "course", page }));
  cleanup(bangumi.dispose);
  cleanup(articles.dispose);
  cleanup(courses.dispose);
  return { bangumi, articles, courses };
}

type Listings = ReturnType<typeof createCreatorListings>;
type ListingProps = { width: number; preview: Preview; open: (address: string) => void };

export function CreatorCourses(props: ListingProps & { feed: Listings["courses"] }) {
  const list = props.feed.list;
  const columns = () => props.width >= 660 ? 2 : 1;
  return <>
    <Each of={[list.position()]}>{() => {
      const viewport = listViewport(list, columns);
      return <List each={list.items()} keyExtractor={(item) => item.id} viewport="parent" numColumns={columns()}
        estimatedItemSize={101} contentStyle={{ columnGap: 16 }} onViewableItemsChange={viewport.onViewableItemsChange}>
        {(item) => <VideoRow responsive video={{ bvid: "pugvss" + item().id, title: item().title,
          cover: item().cover, author: item().status ?? "", badge: item().badge ?? undefined }}
          open={() => props.open("pugvss" + item().id)} />}
      </List>;
    }}</Each>
    <LibraryFooter list={list} empty="暂无课堂" />
  </>;
}

export function CreatorBangumi(props: ListingProps & { feed: Listings["bangumi"] }) {
  const list = props.feed.list;
  const { columns, estimatedHeight } = catalogGrid(() => props.width, 98, 3 / 4, 44);
  return <>
    <Each of={props.width > 0 ? [list.position()] : []}>{() => {
      const viewport = listViewport(list, columns);
      return <List each={list.items()} keyExtractor={(item) => item.id} viewport="parent" numColumns={columns()}
        estimatedItemSize={estimatedHeight()} contentStyle={{ gap: catalogGap }} onViewableItemsChange={viewport.onViewableItemsChange}>
        {(item) => <SeasonCard item={item()} open={props.open}
          preview={item().cover ? () => props.preview([item().cover!], 0) : undefined} />}
      </List>;
    }}</Each>
    <LibraryFooter list={list} empty="暂无追番" />
  </>;
}

const viewPath = "M2 12 Q12 -3 22 12 Q12 27 2 12 Z M12 9 C16 9 16 15 12 15 C8 15 8 9 12 9 Z";
const replyPath = "M3 4H21V17H14L10 21V17H3Z M7 9H17 M7 13H13";

export function CreatorArticles(props: ListingProps & { feed: Listings["articles"]; select: (id: string) => void }) {
  const list = props.feed.list;
  const columns = () => props.width >= 660 ? 2 : 1;
  return <>
    <Each of={[list.position()]}>{() => {
      const viewport = listViewport(list, columns);
      return <List each={list.items()} keyExtractor={articleKey} viewport="parent" numColumns={columns()}
        estimatedItemSize={110} contentStyle={{ columnGap: 16, rowGap: 2 }} onViewableItemsChange={viewport.onViewableItemsChange}>
        {(item) => <CreatorArticleCard item={item()} preview={props.preview} open={props.open} select={props.select} />}
      </List>;
    }}</Each>
    <LibraryFooter list={list} empty="暂无专栏" />
  </>;
}

export function CreatorArticleCard(props: {
  item: CreatorArticle; preview: Preview; open: (address: string) => void; select: (id: string) => void;
}) {
  const preview = () => { if (props.item.cover) props.preview([props.item.cover], 0); };
  return <View role="button" focusable accessibilityLabel={props.item.title}
    accessibilityDescription={[props.item.published, props.item.views != null && props.item.views + " 次阅读",
      props.item.replies != null && props.item.replies + " 条评论"].filter(Boolean).join("，")}
    onPress={() => props.item.opus ? props.select(props.item.id) : props.open("cv" + props.item.id)}
    onLongPress={preview} onContextMenu={preview} activeStyle={{ opacity: 0.75 }}
    hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
    style={{ height: 110, flexDirection: "row", alignItems: "flex-start", gap: 10, minWidth: 0, paddingVertical: 5 }}>
    {!!props.item.cover && <Cover video={props.item} related />}
    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
      {!!props.item.title && <Text style={rowTitle}>{props.item.title}</Text>}
      {!!props.item.published && <Text style={{ color: color.secondary, fontSize: 12, numberOfLines: 1 }}>{props.item.published}</Text>}
      <View style={{ flexDirection: "row", gap: 16 }}>
        {props.item.views != null && <Stat count={props.item.views} path={viewPath} />}
        {props.item.replies != null && <Stat count={props.item.replies} path={replyPath} />}
      </View>
    </View>
  </View>;
}
