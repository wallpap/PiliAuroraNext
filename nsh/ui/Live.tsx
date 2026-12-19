import { cleanup, host, Image, List, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { catalogGap, catalogGrid } from "./CatalogGrid";
import { LibraryTool } from "./LibraryRow";
import { Surface } from "./Paint";
import { Action, color, Tab } from "./Controls";
import { createRouteList, listViewport } from "./FilteredList";
import { LibraryFooter } from "./LibraryControls";

type Room = { id: string; title: string; author: string; cover: string | null;
  area?: string | null; watched?: string | null };
type Message = { user: string; message: string };
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : "请求失败，请重试";

type Query = { action: "liveRooms"; page: number } | { action: "followedLiveRooms"; page: number; roleRevision: number };
type Read = (query: Query) => Promise<{ items: Room[]; hasMore: boolean; itemCount?: number | null }>;

export function createLiveSession(revision?: number, read: Read = (query) => host.call("vod.query", query)) {
  const main = signal(revision);
  const recommendations = createRouteList<Room>((room) => room.id, (page) => read({ action: "liveRooms", page }));
  const followed = createRouteList<Room>((room) => room.id, (page) =>
    read({ action: "followedLiveRooms", roleRevision: main()!, page }));
  const active = signal(recommendations);
  let visible = false;
  const setVisible = (value: boolean) => {
    visible = value;
    active().setVisible(value);
  };
  const select = (mine: boolean) => {
    const next = mine && main() !== undefined ? followed : recommendations;
    if (next === active()) return;
    active().setVisible(false);
    active.set(next);
    next.setVisible(visible);
  };
  return {
    mode: "live" as const, input: signal(""), active, select, setVisible,
    signedIn: () => main() !== undefined, following: () => active() === followed,
    reload: recommendations.reload, followingChanged: followed.reload,
    mainChanged(value: number | undefined) {
      main.set(value);
      if (value === undefined) select(false);
      followed.reload();
    },
    dispose() { recommendations.dispose(); followed.dispose(); },
  };
}

type LiveProps = { session: ReturnType<typeof createLiveSession>; open: (address: string) => void };

export function LiveRooms(props: LiveProps) {
  const { input, active, select, signedIn, following, setVisible } = props.session;
  const list = () => active().list;
  const width = signal(0);
  setVisible(true);
  cleanup(() => setVisible(false));
  const open = () => {
    const address = input().trim();
    if (address) props.open(/^\d+$/.test(address) ? `live${address}` : address);
  };

  return (
    <View style={{ flex: 1, paddingHorizontal: 12, paddingVertical: 8, gap: 6 }}>
      <View style={{ flexDirection: "row", gap: 8 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Surface kind="field" />
          <Input accessibilityLabel="直播间链接或房间号" placeholder="直播间链接或房间号" returnKeyType="go"
            value={input()} onChange={({ value }) => input.set(value)} onSubmit={open}
            style={{ minHeight: 44, paddingHorizontal: 14, color: color.text, placeholderColor: color.secondary,
              borderRadius: 22, backgroundColor: "transparent" }} />
        </View>
        <Action label="打开直播间" primary disabled={!input().trim()} run={open} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Tab label={following() ? "返回推荐" : "推荐直播"} caption="推荐" selected={!following()} run={() => select(false)} />
        {signedIn() && <Tab label="关注直播" selected={following()} run={() => select(true)} />}
        <View style={{ flex: 1, minWidth: 0, alignItems: "flex-end" }}>
          {following() && !list().loading() && !list().error() && list().itemCount() !== null && (
            <Text style={{ color: color.secondary, fontSize: 12, numberOfLines: 1 }}>{`${list().itemCount()} 人正在直播`}</Text>
          )}
        </View>
        <LibraryTool name="refresh" label={following() ? "刷新关注" : "刷新推荐"}
          disabled={list().loading()} run={() => active().reload()} />
      </View>
      <Each of={width() > 0 && list().items().length ? [list().position()] : []}>
        {() => <RoomGrid session={props.session} open={props.open} width={width()} />}
      </Each>
      <LibraryFooter list={list()} centerEmpty empty={following() ? "关注的主播暂未开播" : "暂无推荐直播间"}
        loading={following() ? "正在加载关注直播…" : "正在加载直播推荐…"} />
    </View>
  );
}

function RoomGrid(props: LiveProps & { width: number }) {
  const { list } = props.session.active();
  const { columns, estimatedHeight } = catalogGrid(() => props.width, 142, 16 / 9, 70);
  const viewport = listViewport(list, columns);
  return (
    <List {...viewport} each={list.items()} keyExtractor={(room) => room.id} estimatedItemSize={estimatedHeight()}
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
            {(!!room().area || !!room().watched) && (
              <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, paddingHorizontal: 6,
                flexDirection: "row", gap: 4, alignItems: "center", backgroundColor: "#00000099" }}>
                <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 11, lineHeight: 22, color: color.text }}>
                  {room().area ?? ""}
                </Text>
                {!!room().watched && <Text style={{ maxWidth: "65%", numberOfLines: 1, color: color.text, fontSize: 11 }}>
                  {room().watched}
                </Text>}
              </View>
            )}
          </View>
          <View style={{ padding: 6, gap: 2 }}>
            <Text style={{ color: color.text, fontSize: 14, lineHeight: 19, height: 38,
              fontWeight: "500", numberOfLines: 2 }}>{room().title}</Text>
            <Text style={{ color: color.secondary, fontSize: 12, lineHeight: 16, numberOfLines: 1 }}>{room().author}</Text>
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
