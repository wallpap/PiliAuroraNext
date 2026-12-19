import { cleanup, host, Image, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { catalogGap, catalogGrid } from "./CatalogGrid";
import { LibraryTool } from "./LibraryRow";
import { Action, color, Tab } from "./Controls";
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
  const width = signal(0);
  setVisible(true);
  cleanup(() => setVisible(false));
  return (
    <View style={{ flex: 1, paddingHorizontal: 12, paddingBottom: 8, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap" }}
        onLayout={({ bounds }) => width.set(bounds.size.width)}>
        <Tab label="番剧" selected={!cinema()} run={() => select(false, following())} />
        <Tab label="影视" selected={cinema()} run={() => select(true, following())} />
        <View style={{ flex: 1 }} />
        {props.signedIn && <Action label={following() ? "返回目录" : "我的追番追剧"} selected={following()}
          run={() => select(cinema(), !following())} />}
        <LibraryTool name="refresh" label="刷新" disabled={active().list.loading()} run={() => active().reload()} />
      </View>
      <Each of={width() > 0 && active().list.items().length ? [active().list.position()] : []}>
        {() => <SeasonGrid session={props.session} open={props.open} width={width()} />}
      </Each>
      <LibraryFooter list={active().list} centerEmpty empty={following() ? "暂无追更" : "暂无剧集"} />
    </View>
  );
}

function SeasonGrid(props: SeasonProps & { width: number }) {
  const { list } = props.session.active();
  const { columns, estimatedHeight } = catalogGrid(() => props.width, 98, 3 / 4, 44);
  const viewport = listViewport(list, columns);
  return (
    <List {...viewport} each={list.items()} keyExtractor={(item) => item.id} numColumns={columns()}
      estimatedItemSize={estimatedHeight()} style={{ flex: 1 }} contentStyle={{ gap: catalogGap }}>
      {(item) => (
        <Button onPress={() => props.open(`ss${item().id}`)} accessibilityLabel={item().title}
          accessibilityDescription={[item().badge, item().status].filter(Boolean).join("，")}
          style={{ width: "100%", minWidth: 0, gap: 6, borderRadius: 10 }}
          hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
          activeStyle={{ opacity: 0.75 }}>
          <View style={{ width: "100%", aspectRatio: 3 / 4, borderRadius: 10, overflow: "hidden", backgroundColor: color.surface }}>
            {item().cover && <Image src={item().cover!} style={{ width: "100%", height: "100%" }} />}
            {!!item().badge && <Text style={{ position: "absolute", right: 0, top: 0, maxWidth: "95%",
              numberOfLines: 1, fontSize: 11, lineHeight: 19, paddingHorizontal: 5, borderRadius: 5,
              color: color.background, backgroundColor: color.accent }}>{item().badge}</Text>}
            {!!item().status && <Text style={{ position: "absolute", bottom: 0, left: 0, right: 0, textAlign: "right",
              numberOfLines: 1, fontSize: 12, lineHeight: 23, paddingHorizontal: 6,
              color: color.text, backgroundColor: "#00000099" }}>{item().status}</Text>}
          </View>
          <Text style={{ color: color.text, fontSize: 14, fontWeight: "500", numberOfLines: 2,
            lineHeight: 19, height: 38 }}>{item().title}</Text>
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
