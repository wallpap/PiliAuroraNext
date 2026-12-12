import { cleanup, host, Image, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";

type Season = { id: string; title: string; cover: string | null; status: string; badge: string };
type Page = { items: Season[]; hasMore: boolean };

export function Seasons(props: {
  open: (id: string) => void; cinema: boolean; select: (cinema: boolean) => void; revision?: number;
}) {
  const items = signal<Season[]>([]);
  const following = signal(false);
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
    const owner = props.revision;
    const mine = following();
    busy.set(true);
    error.set("");
    try {
      const result = await host.call<Page>("vod.query", { action: mine ? "followedSeasons" : "seasons", cinema, page });
      if (current !== generation || (mine && owner !== props.revision)) return;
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
        {props.revision !== undefined &&
          <Action label={following() ? "返回目录" : "我的追番追剧"} primary={following()} run={() => {
            following.set(!following());
            void load(props.cinema, true);
          }} />}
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
              {!!item().badge && <Text style={{ color: color.accent, fontSize: 12 }}>{item().badge}</Text>}
            </View>
          </Button>
        )}
      </List>
      {!!error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {error() ? <Action label="重试" run={() => void load(props.cinema)} />
        : busy() ? <Text style={{ color: color.secondary }}>正在加载…</Text>
        : more() ? <Action label="加载更多" run={() => void load(props.cinema)} />
        : !items().length && <Text style={{ color: color.secondary }}>{following() ? "暂无追更" : "暂无剧集"}</Text>}
    </View>
  );
}

export function FollowSeason(props: { id: string; kind: number; revision: number }) {
  const following = signal<boolean | null>(null);
  const busy = signal(false);
  const error = signal("");
  let alive = true;
  cleanup(() => { alive = false; });
  const request = async (selected?: boolean) => {
    if (busy()) return;
    const { id, revision } = props;
    const owns = () => alive && props.id === id && props.revision === revision;
    busy.set(true);
    error.set("");
    try {
      const result = await host.call<boolean>("vod.query", selected === undefined
        ? { action: "seasonFollow", id }
        : { action: "setSeasonFollow", id, selected, roleRevision: revision });
      if (owns()) following.set(result);
    } catch (failure) {
      if (owns()) {
        following.set(null);
        error.set(failure instanceof Error ? failure.message : "读取追番追剧状态失败");
      }
    } finally {
      if (owns()) busy.set(false);
    }
  };
  void request();
  const verb = () => props.kind === 1 || props.kind === 4 ? "追番" : "追剧";
  return (
    <View style={{ gap: 6, alignItems: "flex-start" }}>
      <Action label={busy() ? "正在更新…" : following() === null ? "刷新追更状态"
        : following() ? `取消${verb()}` : verb()} primary={following() === false}
        disabled={busy()} run={() => void request(following() === null ? undefined : !following())} />
      {!!error() && <Text style={{ color: color.secondary }}>{error()}</Text>}
    </View>
  );
}
