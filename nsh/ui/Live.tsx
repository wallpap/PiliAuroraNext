import { Canvas, cleanup, host, Image, type InputRef, List, type ListRef, reduceMotion, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { catalogGap, catalogGrid } from "./CatalogGrid";
import { LibraryTool } from "./LibraryRow";
import { Surface } from "./Paint";
import { HomeIcon, LineIcon } from "./HomeIcon";
import { UserAvatar } from "./UserAvatar";
import type { Preview } from "./Gallery";
import { toolStyle } from "./HomeNavigation";
import { cancelTabSwipe } from "./TabSwipe";
import { ControlShade } from "./PlayerControls";
import { Action, color, Tab, showScrollbars } from "./Controls";
import { createRouteList, listViewport, paginationActive } from "./FilteredList";
import { LibraryFooter } from "./LibraryControls";
import { compactCount } from "./VideoRow";
import { createLiveBlocks, LiveBlocks } from "./LiveBlocks";
import { createLiveDraft, LiveComposer } from "./LiveComposer";

type Room = { id: string; title: string; author?: string; cover: string | null;
  area?: string | null; watched?: string | null; mid?: string; streaming?: boolean; fans?: number | null;
  avatar?: string | null; systemCover?: string | null };
type Message = { user: string; message: string; uid?: string | null; emote?: string };
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : "请求失败，请重试";

type Area = { id: number; parentId: number; name: string };
type Group = { name: string; areas: Array<Area & { pic?: string | null }> };
type SortTag = { name: string; sortType: string | null };
type Query = { action: "liveRooms"; page: number; channel?: boolean; area?: Omit<Area, "name"> & { sortType?: string | null } }
  | { action: "followedLiveRooms"; page: number; roleRevision: number };
type Read = (query: Query) => Promise<{ items: Room[]; hasMore: boolean; itemCount?: number | null;
  areas?: Area[]; tags?: SortTag[] }>;

function searchResults(keyword: string, privateRevision?: number) {
  const results = (kind: "live" | "liveUser") => createRouteList<Room>(room => room.id, async page => {
    const result = await host.call<{ items: Room[]; hasMore: boolean; numResults?: number }>("vod.query", {
      action: "search", keyword, target: { kind }, page, ...(privateRevision === undefined ? {} : { privateRevision }),
    });
    return { ...result, itemCount: result.numResults };
  });
  const rooms = results("live");
  const users = results("liveUser");
  return { rooms, users, keyword, dispose() { rooms.dispose(); users.dispose(); } };
}

function roomFeed(read: Read, channel: boolean) {
  const areas = signal<Area[]>([]);
  const area = signal<Area>();
  const tags = signal<SortTag[]>([]);
  const sort = signal<string | null>();
  let generation = 0;
  const rooms = createRouteList<Room>((room) => room.id, (page) => {
    if (!channel) return read({ action: "liveRooms", page });
    const owner = generation;
    const selected = area();
    const filter = selected && { id: selected.id, parentId: selected.parentId, sortType: sort() };
    return read({ action: "liveRooms", page, channel, area: filter }).then(result => {
      if (owner === generation && page === 1) {
        if (selected) tags.set(result.tags ?? []);
        else areas.set(result.areas ?? []);
      }
      return result;
    });
  });
  const reload = () => {
    ++generation;
    rooms.reload();
  };
  return {
    rooms, areas, area, tags, sort, reload,
    chooseArea(value?: Area) {
      area.set(value);
      sort.set(undefined);
      tags.set([]);
      reload();
    },
    chooseSort(value: string | null) { sort.set(value); reload(); },
    dispose() { ++generation; rooms.dispose(); },
  };
}

export function createLiveSession(revision?: number, read: Read = (query) => host.call("vod.query", query),
  privateRevision: () => number | undefined = () => undefined, channel = false) {
  const main = signal(revision);
  const input = signal("");
  const firstFrame = signal(false);
  const home = roomFeed(read, channel);
  const recommendations = home.rooms;
  const directory = createRouteList<Group>(item => item.name, () => host.call("vod.query", { action: "liveAreas" }));
  const group = signal(0);
  const browsing = signal(false);
  const detail = signal<ReturnType<typeof roomFeed>>();
  const inDirectory = () => browsing() && !detail();
  const followed = createRouteList<Room>((room) => room.id, (page) =>
    read({ action: "followedLiveRooms", roleRevision: main()!, page }));
  const active = signal(recommendations);
  const search = signal<ReturnType<typeof searchResults> | null>(null);
  const users = () => active() === search()?.users;
  let preferUsers = false;
  let feed = recommendations;
  let visible = false;
  const setVisible = (value: boolean) => {
    visible = value;
    directory.setVisible(value && inDirectory());
    active().setVisible(value && !inDirectory());
    if (channel && active() !== followed) followed.setVisible(value && !browsing() && main() !== undefined);
  };
  const show = (next: typeof recommendations) => {
    if (next === active()) return;
    active().setVisible(false);
    active.set(next);
    setVisible(visible);
  };
  const select = (mine: boolean) => {
    feed = mine && main() !== undefined ? followed : recommendations;
    if (!search()) show(feed);
  };
  const submit = (keyword: string) => {
    const next = searchResults(keyword, privateRevision());
    search()?.dispose();
    search.set(next);
    show(preferUsers ? next.users : next.rooms);
  };
  const edit = (value: string) => {
    input.set(value);
    if (!value.trim()) preferUsers = false;
    if (!search()) return;
    search()!.dispose();
    search.set(null);
    show(feed);
  };
  const offsets = new WeakMap<object, number>();
  const groupPositions = new WeakMap<Group, number>();
  let rows: ListRef | undefined;
  const scrollToTop = () => rows?.scrollToOffset({ offset: 0, animated: !reduceMotion() });
  const closeDetail = () => {
    detail()?.dispose();
    detail.set(undefined);
    show(recommendations);
  };
  const back = () => {
    if (search()) edit("");
    else if (detail()) closeDetail();
    else if (browsing()) {
      browsing.set(false);
      setVisible(visible);
    } else if (channel && active() === followed) select(false);
    else if (channel && home.area()) home.chooseArea();
    else return false;
    return true;
  };
  const refresh = () => {
    if (inDirectory()) {
      group.set(0);
      return directory.reload();
    }
    if (active().list.loading()) return;
    if (detail()) return detail()!.reload();
    if (active() !== recommendations) return active().reload();
    home.reload();
    if (channel) followed.reload();
  };
  return {
    mode: "live" as const, input, active, select, setVisible, search, users, submit, edit,
    home, firstFrame, followed, offsets, scrollToTop, refresh, directory, detail, group, groupPositions, inDirectory, back,
    showDirectory() {
      browsing.set(true);
      setVisible(visible);
    },
    showArea(area: Area) {
      const selected = directory.list.items()[group()];
      if (!inDirectory() || !selected?.areas.includes(area)) return;
      const next = roomFeed(read, true);
      next.areas.set(selected.areas);
      next.chooseArea(area);
      detail.set(next);
      show(next.rooms);
    },
    bindList(node: ListRef) {
      rows = node;
      return () => { if (rows === node) rows = undefined; };
    },
    topOrRefresh() {
      if (inDirectory()) {
        const selected = directory.list.items()[group()];
        if (selected && groupPositions.get(selected)) scrollToTop();
        else if (!directory.list.loading()) refresh();
        return;
      }
      const position = active().list.position();
      if (position.firstVisible || offsets.get(position)) scrollToTop();
      else refresh();
    },
    selectSearch(anchors: boolean) {
      const results = search();
      if (!results) return;
      preferUsers = anchors;
      show(anchors ? results.users : results.rooms);
    },
    signedIn: () => main() !== undefined, following: () => active() === followed,
    hasBack: () => !!search() || channel && (browsing() || active() === followed || !!home.area()),
    reload() {
      if (detail()) closeDetail();
      group.set(0);
      directory.reload();
      home.areas.set([]);
      home.chooseArea();
      if (search()) submit(search()!.keyword);
    },
    followingChanged: followed.reload,
    mainChanged(value: number | undefined) {
      if (value === undefined) followed.setVisible(false);
      main.set(value);
      followed.reload();
      if (value === undefined && feed === followed) select(false);
      if (channel) followed.setVisible(visible && !browsing() && value !== undefined);
    },
    dispose() {
      home.dispose();
      detail()?.dispose();
      directory.dispose();
      followed.dispose();
      search()?.dispose();
      rows = undefined;
    },
  };
}

type LiveProps = { session: ReturnType<typeof createLiveSession>; open: (address: string) => void;
  embedded?: boolean; openSearch?: () => void; preview?: Preview;
  openCreator: (mid: string) => void };

export function LiveRooms(props: LiveProps) {
  const { input, active, select, signedIn, following, setVisible, search, selectSearch, users, submit, edit } = props.session;
  const list = () => active().list;
  const count = (results: ReturnType<typeof list>) => {
    const total = results.itemCount();
    if (total == null || !results.items().length && (results.loading() || results.error())) return "";
    return " " + compactCount(total);
  };
  let field: InputRef | undefined;
  let results: ListRef | undefined;
  const bind = (node: ListRef) => { results = node; };
  const choose = (anchors: boolean) => {
    if (users() !== anchors) selectSearch(anchors);
    else if (list().items().length) results?.scrollToOffset({ offset: 0, animated: !reduceMotion() });
  };
  const width = signal(0);
  const error = signal("");
  setVisible(true);
  cleanup(() => setVisible(false));
  if (props.embedded) return (
    <View style={{ flex: 1 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      {props.session.inDirectory() && <LiveDirectory session={props.session} width={width()} />}
      <Each of={width() > 0 && !props.session.inDirectory() ? [list().position()] : []}>
        {() => <ChannelGrid {...props} width={width()} />}
      </Each>
    </View>
  );
  const direct = (value: string) => /^(?:\d+$|live\d+$|https?:\/\/)/.test(value);
  const open = (text: string) => {
    const value = text.trim();
    if (text !== input()) edit(text);
    if (!value) return;
    if (!direct(value)) {
      field?.blur();
      return submit(value);
    }
    if (value.startsWith("http")) return props.open(value);
    const id = value.replace(/^(?:live)?0*/, "");
    if (!id || id.length > 19 || (id.length === 19 && id > "9223372036854775807")) {
      error.set("请输入有效的直播间号");
      return;
    }
    props.open("live" + id);
  };

  return (
    <View style={{ flex: 1, paddingHorizontal: 12, paddingVertical: 8, gap: 6 }}>
      <View style={{ flexDirection: "row", gap: 8 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" }}>
          <Surface kind="field" />
          <Input ref={node => { field = node; }} accessibilityLabel="直播间链接或房间号"
            placeholder={width() < 400 ? "搜索房间或主播" : "搜索房间或主播，或输入房间号"} returnKeyType="search"
            value={input()} onChange={({ value }) => { error.set(""); edit(value); }} onSubmit={({ text }) => open(text)}
            style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 14, color: color.text, placeholderColor: color.secondary,
              borderRadius: 22, backgroundColor: "transparent" }} />
          {!!input() && <Button accessibilityLabel="清空" style={toolStyle} onPress={() => {
            error.set("");
            edit("");
            field?.focus();
          }}><HomeIcon name="clear" /></Button>}
        </View>
        {direct(input().trim()) ? <Action label="打开直播间" primary run={() => open(input())} />
          : <LibraryTool name="search" label="搜索" disabled={!input().trim()} run={() => open(input())} />}
      </View>
      {!!error() && <Text style={{ color: color.secondary }}>{error()}</Text>}
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {search() ? <>
          <Tab label="正在直播" caption={"正在直播" + count(search()!.rooms.list)}
            selected={!users()} run={() => choose(false)} />
          <Tab label="主播" caption={"主播" + count(search()!.users.list)}
            selected={users()} run={() => choose(true)} />
        </> : <>
          <Tab label={following() ? "返回推荐" : "推荐直播"} caption="推荐" selected={!following()} run={() => select(false)} />
          {signedIn() && <Tab label="关注直播" selected={following()} run={() => select(true)} />}
        </>}
        <View style={{ flex: 1, minWidth: 0, alignItems: "flex-end" }}>
          {following() && !list().loading() && !list().error() && list().itemCount() !== null && (
            <Text style={{ color: color.secondary, fontSize: 12, numberOfLines: 1 }}>{`${list().itemCount()} 人正在直播`}</Text>
          )}
        </View>
        <LibraryTool name="refresh" label={search() ? "刷新搜索" : following() ? "刷新关注" : "刷新推荐"}
          disabled={list().loading()} run={() => active().reload()} />
      </View>
      <Each of={width() > 0 && list().items().length ? [list().position()] : []}>
        {() => users() ? <AnchorList {...props} bind={bind} width={width()} /> : <RoomGrid {...props} bind={bind} width={width()} />}
      </Each>
      <View style={{ flex: list().items().length ? undefined : 1, justifyContent: "center", gap: 8 }}>
        <LibraryFooter list={list()} centerEmpty
          empty={search() ? users() ? "未找到主播" : "未找到直播间" : following() ? "关注的主播暂未开播" : "暂无推荐直播间"}
          loading={search() ? "正在搜索…" : following() ? "正在加载关注直播…" : "正在加载直播推荐…"} />
      </View>
    </View>
  );
}

type LiveListProps = LiveProps & { width: number; bind: (node: ListRef) => void };

function ChannelChip(props: { name: string; label?: string; selected: boolean; run: () => void; small?: boolean }) {
  return <Button accessibilityLabel={props.label ?? props.name} selected={props.selected} onPress={props.run}
    style={{ borderRadius: 12, paddingHorizontal: 8, paddingVertical: 5,
      backgroundColor: props.selected ? color.secondaryContainer : "transparent" }}
    hoverStyle={{ backgroundColor: color.surfaceContainerHigh }} focusVisibleStyle={{ backgroundColor: color.divider }}>
    <Text style={{ color: props.selected ? color.onSecondaryContainer : color.text, numberOfLines: 1,
      fontSize: props.small ? 13 : 14, lineHeight: props.small ? 13 : 14 }}>{props.name}</Text>
  </Button>;
}

function FollowPreview(props: LiveProps) {
  const { followed, select } = props.session;
  const { list } = followed;
  const count = () => list.loading() || list.error() ? null : list.itemCount();
  return <View>
    <Button accessibilityLabel="关注直播" onPress={() => select(true)}
      style={{ flexDirection: "row", alignItems: "center", height: 32, gap: 4, marginBottom: 8 }}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
      <Text style={{ color: color.text, fontSize: 14 }}>我的关注</Text>
      {count() != null && <>
        <Text style={{ color: color.primary, fontSize: 13 }}>{count()}</Text>
        <Text style={{ color: color.outline, fontSize: 13 }}>人正在直播</Text>
      </>}
      <View style={{ flex: 1 }} />
      <Text style={{ color: color.outline, fontSize: 13 }}>更多</Text>
      <LineIcon path="M9 6L15 12L9 18" stroke={color.outline} size={16} />
    </Button>
    {!!list.items().length && <Scroll scrollbar={showScrollbars} horizontal style={{ height: 80, flexGrow: 0 }}>
      <Each of={list.items().slice(0, 9)}>{room => {
        const creator = () => { if (room().mid) props.openCreator(room().mid!); };
        return <View role="button" focusable accessibilityLabel={"观看" + (room().author || room().title) + "的直播"}
          onPress={() => props.open("live" + room().id)} onLongPress={creator} onContextMenu={creator}
          style={{ width: 65, marginRight: 5, gap: 6, alignItems: "center" }} activeStyle={{ opacity: 0.7 }}
          focusVisibleStyle={{ backgroundColor: color.surface }}>
          <View style={{ borderWidth: 1.5, borderColor: color.primary, padding: 2, borderRadius: 26 }}>
            <UserAvatar size={45} src={room().avatar} />
          </View>
          <Text style={{ color: color.text, fontSize: 12, numberOfLines: 1, maxWidth: 65 }}>{room().author || room().title}</Text>
        </View>;
      }}</Each>
    </Scroll>}
  </View>;
}

function LiveDirectory(props: Pick<LiveProps, "session"> & { width: number }) {
  const { directory, group, back, refresh, showArea } = props.session;
  const { list } = directory;
  const current = () => list.items()[group()];
  const columns = () => Math.max(1, Math.ceil(props.width / 110));
  return <View style={{ flex: 1 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8 }}>
      <Action label="返回直播" quiet testID="vod-back" run={back} />
      <Text style={{ flex: 1, color: color.text, fontSize: 16, fontWeight: "600" }}>全部标签</Text>
      <LibraryTool name="refresh" label="刷新分区目录" disabled={list.loading()} run={refresh} />
    </View>
    <View onTouchStartCapture={cancelTabSwipe}>
      <Scroll scrollbar={showScrollbars} horizontal style={{ height: 44, flexGrow: 0 }}>
        <Each of={list.items()}>{(item, index) => <Tab label={item().name} selected={index() === group()}
          run={() => group.set(index())} />}</Each>
      </Scroll>
    </View>
    <Each of={current() ? [current()] : []}>{item => {
      const owner = item();
      let release: (() => void) | undefined;
      cleanup(() => release?.());
      return <List scrollbar={showScrollbars} each={owner.areas} numColumns={columns()} estimatedItemSize={80}
        ref={node => { release = props.session.bindList(node); }}
        initialScrollIndex={props.session.groupPositions.get(owner)}
        onViewableItemsChange={({ viewableItems }) => {
          if (viewableItems.length) props.session.groupPositions.set(owner, viewableItems[0].index);
        }}
        keyExtractor={area => area.parentId + ":" + area.id} style={{ flex: 1 }}
        contentStyle={{ gap: 10, paddingTop: 12, paddingBottom: 100 }} onRefresh={refresh}>
        {area => <Button accessibilityLabel={area().name} onPress={() => showArea(area())}
          style={{ height: 80, gap: 4, alignItems: "center", justifyContent: "center", borderRadius: 12 }}
          hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.secondaryContainer }}>
          {area().pic && <Image src={area().pic!} style={{ width: 45, height: 45, objectFit: "contain" }} />}
          <Text style={{ fontSize: 12, color: color.text, numberOfLines: 1 }}>{area().name}</Text>
        </Button>}
      </List>;
    }}</Each>
    <LibraryFooter list={list} centerEmpty empty="暂无直播分区" refreshEmpty={refresh} />
  </View>;
}

function ChannelHeader(props: LiveProps) {
  const { signedIn, firstFrame, active, refresh, detail, home } = props.session;
  const { area, areas, chooseArea, sort, tags, chooseSort } = detail() ?? home;
  const selected = (value: Area) => area()?.id === value.id && area()?.parentId === value.parentId;
  const selectedSort = () => sort() === undefined ? tags()[0]?.sortType : sort();
  return <View onTouchStartCapture={cancelTabSwipe}>
    {!detail() && signedIn() && <FollowPreview {...props} />}
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Scroll scrollbar={showScrollbars} horizontal style={{ flex: 1, minWidth: 0, height: 24 }} contentStyle={{ gap: 12, paddingRight: 8 }}>
        {!detail() && <ChannelChip name="推荐" label="推荐直播" selected={!area()} run={() => { if (area()) chooseArea(); }} />}
        <Each of={areas()}>{item => <ChannelChip name={item().name} selected={selected(item())}
          run={() => { if (!selected(item())) chooseArea(item()); }} />}</Each>
      </Scroll>
      {active().list.items().some(room => room.systemCover) &&
        <Button accessibilityLabel={firstFrame() ? "切换封面" : "切换首帧"} selected={firstFrame()}
          onPress={() => firstFrame.set(!firstFrame())} style={{ width: 26, height: 26, alignItems: "center", justifyContent: "center" }}>
          <LineIcon size={18} stroke={color.secondary} path={firstFrame() ? "M3 3H21V21H3Z M9 17V7H16 M9 12H14"
            : "M3 3H21V21H3Z M3 18L9 12 12 15 16 11 21 16 M9 8a1 1 0 1 1-2 0a1 1 0 1 1 2 0"} />
        </Button>}
      {props.openSearch && <LibraryTool name="search" label="直播搜索" run={props.openSearch} />}
      {!detail() && <Button accessibilityLabel="全部标签" onPress={props.session.showDirectory}
        style={{ width: 26, height: 26, alignItems: "center", justifyContent: "center" }}>
        <LineIcon size={16} stroke={color.secondary} path="M3 3H10V10H3Z M3 14H10V21H3Z M14 14H21V21H14Z M17.5 2L22 6.5 17.5 11 13 6.5Z" />
      </Button>}
      <LibraryTool name="refresh" label="刷新推荐" disabled={active().list.loading()} run={refresh} />
    </View>
    {!!tags().length && <Scroll scrollbar={showScrollbars} horizontal style={{ height: 23, flexGrow: 0 }} contentStyle={{ gap: 12 }}>
      <Each of={tags()}>{tag => <ChannelChip small name={tag().name} selected={selectedSort() === tag().sortType}
        run={() => { if (selectedSort() !== tag().sortType) chooseSort(tag().sortType); }} />}</Each>
    </Scroll>}
  </View>;
}

function ChannelGrid(props: LiveProps & { width: number }) {
  const { session } = props;
  const { list } = session.active();
  const following = session.following();
  const gap = 8;
  const width = () => props.width - 24;
  const columns = () => Math.max(1, Math.ceil((width() - gap) / (240 + gap)));
  const height = () => ((width() + gap) / columns() - gap) / 1.6 + 90;
  const viewport = listViewport(list, columns);
  const position = list.position();
  let restore = session.offsets.get(position);
  let rows: ListRef | undefined;
  let release: (() => void) | undefined;
  cleanup(() => release?.());
  return <View style={{ flex: 1 }}>
    {session.detail() && <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8 }}>
      <Action label="返回全部标签" quiet testID="vod-back" run={session.back} />
      <Text style={{ color: color.text, fontSize: 16, fontWeight: "600" }}>{session.detail()?.area()?.name}</Text>
    </View>}
    {following && <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 12 }}>
      <Tab label="返回推荐" caption="推荐" selected={false} run={() => session.select(false)} />
      <Tab label="关注直播" selected run={session.scrollToTop} />
      <View style={{ flex: 1, minWidth: 0, alignItems: "flex-end" }}>
        {!list.loading() && !list.error() && list.itemCount() != null &&
          <Text style={{ color: color.outline, fontSize: 12, numberOfLines: 1 }}>{list.itemCount() + " 人正在直播"}</Text>}
      </View>
      <LibraryTool name="refresh" label="刷新关注" disabled={list.loading()} run={session.refresh} />
    </View>}
    <List {...viewport} ref={node => { rows = node; release = session.bindList(node); }}
      initialScrollIndex={viewport.initialScrollIndex || undefined}
      onLayout={() => {
        if (restore && rows) {
          rows.scrollToOffset({ offset: restore, animated: false });
          restore = undefined;
        }
      }}
      onScroll={({ offset }) => session.offsets.set(position, Math.max(0, offset.y))}
      header={!following && <ChannelHeader {...props} />}
      footer={<LibraryFooter list={list} empty={following ? "关注的主播暂未开播" : session.detail() || session.home.area() ? "分区暂无直播" : "暂无推荐直播间"}
        loading={following ? "正在加载关注直播…" : "正在加载直播推荐…"} />}
      onRefresh={session.refresh} refreshing={list.loading() && !list.items().length}
      each={list.items()} keyExtractor={room => room.id} numColumns={columns()} estimatedItemSize={height()}
      style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 100, gap }}>
      {room => {
        const cover = () => session.firstFrame() ? room().systemCover || room().cover : room().cover;
        const preview = () => { if (cover()) props.preview?.([cover()!], 0); };
        return <View role="button" focusable accessibilityLabel={room().title}
          accessibilityDescription={[room().author, room().area, room().watched].filter(Boolean).join("，")}
          onPress={() => props.open("live" + room().id)} onLongPress={preview} onContextMenu={preview}
          style={{ width: "100%", minWidth: 0, overflow: "hidden", borderRadius: 12, backgroundColor: color.cardBase }}
          hoverStyle={{ backgroundColor: color.surfaceContainerHigh }} focusVisibleStyle={{ backgroundColor: color.secondaryContainer }}
          activeStyle={{ opacity: 0.75 }}>
          <View style={{ width: "100%", aspectRatio: 1.6, backgroundColor: color.surfaceContainerHighest }}>
            {cover() && <Image src={cover()!} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
            {(!!room().area || !!room().watched) && <View style={{ position: "absolute", bottom: 0, left: 0, right: 0,
              height: 50, paddingTop: 26, paddingHorizontal: 10, flexDirection: "row", gap: 4, alignItems: "center" }}>
              <Canvas accessible={false} style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" }}
                draw={(cx, { width, height }) => {
                  const shade = cx.createLinearGradient(0, 0, 0, height);
                  shade.addColorStop(0, "#00000000");
                  shade.addColorStop(1, "#0000008a");
                  cx.fillStyle = shade;
                  cx.fillRect(0, 0, width, height);
                }} />
              <Text style={{ flex: 1, minWidth: 0, color: "#ffffff", fontSize: 11, numberOfLines: 1 }}>{room().area ?? ""}</Text>
              {!!room().watched && <Text style={{ maxWidth: "65%", color: "#ffffff", fontSize: 11, numberOfLines: 1 }}>{room().watched}</Text>}
            </View>}
          </View>
          <View style={{ height: 90, paddingHorizontal: 5, paddingTop: 8, paddingBottom: 4, justifyContent: "space-between" }}>
            <Text style={{ color: color.text, fontSize: 14, lineHeight: 20, numberOfLines: 2 }}>{room().title}</Text>
            <Text style={{ color: color.outline, fontSize: 12, numberOfLines: 1 }}>{room().author}</Text>
          </View>
        </View>;
      }}
    </List>
  </View>;
}

function AnchorList(props: LiveListProps) {
  const { list } = props.session.active();
  const columns = () => Math.max(1, Math.floor(props.width / 300));
  const viewport = listViewport(list, columns);
  return (
    <List ref={props.bind} {...viewport} each={list.items()} keyExtractor={room => room.id} estimatedItemSize={60}
      numColumns={columns()} style={{ flex: 1 }}>
      {room => (
        <View style={{ height: 60, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Button accessibilityLabel={room().title + "的空间"} onPress={() => props.openCreator(room().mid!)}
            style={{ width: 44, height: 44, borderRadius: 22, overflow: "hidden", backgroundColor: color.surface }}>
            {room().cover ? <Image src={room().cover!} style={{ width: 44, height: 44 }} />
              : <Text style={{ textAlign: "center", lineHeight: 44, color: color.secondary }}>空间</Text>}
          </Button>
          <Button accessibilityLabel={room().title + "的直播间"} onPress={() => props.open("live" + room().id)}
            style={{ flex: 1, minWidth: 0, height: 60, justifyContent: "center", gap: 2, borderRadius: 10 }}
            hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ flexShrink: 1, color: color.text, fontSize: 14, numberOfLines: 1 }}>{room().title}</Text>
              {room().streaming && <Text style={{ color: color.accent, fontSize: 12 }}>直播中</Text>}
            </View>
            <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1 }}>
              {[room().area && "分区: " + room().area, room().fans != null && "关注数: " + compactCount(room().fans!)]
                .filter(Boolean).join("    ")}
            </Text>
          </Button>
        </View>
      )}
    </List>
  );
}

function RoomGrid(props: LiveListProps) {
  const { list } = props.session.active();
  const searching = !!props.session.search();
  const byline = (room: Room) => searching ? room.author || room.area : room.area;
  const { columns, estimatedHeight } = catalogGrid(() => props.width, 142, 16 / 9, searching ? 52 : 70);
  const viewport = listViewport(list, columns);
  return (
    <List ref={props.bind} {...viewport} each={list.items()} keyExtractor={(room) => room.id} estimatedItemSize={estimatedHeight()}
      numColumns={columns()} style={{ flex: 1 }} contentStyle={{ gap: catalogGap }}>
      {(room) => (
        <Button accessibilityLabel={room().title} onPress={() => props.open(`live${room().id}`)}
          accessibilityDescription={[room().author, room().area, room().watched].filter(Boolean).join("，")}
          style={{ width: "100%", minWidth: 0, overflow: "hidden", borderRadius: 12,
            backgroundColor: color.surface, borderWidth: 1, borderColor: "transparent" }}
          hoverStyle={{ borderColor: color.secondary }} focusVisibleStyle={{ borderColor: color.accent }}
          activeStyle={{ opacity: 0.75 }}>
          <View style={{ width: "100%", aspectRatio: 16 / 9, backgroundColor: color.divider }}>
            {room().cover && <Image src={room().cover!} style={{ width: "100%", height: "100%" }} />}
            {(!!byline(room()) || !!room().watched) && (
              <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, paddingHorizontal: 8,
                flexDirection: "row", gap: 4, alignItems: "center", height: 24 }}>
                <ControlShade />
                <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 11, color: "#ffffff" }}>
                  {byline(room()) ?? ""}
                </Text>
                {!!room().watched && <Text style={{ maxWidth: "65%", numberOfLines: 1, color: "#ffffff", fontSize: 11 }}>
                  {room().watched}
                </Text>}
              </View>
            )}
          </View>
          <View style={{ padding: 6, gap: 2 }}>
            <Text style={{ color: color.text, fontSize: 14, lineHeight: 19, height: 38,
              fontWeight: "500", numberOfLines: 2 }}>{room().title}</Text>
            {!searching && <Text style={{ color: color.secondary, fontSize: 12, lineHeight: 16, numberOfLines: 1 }}>{room().author}</Text>}
          </View>
        </Button>
      )}
    </List>
  );
}

export function LivePanel(props: {
  revision?: number;
  room: { id: string; status: number | null }; expanded: boolean; visible: boolean; toggle: () => void;
}) {
  const status = () => props.room.status === 1 ? "直播中" : props.room.status === 2 ? "轮播中"
    : props.room.status === 0 ? "未开播" : "";
  return (
    <View style={{ width: "100%", gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {!!status() && <Text style={{ fontSize: 12, lineHeight: 22, color: props.room.status === 1 ? color.accent : color.secondary,
          backgroundColor: color.surface, borderRadius: 6, paddingHorizontal: 6 }}>{status()}</Text>}
        <Text style={{ flex: 1, minWidth: 0, color: color.secondary, fontSize: 13, numberOfLines: 1 }}>
          {`房间号 ${props.room.id}`}
        </Text>
        <Action label={props.expanded ? "收起近期弹幕" : "近期弹幕"} selected={props.expanded} run={props.toggle} />
      </View>
      <Each of={[props.room.id + ":" + props.revision]} key={owner => owner}>
        {() => {
          const draft = createLiveDraft();
          const room = props.room.id;
          const revision = props.revision;
          return <Each of={props.expanded && props.visible && paginationActive() ? [room] : []}>
            {() => <RecentLiveChat room={room} revision={revision} draft={draft} />}
          </Each>;
        }}
      </Each>
    </View>
  );
}

function RecentLiveChat(props: { room: string; revision?: number; draft: ReturnType<typeof createLiveDraft> }) {
  const room = props.room;
  const blocks = createLiveBlocks(room, props.revision);
  const messages = signal<Message[]>([]);
  const visible = () => messages().filter(item => !blocks.blocked(item.message, item.uid));
  const error = signal("");
  const busy = signal(false);
  let active = true;
  let refreshPending = false;
  let next: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    active = false;
    clearTimeout(next);
  });
  const load = async () => {
    if (!active || busy()) return;
    clearTimeout(next);
    busy.set(true);
    try {
      const result = await host.call<Message[]>("vod.query", { action: "liveChat", room });
      if (active) {
        messages.set(result);
        error.set("");
      }
    } catch (failure) {
      if (active) error.set(errorText(failure));
    } finally {
      if (active) {
        busy.set(false);
        next = setTimeout(() => void load(), refreshPending ? 0 : 12000);
        refreshPending = false;
      }
    }
  };
  void load();
  return (
    <View style={{ gap: 6, backgroundColor: color.surface, borderRadius: 14, padding: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: color.secondary, fontSize: 13 }}>近期弹幕 · 每 12 秒更新</Text>
        <LibraryTool name="refresh" label="刷新近期弹幕" disabled={busy()} run={() => void load()} />
      </View>
      {props.revision !== undefined && <>
        <LiveComposer room={room} revision={props.revision} draft={props.draft} refresh={() => {
          if (busy()) refreshPending = true;
          else void load();
        }} />
        <LiveBlocks session={blocks} />
      </>}
      {!!error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {!visible().length && !error() && blocks.ready() && <Text style={{ color: color.secondary }}>
        {busy() ? "正在读取近期弹幕…" : "暂无近期弹幕"}
      </Text>}
      <Each of={visible()}>
        {(message) => (
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
            <Text style={{ maxWidth: "32%", color: color.accent, fontSize: 13, lineHeight: 21, numberOfLines: 1 }}>
              {message().user}
            </Text>
            {message().emote ? <Image src={message().emote!} accessibilityLabel={message().message}
              style={{ width: 48, height: 48 }} /> :
              <Text style={{ flex: 1, minWidth: 0, color: color.text, fontSize: 14, lineHeight: 21 }}>{message().message}</Text>}
          </View>
        )}
      </Each>
    </View>
  );
}
