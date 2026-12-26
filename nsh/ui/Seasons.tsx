import { cleanup, host, Image, List, Scroll, signal, Text, View } from "nsh";
import { catalogGap, catalogGrid } from "./CatalogGrid";
import { LibraryTool } from "./LibraryRow";
import { Action, color, Loading, Tab } from "./Controls";
import { createRouteList, listViewport } from "./FilteredList";
import { LibraryFooter } from "./LibraryControls";

type Season = { id: string; title: string; cover: string | null; status?: string; badge?: string;
  time?: string; episode?: string | null };
type Day = { date: string; today: boolean; weekday: number; episodes: Season[]; partial?: boolean };
type Read = (query: { action: "seasons" | "followedSeasons"; cinema: boolean; page: number }) =>
  Promise<{ items: Season[]; hasMore: boolean }>;

const cinemaTabs = [
  { kind: 102, title: "全部" }, { kind: 2, title: "电影" }, { kind: 5, title: "电视剧" },
  { kind: 3, title: "纪录片" }, { kind: 7, title: "综艺" },
];

type Group = { field: string; options: { name: string; value: string }[] };

function createIndex(kind: number) {
  const groups = signal<Group[]>();
  const expanded = signal(false);
  const filters = signal<Record<string, string>>({});
  let generation = 0;
  const feed = createRouteList<Season>(item => item.id, async page => {
    const owner = ++generation;
    if (!groups()) {
      const result = await host.call<Group[]>("vod.query", { action: "seasonConditions", kind });
      if (generation !== owner) return { items: [], hasMore: false };
      filters.set(Object.fromEntries(result.map(group => [group.field, group.options[0].value])));
      groups.set(result);
    }
    return host.call<{ items: Season[]; hasMore: boolean }>("vod.query",
      { action: "seasonIndex", kind, page, filters: filters() });
  });
  return {
    ...feed, kind, groups, filters, expanded,
    choose(field: string, value: string) {
      if (filters()[field] === value) return;
      filters.set({ ...filters(), [field]: value });
      feed.reload();
    },
    invalidate() {
      ++generation;
      groups.set(undefined);
      feed.reload();
    },
    dispose() {
      ++generation;
      feed.dispose();
    },
  };
}

export function createSeasonSession(cinema = signal(false), read: Read = (query) => host.call("vod.query", query)) {
  const seasonList = (action: "seasons" | "followedSeasons", cinema: boolean) =>
    createRouteList<Season>((item) => item.id, (page) => read({ action, cinema, page }));
  const following = signal(false);
  const catalog = [seasonList("seasons", false), seasonList("seasons", true)];
  const subscriptions = [seasonList("followedSeasons", false), seasonList("followedSeasons", true)];
  const indexes = [1, ...cinemaTabs.map(tab => tab.kind)].map(createIndex);
  const index = signal<ReturnType<typeof createIndex>>();
  const active = () => index() ?? (following() ? subscriptions : catalog)[cinema() ? 1 : 0];
  const timeline = createRouteList<Day>((day) => day.date, async () => {
    const result = await host.call<{ items: Day[]; partial: boolean }>("vod.query", { action: "seasonTimeline" });
    return { items: result.items.map(day => ({ ...day, partial: result.partial })), hasMore: false };
  });
  const date = signal("");
  const recent = () => subscriptions[cinema() ? 1 : 0];
  let signedIn = false;
  let visible = false;
  const setVisible = (value: boolean, authenticated = signedIn) => {
    signedIn = authenticated;
    visible = value;
    active().setVisible(value);
    if (!following() && !index()) recent().setVisible(value && signedIn);
    timeline.setVisible(value && !cinema() && !following() && !index());
  };
  const showIndex = (kind?: number) => {
    const next = indexes.find(item => item.kind === kind);
    if (next === index()) return;
    const shown = visible;
    setVisible(false);
    index.set(next);
    setVisible(shown);
  };
  const select = (movies: boolean, mine: boolean) => {
    if (movies === cinema() && mine === following()) return;
    const shown = visible;
    setVisible(false);
    cinema.set(movies);
    following.set(mine);
    setVisible(shown);
  };
  const subscriptionsChanged = () => {
    subscriptions.forEach((feed) => feed.reload());
    timeline.reload();
  };
  return {
    mode: "seasons" as const, cinema, following, active, setVisible, select, subscriptionsChanged,
    timeline, date, recent, index, showIndex,
    back() {
      if (index()) {
        showIndex();
        return true;
      }
      if (!following()) return false;
      select(cinema(), false);
      return true;
    },
    refresh() {
      active().reload();
      if (!following() && !index()) {
        recent().reload();
        if (!cinema()) timeline.reload();
      }
    },
    mainChanged(authenticated: boolean) {
      signedIn = authenticated;
      if (!signedIn) select(cinema(), false);
      subscriptionsChanged();
      setVisible(visible);
    },
    catalogChanged() {
      catalog.forEach(feed => feed.reload());
      indexes.forEach(item => item.invalidate());
    },
    dispose() { for (const feed of [...catalog, ...subscriptions, timeline, ...indexes]) feed.dispose(); },
  };
}

type SeasonProps = { session: ReturnType<typeof createSeasonSession>; open: (id: string) => void };

export function Seasons(props: SeasonProps & { signedIn: boolean }) {
  const { cinema, following, active, setVisible, select, index, showIndex } = props.session;
  const width = signal(0);
  setVisible(true, props.signedIn);
  cleanup(() => setVisible(false));
  return (
    <View style={{ flex: 1, paddingHorizontal: 12, paddingBottom: 8, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap" }}
        onLayout={({ bounds }) => width.set(bounds.size.width)}>
        {index() ? <>
          <Action label="返回目录" quiet run={props.session.back} />
          <Text style={heading}>索引</Text>
        </> : <>
        <Tab label="番剧" selected={!cinema()} run={() => select(false, following())} />
        <Tab label="影视" selected={cinema()} run={() => select(true, following())} />
        </>}
        <View style={{ flex: 1 }} />
        {following() && <Action label="返回目录" selected
          run={props.session.back} />}
        <LibraryTool name="refresh" label="刷新" disabled={active().list.loading()} run={props.session.refresh} />
      </View>
      {index() && cinema() && <Scroll horizontal style={{ height: 44, flexGrow: 0 }}>
        <Each of={cinemaTabs}>{(tab) => <Tab label={tab().title} selected={index()?.kind === tab().kind}
          run={() => showIndex(tab().kind)} />}</Each>
      </Scroll>}
      <Each of={width() > 0 ? [active().list.position()] : []}>
        {() => <SeasonGrid session={props.session} signedIn={props.signedIn} open={props.open} width={width()} />}
      </Each>
      <LibraryFooter list={active().list} centerEmpty empty={following() ? "暂无追更" : "暂无剧集"} />
    </View>
  );
}

function SeasonGrid(props: SeasonProps & { width: number; signedIn: boolean }) {
  const { list } = props.session.active();
  const index = props.session.index();
  const { columns, estimatedHeight } = catalogGrid(() => props.width, 98, 3 / 4, 44);
  const viewport = listViewport(list, columns);
  return (
    <List {...viewport} initialScrollIndex={viewport.initialScrollIndex || undefined}
      header={index ? <IndexFilters index={index} /> : !props.session.following() && <SeasonHeader session={props.session} open={props.open} signedIn={props.signedIn} />}
      onRefresh={props.session.refresh} refreshing={list.loading()} each={list.items()} keyExtractor={(item) => item.id} numColumns={columns()}
      estimatedItemSize={estimatedHeight()} style={{ flex: 1 }} contentStyle={{ gap: catalogGap }}>
      {(item) => <SeasonCard item={item()} open={props.open} />}
    </List>
  );
}

export function SeasonCard(props: { item: Season; open: SeasonProps["open"]; small?: boolean; preview?: () => void }) {
  const item = () => props.item;
  return (
    <View role="button" focusable onPress={() => props.open(item().episode ? `ep${item().episode}` : `ss${item().id}`)}
      accessibilityLabel={item().title} onLongPress={props.preview} onContextMenu={props.preview}
      accessibilityDescription={[item().badge, item().time, item().status].filter(Boolean).join("，")}
      style={{ width: props.small ? 108 : "100%", minWidth: 0, borderRadius: 10, overflow: "hidden",
        backgroundColor: color.surface }}
      hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}
      activeStyle={{ opacity: 0.75 }}>
      <View style={{ width: "100%", aspectRatio: 3 / 4, backgroundColor: color.divider }}>
        {item().cover && <Image src={item().cover!} style={{ width: "100%", height: "100%" }} />}
        {!!item().badge && <Text style={{ position: "absolute", right: 6, top: 6, maxWidth: "90%",
          numberOfLines: 1, fontSize: 11, lineHeight: 19, paddingHorizontal: 5, borderRadius: 5,
          color: color.background, backgroundColor: color.accent }}>{item().badge}</Text>}
        {!!item().time && <Text style={{ position: "absolute", left: 6, bottom: 6, borderRadius: 5,
          fontSize: 12, lineHeight: 20, paddingHorizontal: 5, color: "#ffffff", backgroundColor: "#000000aa" }}>{item().time}</Text>}
      </View>
      <View style={{ height: 44, paddingHorizontal: 5, paddingTop: 4 }}>
        <Text style={{ color: color.text, fontSize: 14, numberOfLines: item().status ? 1 : 2, lineHeight: 19 }}>{item().title}</Text>
        {!!item().status && <Text style={{ color: color.secondary, fontSize: 12, numberOfLines: 1 }}>{item().status}</Text>}
      </View>
    </View>
  );
}

function SeasonStrip(props: { items: Season[]; open: SeasonProps["open"] }) {
  return <List horizontal each={props.items} estimatedItemSize={108} style={{ height: 188 }}
    keyExtractor={(item, index) => `${item.id}:${item.episode ?? index}`} contentStyle={{ gap: 10 }}>
    {(item) => <SeasonCard item={item()} small open={props.open} />}
  </List>;
}

const heading = { fontSize: 16, fontWeight: "600", color: color.text, paddingLeft: 4 } as const;

function SeasonHeader(props: SeasonProps & { signedIn: boolean }) {
  const { cinema, recent, select } = props.session;
  const list = recent().list;
  const verb = () => cinema() ? "追剧" : "追番";
  return <View style={{ gap: 6 }}>
    {props.signedIn && <>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={heading}>{`最近${verb()}${list.loading() || list.error() || list.itemCount() == null ? "" : " " + list.itemCount()}`}</Text>
        <Action label="更多 ›" accessibilityLabel="我的追番追剧" quiet run={() => select(cinema(), true)} />
      </View>
      {list.error() ? <Action label="追更加载失败，点击重试" run={() => void list.load()} />
        : list.items().length ? <SeasonStrip items={list.items()} open={props.open} />
        : list.loading() ? <Loading label="正在加载追更…" />
        : <Text style={{ color: color.secondary, textAlign: "center" }}>{`还没有${verb()}`}</Text>}
    </>}
    {!cinema() && <Timeline session={props.session} open={props.open} />}
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <Text style={heading}>推荐</Text>
      <Action label="更多 ›" accessibilityLabel={cinema() ? "影视索引" : "番剧索引"} quiet
        run={() => props.session.showIndex(cinema() ? 102 : 1)} />
    </View>
  </View>;
}

function IndexFilters(props: { index: ReturnType<typeof createIndex> }) {
  const { groups, expanded, filters, choose } = props.index;
  const count = () => groups()?.length ?? 0;
  const visible = () => count() > 5 && !expanded() ? Math.floor(count() / 2) : count();
  return <View>
    <Each of={groups()?.slice(0, visible()) ?? []}>{(group) => (
      <Scroll horizontal style={{ height: 44 }} contentStyle={{ gap: 6 }}>
        <Each of={group().options}>{(option) => {
          const selected = () => filters()[group().field] === option().value;
          return <Action label={option().name} selected={selected()} quiet={!selected()}
            run={() => choose(group().field, option().value)} />;
        }}</Each>
      </Scroll>
    )}</Each>
    {count() > 5 && <Action quiet label={expanded() ? "收起筛选" : "展开筛选"}
      run={() => expanded.set(!expanded())} />}
  </View>;
}

function Timeline(props: SeasonProps) {
  const { timeline, date } = props.session;
  const { items, loading, error } = timeline.list;
  const selected = () => items().find(day => day.date === date()) ?? items().find(day => day.today) ?? items()[0];
  const label = (day: Day) => day.date + " " + (day.today ? "今天" : ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"][day.weekday] ?? "");
  return <>
    {loading() && <Loading label="正在加载时间表…" />}
    {(!!error() || selected()?.partial) && <Action label={error() ? "时间表加载失败，点击重试" : "部分时间表加载失败，点击重试"}
      run={timeline.reload} />}
    <Each of={items().length ? [timeline.list.position()] : []}>{() => <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Text style={heading}>追番时间表</Text>
        <List horizontal each={items()} keyExtractor={day => day.date} estimatedItemSize={96}
          initialScrollIndex={Math.max(0, items().indexOf(selected()))} style={{ flex: 1, height: 44 }}>
          {(day) => <Action label={label(day())} selected={day().date === selected()?.date}
            quiet={day().date !== selected()?.date} run={() => date.set(day().date)} />}
        </List>
      </View>
      <Each of={selected() ? [selected()] : []}>{(day) => day().episodes.length
        ? <SeasonStrip items={day().episodes} open={props.open} />
        : <Text style={{ textAlign: "center", color: color.secondary }}>当天暂无更新</Text>}
      </Each>
    </>}</Each>
  </>;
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
