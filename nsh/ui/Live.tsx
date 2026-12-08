import { cleanup, host, Image, List, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color } from "./Controls";

type Room = { id: string; title: string; author: string; cover: string | null };
type Page = { items: Room[]; hasMore: boolean };
type Message = { user: string; message: string };
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : "请求失败，请重试";

export function LiveRooms(props: { open: (address: string) => void }) {
  const input = signal("");
  const rooms = signal<Room[]>([]);
  const busy = signal(false);
  const more = signal(false);
  const error = signal("");
  let page = 1;
  let generation = 0;
  cleanup(() => { ++generation; });

  const load = async (reset = false) => {
    if (busy()) return;
    if (reset) {
      ++generation;
      page = 1;
      more.set(false);
      rooms.set([]);
    }
    const current = generation;
    busy.set(true);
    error.set("");
    try {
      const result = await host.call<Page>("vod.query", { action: "liveRooms", page });
      if (current !== generation) return;
      const merged = new Map(rooms().map((room) => [room.id, room]));
      for (const room of result.items) merged.set(room.id, room);
      rooms.set([...merged.values()]);
      more.set(result.hasMore && page < 100);
      ++page;
    } catch (failure) {
      if (current === generation) error.set(errorText(failure));
    } finally {
      if (current === generation) busy.set(false);
    }
  };
  const open = () => {
    const address = input().trim();
    if (address) props.open(/^\d+$/.test(address) ? `live${address}` : address);
  };
  void load();

  return (
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Input accessibilityLabel="直播间链接或房间号" placeholder="直播间链接或房间号" returnKeyType="go"
          value={input()} onChange={({ value }) => input.set(value)} onSubmit={open}
          style={{ flex: 1, minHeight: 42, paddingHorizontal: 12, color: color.text, backgroundColor: color.surface }} />
        <Action label="打开直播间" primary disabled={!input().trim()} run={open} />
      </View>
      <View style={{ alignItems: "flex-start" }}>
        <Action label="刷新推荐" disabled={busy()} run={() => void load(true)} />
      </View>
      <List each={rooms()} keyExtractor={(room) => room.id} estimatedItemSize={101} style={{ flex: 1 }}>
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
      {error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {error() ? <Action label="重试" run={() => void load()} />
        : busy() ? <Text style={{ color: color.secondary }}>正在加载直播推荐…</Text>
        : more() ? <Action label="加载更多" run={() => void load()} />
        : !rooms().length && <Text style={{ color: color.secondary }}>暂无推荐直播间</Text>}
    </View>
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
