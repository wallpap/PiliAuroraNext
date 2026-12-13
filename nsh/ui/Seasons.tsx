import { cleanup, host, Image, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";
import { createRouteList, listViewport } from "./FilteredList";
import { LibraryFooter } from "./LibraryControls";

type Season = { id: string; title: string; cover: string | null; status: string; badge: string };
type Read = (query: { action: "seasons" | "followedSeasons"; cinema: boolean; page: number }) =>
  Promise<{ items: Season[]; hasMore: boolean }>;

export function createSeasonSession(cinema = signal(false), read: Read = (query) => host.call("vod.query", query)) {
  const seasonList = (action: "seasons" | "followedSeasons", cinema: boolean) =>
    createRouteList<Season>((item) => item.id, (page) => read({ action, cinema, page }));
  const following = signal(false);
  const catalog = [seasonList("seasons", false), seasonList("seasons", true)];
  const subscriptions = [seasonList("followedSeasons", false), seasonList("followedSeasons", true)];
  const active = () => (following() ? subscriptions : catalog)[cinema() ? 1 : 0];
  let visible = false;
  const setVisible = (value: boolean) => {
    visible = value;
    active().setVisible(value);
  };
  const select = (movies: boolean, mine: boolean) => {
    if (movies === cinema() && mine === following()) return;
    active().setVisible(false);
    cinema.set(movies);
    following.set(mine);
    active().setVisible(visible);
  };
  const subscriptionsChanged = () => subscriptions.forEach((feed) => feed.reload());
  return {
    mode: "seasons" as const, cinema, following, active, setVisible, select, subscriptionsChanged,
    mainChanged(signedIn: boolean) {
      if (!signedIn) select(cinema(), false);
      subscriptionsChanged();
    },
    catalogChanged: () => catalog.forEach((feed) => feed.reload()),
    dispose() { for (const feed of [...catalog, ...subscriptions]) feed.dispose(); },
  };
}

type SeasonProps = { session: ReturnType<typeof createSeasonSession>; open: (id: string) => void };

export function Seasons(props: SeasonProps & { signedIn: boolean }) {
  const { cinema, following, active, setVisible, select } = props.session;
  setVisible(true);
  cleanup(() => setVisible(false));
  return (
    <View style={{ flex: 1, padding: 16, gap: 10 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Action label="番剧" primary={!cinema()} run={() => select(false, following())} />
        <Action label="影视" primary={cinema()} run={() => select(true, following())} />
        {props.signedIn && <Action label={following() ? "返回目录" : "我的追番追剧"} primary={following()}
          run={() => select(cinema(), !following())} />}
        <Action label="刷新" disabled={active().list.loading()} run={() => active().reload()} />
      </View>
      <Each of={[active().list.position()]}>{() => <SeasonRows session={props.session} open={props.open} />}</Each>
      <LibraryFooter list={active().list} empty={following() ? "暂无追更" : "暂无剧集"} />
    </View>
  );
}

function SeasonRows(props: SeasonProps) {
  const { list } = props.session.active();
  const viewport = listViewport(list);
  return (
    <List {...viewport} each={list.items()} keyExtractor={(item) => item.id} estimatedItemSize={124} style={{ flex: 1 }}>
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
  );
}

export function FollowSeason(props: { id: string; kind: number; revision: number; changed?: () => void }) {
  const following = signal<boolean | null>(null);
  const busy = signal(false);
  const error = signal("");
  let alive = true;
  cleanup(() => { alive = false; });
  const request = async (selected?: boolean) => {
    if (busy()) return;
    const { id, revision, changed } = props;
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
      if (selected !== undefined) changed?.();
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
