import { cleanup, host, Image, List, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color } from "./Controls";
import { createRouteList, listViewport } from "./FilteredList";
import { LibraryFooter } from "./LibraryControls";

type Room = { id: string; title: string; author: string; cover: string | null };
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
  setVisible(true);
  cleanup(() => setVisible(false));
  const open = () => {
    const address = input().trim();
    if (address) props.open(/^\d+$/.test(address) ? `live${address}` : address);
  };

  return (
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Input accessibilityLabel="直播间链接或房间号" placeholder="直播间链接或房间号" returnKeyType="go"
          value={input()} onChange={({ value }) => input.set(value)} onSubmit={open}
          style={{ flex: 1, minHeight: 42, paddingHorizontal: 12, color: color.text, backgroundColor: color.surface }} />
        <Action label="打开直播间" primary disabled={!input().trim()} run={open} />
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {signedIn() && <Action label={following() ? "返回推荐" : "关注直播"} primary={following()}
          run={() => select(!following())} />}
        <Action label={following() ? "刷新关注" : "刷新推荐"} disabled={list().loading()} run={() => active().reload()} />
        {following() && !list().loading() && !list().error() && list().itemCount() !== null && (
          <Text style={{ color: color.secondary }}>{`${list().itemCount()} 人正在直播`}</Text>
        )}
      </View>
      <Each of={[list().position()]}>{() => <RoomRows session={props.session} open={props.open} />}</Each>
      <LibraryFooter list={list()} empty={following() ? "关注的主播暂未开播" : "暂无推荐直播间"}
        loading={following() ? "正在加载关注直播…" : "正在加载直播推荐…"} />
    </View>
  );
}

function RoomRows(props: LiveProps) {
  const { list } = props.session.active();
  const viewport = listViewport(list);
  return (
    <List {...viewport} each={list.items()} keyExtractor={(room) => room.id} estimatedItemSize={101} style={{ flex: 1 }}>
      {(room) => (
        <Button accessibilityLabel={room().title} onPress={() => props.open(`live${room().id}`)}
          style={{
            height: 101, flexDirection: "row", alignItems: "center", justifyContent: "flex-start", gap: 12,
            borderBottomWidth: 1, borderBottomColor: color.divider,
          }}>
          <View style={{ width: 116, height: 65, borderRadius: 6, overflow: "hidden", backgroundColor: color.surface }}>
            {room().cover && <Image src={room().cover!} style={{ width: "100%", height: "100%" }} />}
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
            <Text style={{ color: color.text, fontSize: 16, fontWeight: "600", numberOfLines: 2 }}>{room().title}</Text>
            <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1 }}>{room().author}</Text>
          </View>
        </Button>
      )}
    </List>
  );
}

export function RecentLiveChat(props: { room: string }) {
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
    <View style={{ width: "100%", maxWidth: 760, gap: 8 }}>
      {error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {!messages().length && !error() && <Text style={{ color: color.secondary }}>
        {busy() ? "正在读取近期弹幕…" : "暂无近期弹幕"}
      </Text>}
      <Each of={messages()}>
        {(message) => <Text style={{ color: color.text, paddingVertical: 3 }}>
          {`${message().user}　${message().message}`}
        </Text>}
      </Each>
    </View>
  );
}
