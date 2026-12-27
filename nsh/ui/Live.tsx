import { cleanup, host, Image, type InputRef, List, type ListRef, reduceMotion, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { catalogGap, catalogGrid } from "./CatalogGrid";
import { LibraryTool } from "./LibraryRow";
import { Surface } from "./Paint";
import { HomeIcon } from "./HomeIcon";
import { toolStyle } from "./HomeNavigation";
import { ControlShade } from "./PlayerControls";
import { Action, color, Tab } from "./Controls";
import { createRouteList, listViewport } from "./FilteredList";
import { LibraryFooter } from "./LibraryControls";
import { compactCount } from "./VideoRow";

type Room = { id: string; title: string; author?: string; cover: string | null;
  area?: string | null; watched?: string | null; mid?: string; streaming?: boolean; fans?: number | null };
type Message = { user: string; message: string };
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : "请求失败，请重试";

type Query = { action: "liveRooms"; page: number } | { action: "followedLiveRooms"; page: number; roleRevision: number };
type Read = (query: Query) => Promise<{ items: Room[]; hasMore: boolean; itemCount?: number | null }>;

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

export function createLiveSession(revision?: number, read: Read = (query) => host.call("vod.query", query),
  privateRevision: () => number | undefined = () => undefined) {
  const main = signal(revision);
  const input = signal("");
  const recommendations = createRouteList<Room>((room) => room.id, (page) => read({ action: "liveRooms", page }));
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
    active().setVisible(value);
  };
  const show = (next: typeof recommendations) => {
    if (next === active()) return;
    active().setVisible(false);
    active.set(next);
    next.setVisible(visible);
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
  return {
    mode: "live" as const, input, active, select, setVisible, search, users, submit, edit,
    selectSearch(anchors: boolean) {
      const results = search();
      if (!results) return;
      preferUsers = anchors;
      show(anchors ? results.users : results.rooms);
    },
    signedIn: () => main() !== undefined, following: () => active() === followed,
    back() {
      if (!search()) return false;
      edit("");
      return true;
    },
    reload() {
      recommendations.reload();
      if (search()) submit(search()!.keyword);
    },
    followingChanged: followed.reload,
    mainChanged(value: number | undefined) {
      main.set(value);
      if (value === undefined) select(false);
      followed.reload();
    },
    dispose() { recommendations.dispose(); followed.dispose(); search()?.dispose(); },
  };
}

type LiveProps = { session: ReturnType<typeof createLiveSession>; open: (address: string) => void;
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
      <Each of={props.expanded && props.visible ? [props.room.id] : []}>
        {(id) => <RecentLiveChat room={id()} />}
      </Each>
    </View>
  );
}

function RecentLiveChat(props: { room: string }) {
  const messages = signal<Message[]>([]);
  const error = signal("");
  const busy = signal(false);
  let active = true;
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
      const result = await host.call<Message[]>("vod.query", { action: "liveChat", room: props.room });
      if (active) {
        messages.set(result);
        error.set("");
      }
    } catch (failure) {
      if (active) error.set(errorText(failure));
    } finally {
      if (active) {
        busy.set(false);
        next = setTimeout(() => void load(), 12000);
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
      {!!error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {!messages().length && !error() && <Text style={{ color: color.secondary }}>
        {busy() ? "正在读取近期弹幕…" : "暂无近期弹幕"}
      </Text>}
      <Each of={messages()}>
        {(message) => (
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
            <Text style={{ maxWidth: "32%", color: color.accent, fontSize: 13, lineHeight: 21, numberOfLines: 1 }}>
              {message().user}
            </Text>
            <Text style={{ flex: 1, minWidth: 0, color: color.text, fontSize: 14, lineHeight: 21 }}>{message().message}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}
