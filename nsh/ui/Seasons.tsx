import { cleanup, host, Image, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";

type Season = { id: string; title: string; cover: string | null; status: string; badge: string };
type Page = { items: Season[]; hasMore: boolean };

export function Seasons(props: { open: (id: string) => void; cinema: boolean; select: (cinema: boolean) => void }) {
  const items = signal<Season[]>([]);
  const busy = signal(false);
  const more = signal(false);
  const error = signal("");
  let page = 1;
  let generation = 0;
  cleanup(() => { ++generation; });

  const load = async (cinema: boolean, reset = false) => {
    if (busy() && !reset) return;
    if (reset) {
      ++generation;
      page = 1;
      items.set([]);
      more.set(false);
    }
    const current = generation;
    busy.set(true);
    error.set("");
    try {
      const result = await host.call<Page>("vod.query", { action: "seasons", cinema, page });
      if (current !== generation) return;
      const merged = new Map(items().map((item) => [item.id, item]));
      for (const item of result.items) merged.set(item.id, item);
      items.set([...merged.values()]);
      more.set(result.hasMore && page < 100);
      ++page;
    } catch (failure) {
      if (current === generation) error.set(failure instanceof Error ? failure.message : "读取番剧目录失败");
    } finally {
      if (current === generation) busy.set(false);
    }
  };
  const select = (cinema: boolean) => {
    if (cinema === props.cinema) return;
    props.select(cinema);
    void load(cinema, true);
  };
  void load(props.cinema);

  return (
    <View style={{ flex: 1, padding: 16, gap: 10 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Action label="番剧" primary={!props.cinema} run={() => select(false)} />
        <Action label="影视" primary={props.cinema} run={() => select(true)} />
        <Action label="刷新" disabled={busy()} run={() => void load(props.cinema, true)} />
      </View>
      <List each={items()} keyExtractor={(item) => item.id} estimatedItemSize={124} style={{ flex: 1 }}>
        {(item) => (
          <Button onPress={() => props.open(`ss${item().id}`)} accessibilityLabel={item().title}
            style={{
              height: 124, flexDirection: "row", gap: 14, alignItems: "center", justifyContent: "flex-start",
              borderBottomWidth: 1, borderBottomColor: color.divider,
            }}>
            <View style={{ width: 74, height: 100, borderRadius: 5, overflow: "hidden", backgroundColor: color.surface }}>
              {item().cover && <Image src={item().cover!} style={{ width: "100%", height: "100%" }} />}
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
              <Text style={{ color: color.text, fontSize: 17, fontWeight: "600", numberOfLines: 2 }}>{item().title}</Text>
              <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1 }}>{item().status}</Text>
              {item().badge && <Text style={{ color: color.accent, fontSize: 12 }}>{item().badge}</Text>}
            </View>
          </Button>
        )}
      </List>
      {error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {error() ? <Action label="重试" run={() => void load(props.cinema)} />
        : busy() ? <Text style={{ color: color.secondary }}>正在加载…</Text>
        : more() ? <Action label="加载更多" run={() => void load(props.cinema)} />
        : !items().length && <Text style={{ color: color.secondary }}>暂无剧集</Text>}
    </View>
  );
}
