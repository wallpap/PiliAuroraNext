import { cleanup, effect, host, List, signal, Text, View } from "nsh";
import { Action, color, dateLabel, Tab } from "./Controls";
import { archiveOrders } from "./CreatorArchive";
import { createWebPages, WebPageBar, type SpaceUpload } from "./CreatorWeb";
import { FolderSummary } from "./Favorites";
import { orders, type Folder } from "./FavoritesSession";
import { createRouteList, listViewport } from "./FilteredList";
import type { Preview } from "./Gallery";
import { LibraryFooter, LibrarySearch } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { listQueue, type OpenQueue } from "./PlaybackOrder";
import { Subscription, type SubscriptionChanged } from "./Subscription";
import { Cover, rowTitle, VideoRow, type Video } from "./VideoRow";

export type CreatorCollection = {
  kind: "season" | "series"; id: string; title: string;
  cover: string | null; count: number | null; published: number | null;
};

const key = (row: CreatorCollection) => row.kind + ":" + row.id;

export function createCreatorCollections(mid: string, revision?: number) {
  const directory = createRouteList<CreatorCollection>(key, (page) => host.call("vod.query", {
    action: "creatorCollections", mid, page, roleRevision: revision ?? null,
  }));
  cleanup(directory.dispose);
  return directory;
}

export function CreatorCollections(props: {
  directory: ReturnType<typeof createCreatorCollections>; width: number; preview: Preview;
  select: (collection: CreatorCollection) => void;
}) {
  const list = props.directory.list;
  const columns = () => props.width >= 660 ? 2 : 1;
  return <>
    <Each of={[list.position()]}>{() => {
      const viewport = listViewport(list, columns);
      return <List each={list.items()} keyExtractor={key} viewport="parent" numColumns={columns()}
        estimatedItemSize={101} contentStyle={{ columnGap: 16 }} onViewableItemsChange={viewport.onViewableItemsChange}>
        {(row) => {
          const kind = () => row().kind === "season" ? "合集" : "列表";
          const badge = () => row().count == null ? kind() : kind() + ": " + row().count;
          const preview = () => { if (row().cover) props.preview([row().cover!], 0); };
          return <View role="button" focusable accessibilityLabel={kind() + " · " + row().title}
            accessibilityDescription={badge()} onPress={() => props.select(row())}
            onLongPress={preview} onContextMenu={preview} activeStyle={{ opacity: 0.75 }}
            hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}
            style={{ height: 101, flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0,
              borderBottomWidth: 1, borderBottomColor: color.divider }}>
            <Cover video={row()} related badge={badge()} />
            <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
              <Text style={rowTitle()}>{row().title}</Text>
              {!!row().published && <Text style={{ color: color.secondary, fontSize: 12 }}>{dateLabel(row().published!)}</Text>}
            </View>
          </View>;
        }}
      </List>;
    }}</Each>
    <LibraryFooter list={list} empty="暂无合集或列表" />
  </>;
}

type Source = { collection: CreatorCollection } | { folder: Folder } | { uploads: string };

export function createCreatorPlaylist(mid: string, revision: number | undefined, source: Source) {
  const row = "collection" in source ? source.collection : "folder" in source ? source.folder
    : { kind: "uploads" as const, id: mid, title: source.uploads };
  const kind = row.kind ?? "folder";
  const order = signal<(typeof orders)[number][0]>("mtime");
  const folder = "folder" in source ? source.folder : undefined;
  const count = signal(folder?.count);
  const input = signal("");
  const keyword = signal("");
  const web = folder ? null : createWebPages(mid, revision, "collection" in source ? source.collection : undefined);
  type Page = { items: SpaceUpload[]; hasMore: boolean; total?: number };
  const feed = web ?? createRouteList<SpaceUpload>((video) => video.bvid, async (page): Promise<Page> => {
    const position = feed.list.position();
    const result = await host.call<Page>("vod.query", {
      action: "creatorFolderVideos", kind, id: row.id, page, roleRevision: revision ?? null,
      keyword: keyword(), order: order(),
    });
    if (page === 1 && result.total != null && feed.list.started() && position === feed.list.position()) count.set(result.total);
    return result;
  });
  const submit = (text: string) => {
    input.set(text.trim());
    keyword.set(text.trim());
    feed.reload();
  };
  return {
    feed, row, kind, revision, order, input, keyword, submit, web, folder, count,
    back() {
      if (web) return web.back();
      if (!keyword()) return false;
      submit("");
      return true;
    },
  };
}

export function CreatorPlaylist(props: {
  session: ReturnType<typeof createCreatorPlaylist>; hidden: boolean; openQueue: OpenQueue;
  open: (address: string) => void;
  subscriptionsChanged: SubscriptionChanged; openCreator: (mid: string) => void; ownFolder: boolean;
}) {
  const { feed, row, folder, kind, revision, web, order, input, keyword, submit } = props.session;
  const { list, reload } = feed;
  const representative = () => list.items().find((item) => !!item.aid);
  effect(() => feed.setVisible(!props.hidden));
  cleanup(feed.dispose);
  const sort = (value: boolean) => {
    if (!web || web.reverse() === value) return;
    web.reverse.set(value);
    reload();
  };
  const play = (video?: Video, playAll = false) => {
    if (video && kind === "uploads") return props.open(video.bvid);
    if (video) props.openQueue(video.bvid, listQueue(row.title, list, list.items, playAll));
  };
  const width = signal(0);
  const columns = () => width() >= 660 ? 2 : 1;
  return <View accessibilityElementsHidden={props.hidden} style={{ flex: 1, flexDirection: "column", display: props.hidden ? "none" : "flex",
    alignSelf: "center", width: "100%", maxWidth: 792, paddingHorizontal: 16, paddingBottom: 12, gap: 6 }}>
    {folder && <FolderSummary row={{ ...folder, count: props.session.count() ?? folder.count }} detail openCreator={props.openCreator} />}
    {kind === "folder" && <>
      <LibrarySearch label="搜索当前收藏夹" input={input} submit={submit} loading={list.loading()} reload={reload} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {orders.map(([value, label]) => <Tab label={label} selected={order() === value} run={() => {
          if (order() === value) return;
          order.set(value);
          reload();
        }} />)}
      </View>
    </>}
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      {web && kind === "uploads" && <Each of={archiveOrders}>{(item) =>
        <Tab label={item().label} compact={width() < 320} selected={web.order() === item().id} run={() => {
          if (web.order() === item().id) return;
          web.order.set(item().id);
          reload();
        }} />}
      </Each>}
      {web && kind !== "uploads" && <>
        <Tab label="默认" selected={!web.reverse()} run={() => sort(false)} />
        <Tab label="倒序" selected={web.reverse()} run={() => sort(true)} />
      </>}
      {!!keyword() && <Action compact label="清除搜索" run={() => submit("")} />}
      <View style={{ flex: 1 }} />
      {!props.hidden && revision !== undefined && kind === "folder" && !props.ownFolder &&
        <Subscription id={row.id} revision={revision} changed={props.subscriptionsChanged} target={{ kind: "folder", id: row.id }} />}
      <Each of={!props.hidden && revision !== undefined && kind === "season" && representative()
        ? [representative()!] : []} key={(video) => video.bvid}>
        {(video) => <Subscription id={row.id} revision={revision!} changed={props.subscriptionsChanged}
          target={{ kind: "season", aid: video().aid!, bvid: video().bvid }} />}
      </Each>
      {kind !== "uploads" && <Action quiet label={web && web.first() > 1 ? "连续播放" : "播放全部"}
        accessibilityLabel={web && web.first() > 1 ? "从第 " + web.first() + " 页连续播放" : undefined}
        disabled={!list.items().length} run={() => play(list.items()[0], true)} />}
      {kind !== "folder" && <LibraryTool name="refresh" label="刷新视频列表" disabled={list.loading()} run={reload} />}
    </View>
    {web && <WebPageBar pages={web} hidden={props.hidden} />}
    <Each of={list.items().length ? [list.position()] : []}>{() => {
      const viewport = listViewport(list, columns);
      return <List {...viewport} initialScrollIndex={viewport.initialScrollIndex || undefined}
        each={list.items()} keyExtractor={(video) => video.bvid} numColumns={columns()}
        onRefresh={reload} refreshing={list.loading()} estimatedItemSize={101} style={{ flex: 1 }} contentStyle={{ columnGap: 16 }}>
        {(video) => <VideoRow responsive video={video()} history={video().history} open={() => play(video())} />}
      </List>;
    }}</Each>
    <LibraryFooter list={list} centerEmpty empty={keyword() ? "没有找到可播放的条目" : "暂无视频"} />
  </View>;
}
