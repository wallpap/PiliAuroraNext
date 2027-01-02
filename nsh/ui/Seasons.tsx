import { cleanup, host, Image, List, type ListRef, reduceMotion, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { Preview } from "./Gallery";
import { LineIcon } from "./HomeIcon";
import { cancelTabSwipe } from "./TabSwipe";
import { LibraryTool } from "./LibraryRow";
import { Action, color, Loading, Tab, showScrollbars } from "./Controls";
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
  const refresh = () => {
    active().reload();
    if (!following() && !index()) {
      recent().reload();
      if (!cinema()) timeline.reload();
    }
  };
  const offsets = new WeakMap<object, number>();
  const strips = new WeakMap<object, { firstVisible: number }>();
  let rows: ListRef | undefined;
  const scrollToTop = () => rows?.scrollToOffset({ offset: 0, animated: !reduceMotion() });
  return {
    mode: "seasons" as const, cinema, following, active, setVisible, select, subscriptionsChanged,
    timeline, date, recent, index, showIndex, refresh, scrollToTop, offsets, strips,
    bindList(list: ListRef) {
      rows = list;
      return () => { if (rows === list) rows = undefined; };
    },
    topOrRefresh() {
      const list = active().list;
      const position = list.position();
      if (position.firstVisible || offsets.get(position)) scrollToTop();
      else if (!list.loading()) refresh();
    },
    hasBack: () => !!index() || following(),
    back() {
      if (index()) {
        showIndex();
        return true;
      }
      if (!following()) return false;
      select(cinema(), false);
      return true;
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

type SeasonProps = { session: ReturnType<typeof createSeasonSession>; open: (id: string) => void; preview?: Preview };

export function Seasons(props: SeasonProps & { signedIn: boolean; embedded?: boolean }) {
  const { cinema, following, active, setVisible, select, index, showIndex, hasBack, back } = props.session;
  const width = signal(0);
  setVisible(true, props.signedIn);
  cleanup(() => setVisible(false));
  return (
    <View style={{ flex: 1 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
      {(!props.embedded || hasBack()) && <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 12 }}>
        {hasBack() && <Action label="返回目录" quiet testID={props.embedded ? "vod-back" : undefined} run={back} />}
        {index() ? <Text style={heading()}>索引</Text> : !props.embedded && <>
          <Tab label="番剧" selected={!cinema()} run={() => select(false, following())} />
          <Tab label="影视" selected={cinema()} run={() => select(true, following())} />
        </>}
        <View style={{ flex: 1 }} />
        <LibraryTool name="refresh" label="刷新" disabled={active().list.loading()} run={props.session.refresh} />
      </View>}
      {index() && cinema() && <Scroll scrollbar={showScrollbars} horizontal onTouchStartCapture={cancelTabSwipe} style={{ height: 44, flexGrow: 0 }}>
        <Each of={cinemaTabs}>{(tab) => <Tab label={tab().title} selected={index()?.kind === tab().kind}
          run={() => showIndex(tab().kind)} />}</Each>
      </Scroll>}
      <Each of={width() > 0 ? [active().list.position()] : []}>
        {() => <SeasonGrid session={props.session} signedIn={props.signedIn} open={props.open} preview={props.preview} width={width()} />}
      </Each>
    </View>
  );
}

const gap = 8;
const inset = 12;
const stripWidth = 120;
const stripHeight = stripWidth / 0.75 + 50;

function SeasonGrid(props: SeasonProps & { width: number; signedIn: boolean }) {
  const { session } = props;
  const { list } = session.active();
  const index = session.index();
  // Flutter's PgcPage uses 60% of the default 240px small card width.
  const width = () => props.width - 2 * inset;
  const columns = () => Math.max(1, Math.ceil((width() - gap) / (144 + gap)));
  const estimatedHeight = () => ((width() + gap) / columns() - gap) / 0.75 + 50;
  const viewport = listViewport(list, columns, 2);
  const position = list.position();
  let restore = session.offsets.get(position);
  let rows: ListRef | undefined;
  let unbind: (() => void) | undefined;
  cleanup(() => unbind?.());
  return (
    <List {...viewport} ref={node => { rows = node; unbind = session.bindList(node); }}
      initialScrollIndex={viewport.initialScrollIndex || undefined}
      onLayout={() => {
        if (restore && rows) {
          rows.scrollToOffset({ offset: restore, animated: false });
          restore = undefined;
        }
      }}
      onScroll={({ offset }) => { session.offsets.set(position, Math.max(0, offset.y)); }}
      header={index ? <IndexFilters index={index} /> : !session.following() &&
        <SeasonHeader session={session} signedIn={props.signedIn} open={props.open} preview={props.preview} />}
      footer={<LibraryFooter list={list} empty={session.following() ? "暂无追更" : "暂无剧集"} />}
      onRefresh={session.refresh} refreshing={list.loading()} each={list.items()} keyExtractor={(item) => item.id} numColumns={columns()}
      estimatedItemSize={estimatedHeight()} style={{ flex: 1 }} contentStyle={{ gap, paddingHorizontal: inset, paddingBottom: 100 }}>
      {(item) => <SeasonCard item={item()} open={props.open} gallery={props.preview} channel />}
    </List>
  );
}

export function SeasonCard(props: {
  item: Season; open: SeasonProps["open"]; small?: boolean; channel?: boolean; preview?: () => void; gallery?: Preview;
}) {
  const item = () => props.item;
  const preview = () => {
    const cover = item().cover;
    if (props.preview) props.preview();
    else if (cover) props.gallery?.([cover], 0);
  };
  const badge = { maxWidth: "90%", numberOfLines: 1, fontSize: 11, fontWeight: "700",
    lineHeight: 17, paddingHorizontal: 4, borderRadius: 4, position: "absolute" } as const;
  return (
    <View role="button" focusable onPress={() => props.open(item().episode ? "ep" + item().episode : "ss" + item().id)}
      accessibilityLabel={item().title} onLongPress={preview} onContextMenu={preview}
      accessibilityDescription={[item().badge, item().time, item().status].filter(Boolean).join("，")}
      style={{ width: props.small ? stripWidth : "100%", minWidth: 0, borderRadius: 10, overflow: "hidden",
        backgroundColor: color.cardBase }}
      hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}
      activeStyle={{ opacity: 0.75 }}>
      <View style={{ width: "100%", aspectRatio: 3 / 4, borderRadius: 10, overflow: "hidden", backgroundColor: color.divider }}>
        {item().cover && <Image src={item().cover!} style={{ width: "100%", height: "100%" }} />}
        {!!item().badge && <Text style={{ ...badge, right: 6, top: 6, color: color.onPrimary,
          backgroundColor: color.accent }}>{item().badge}</Text>}
        {!!item().time && <Text style={{ ...badge, left: 6, bottom: 6, color: "#ffffff",
          backgroundColor: "#00000073" }}>{item().time}</Text>}
      </View>
      <View style={{ height: props.channel ? 50 : 44, paddingLeft: 4, paddingTop: 5, gap: 1 }}>
        <Text style={{ color: color.text, fontSize: 14, numberOfLines: props.channel || item().status ? 1 : 2,
          lineHeight: 19, letterSpacing: 0.3 }}>{item().title}</Text>
        {!!item().status && <Text style={{ color: color.outline, fontSize: 12, numberOfLines: 1 }}>{item().status}</Text>}
      </View>
    </View>
  );
}

function SeasonStrip(props: SeasonProps & { items: Season[]; day?: Day }) {
  // The full subscriptions grid shares these rows, but owns a separate viewport.
  const recent = props.session.recent().list;
  const key = props.day ?? recent.position();
  const horizontal = props.session.strips.get(key) ?? { firstVisible: 0 };
  props.session.strips.set(key, horizontal);
  const viewport = listViewport({
    position: () => horizontal, items: () => props.items,
    prefetch: props.day ? undefined : () => { if (key === recent.position()) recent.prefetch(); },
  });
  return <List horizontal onTouchStartCapture={cancelTabSwipe} {...viewport} each={props.items} estimatedItemSize={stripWidth} style={{ height: stripHeight }}
    keyExtractor={(item, index) => item.id + ":" + (item.episode ?? index)} contentStyle={{ gap: inset }}>
    {(item) => <SeasonCard item={item()} small channel open={props.open} gallery={props.preview} />}
  </List>;
}

const heading = () => ({ fontSize: 16, fontWeight: "500", color: color.text, paddingLeft: 4 } as const);

function MoreButton(props: { text: string; label: string; run: () => void }) {
  return <Button accessibilityLabel={props.label} onPress={props.run}
    style={{ flexDirection: "row", alignItems: "center", minHeight: 44, borderRadius: 10 }}
    hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
    <Text style={{ color: color.secondaryColor, fontSize: 14 }}>{props.text}</Text>
    <LineIcon path="M10 6L16 12 10 18" stroke={color.secondaryColor} size={22} />
  </Button>;
}

function SeasonHeader(props: SeasonProps & { signedIn: boolean }) {
  const { cinema, recent, select } = props.session;
  const list = recent().list;
  const verb = () => cinema() ? "追剧" : "追番";
  const count = () => {
    if (list.itemCount() == null || (!list.items().length && (list.loading() || list.error()))) return "";
    return " " + list.itemCount();
  };
  return <View>
    {props.signedIn && <>
      <View style={{ flexDirection: "row", alignItems: "center", height: 48 }}>
        <Text style={heading()}>{"最近" + verb() + count()}</Text>
        <View style={{ flex: 1 }} />
        <LibraryTool name="refresh" label={"刷新最近" + verb()} disabled={list.loading()} run={recent().reload} />
        <MoreButton text="查看全部" label="我的追番追剧" run={() => select(cinema(), true)} />
      </View>
      {!!list.error() && <Action label="追更加载失败，点击重试" run={() => void list.load()} />}
      <View style={{ height: stripHeight, justifyContent: "center" }}>
        {list.items().length ? <SeasonStrip {...props} items={list.items()} />
          : list.loading() ? <Loading label="正在加载追更…" />
          : !list.error() && <Text style={{ color: color.text, textAlign: "center" }}>{"还没有" + verb()}</Text>}
      </View>
    </>}
    {!cinema() && <Timeline {...props} />}
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: 46 }}>
      <Text style={heading()}>推荐</Text>
      <MoreButton text="查看更多" label={cinema() ? "影视索引" : "番剧索引"}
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
      <Scroll scrollbar={showScrollbars} horizontal onTouchStartCapture={cancelTabSwipe} style={{ height: 44 }} contentStyle={{ gap: 6 }}>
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
  return <View style={{ minHeight: stripHeight + 46, justifyContent: "center" }}>
    {loading() && <Loading label="正在加载时间表…" />}
    {(!!error() || selected()?.partial) && <Action label={error() ? "时间表加载失败，点击重试" : "部分时间表加载失败，点击重试"}
      run={timeline.reload} />}
    <Each of={items().length ? [timeline.list.position()] : []}>{() => <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <Text style={heading()}>追番时间表</Text>
        <List scrollbar={showScrollbars} horizontal onTouchStartCapture={cancelTabSwipe} each={items()} keyExtractor={day => day.date} estimatedItemSize={110}
          initialScrollIndex={Math.max(0, items().indexOf(selected()))} style={{ flex: 1, height: 46 }}>
          {(day) => {
            const active = () => day().date === selected()?.date;
            return <Button accessibilityLabel={label(day())} selected={active()} onPress={() => date.set(day().date)}
              style={{ height: 46, justifyContent: "center", paddingHorizontal: 4 }}
              focusVisibleStyle={{ backgroundColor: color.divider }}>
              <Text style={{ fontSize: 14, lineHeight: 26, paddingHorizontal: 12, borderRadius: 20,
                backgroundColor: active() ? color.secondaryContainer : color.background,
                color: active() ? color.onSecondaryContainer : color.secondary }}>{label(day())}</Text>
            </Button>;
          }}
        </List>
      </View>
      <Each of={selected() ? [selected()] : []}>{(day) => day().episodes.length
        ? <SeasonStrip {...props} day={day()} items={day().episodes} />
        : <Text style={{ height: stripHeight, textAlign: "center", color: color.secondary }}>当天暂无更新</Text>}
      </Each>
    </>}</Each>
  </View>;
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
