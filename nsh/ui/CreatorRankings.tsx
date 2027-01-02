import { cleanup, effect, host, List, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color, Tab, showScrollbars } from "./Controls";
import { createFilteredList, listViewport } from "./FilteredList";
import { LineIcon } from "./HomeIcon";
import { LibraryFooter } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { UserAvatar } from "./UserAvatar";

export type Ranking = "upower" | "guards";
export type Supporters = { avatars: (string | null)[]; count: number | null };
type Entry = {
  id: string; mid: string | null; name: string; avatar: string | null; day?: number | null; guardLevel?: number | null;
};
type Tier = { privilege: number | null; name: string | null; count: number | null };
type Page = { items: Entry[]; hasMore: boolean; levels?: Tier[] };
export const rankingNames = { upower: "充电排行榜", guards: "舰队" };

export function RankingLink(props: { kind: Ranking; summary: Supporters; open: (kind: Ranking) => void }) {
  return <Button accessibilityLabel={"查看" + rankingNames[props.kind]} onPress={() => props.open(props.kind)}
    style={{ flex: 1, minWidth: 0, minHeight: 50, paddingHorizontal: 8, borderRadius: 12, backgroundColor: color.surface,
      flexDirection: "row", alignItems: "center", gap: 8 }}
    hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
    <View style={{ flexDirection: "row", paddingLeft: 8 }}>
      <Each of={props.summary.avatars}>{(src) =>
        <View style={{ marginLeft: -8, borderRadius: 16, borderWidth: 1, borderColor: color.surface }}>
          <UserAvatar src={src()} size={28} />
        </View>}
      </Each>
    </View>
    <Text style={{ flex: 1, minWidth: 0, fontSize: 14, color: color.text, numberOfLines: 1 }}>
      {props.summary.count == null ? rankingNames[props.kind] :
        props.summary.count + (props.kind === "guards" ? "人加入大航海" : "人为TA充电")}
    </Text>
    <LineIcon path="M9 5L16 12 9 19" stroke={color.secondary} size={16} />
  </Button>;
}

function Rank(props: { value: number }) {
  return <Text style={{ fontWeight: "700", fontSize: 16, textAlign: "center", width: 38,
    color: ["#df940c", "#7898c9", "#c98955"][props.value - 1] ?? color.secondary }}>{String(props.value)}</Text>;
}

function Member(props: { entry: Entry; rank: number; guard: boolean; podium?: boolean; open: (mid: string) => void }) {
  const tier = () => ["", "总督", "提督", "舰长"][props.entry.guardLevel ?? 0] ?? "";
  const extra = () => props.guard ? tier() : (props.entry.day ?? "—") + " 天";
  return <Button accessibilityLabel={props.entry.mid ? "查看 " + props.entry.name + " 的空间" : props.entry.name}
    accessibilityDescription={"第 " + props.rank + " 名 " + extra()}
    disabled={!props.entry.mid} onPress={() => { if (props.entry.mid) props.open(props.entry.mid); }}
    style={{ width: "100%", minWidth: 0, minHeight: 60, borderRadius: 10, alignItems: "center",
      flexDirection: props.podium ? "column" : "row", justifyContent: props.podium ? "flex-end" : "flex-start",
      paddingVertical: 8, gap: props.podium ? 4 : 10 }}
    hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
    activeStyle={{ opacity: 0.7 }}>
    {!props.podium && <Rank value={props.rank} />}
    <UserAvatar src={props.entry.avatar} size={props.podium ? props.rank === 1 ? 50 : 42 : 38} />
    {props.podium && <Rank value={props.rank} />}
    <Text style={{ flex: props.podium ? undefined : 1, maxWidth: "100%", minWidth: 0, numberOfLines: 1,
      fontSize: 14, color: color.text }}>{props.entry.name}</Text>
    <Text style={{ color: color.secondary, fontSize: 13 }}>{extra()}</Text>
  </Button>;
}

export function CreatorRankings(props: {
  kind: Ranking; mid: string; revision?: number; hidden: boolean; open: (mid: string) => void;
}) {
  const guard = props.kind === "guards";
  const target = { mid: props.mid, roleRevision: props.revision ?? null };
  const levels = signal<Tier[]>([]);
  const create = (privilege: number | null) => {
    const list = createFilteredList<Entry, number, Page>({
      first: 1, key: entry => entry.id,
      next(page, index) {
        if (!guard && privilege === null) {
          // The refreshed root can remove or replace tiers. Keep their cached
          // pages until that refresh succeeds, then retire pending reads too.
          for (const [id, feed] of feeds) if (id !== null) {
            feed.list.dispose();
            feeds.delete(id);
          }
          levels.set(page.levels ?? []);
        }
        return guard && page.hasMore && index < 100 ? index + 1 : null;
      },
    });
    const read = (page: number) => host.call<Page>("vod.query", guard
      ? { action: "memberGuard", ...target, page } : { action: "upowerRank", ...target, privilege });
    return { list, privilege, read };
  };
  const initial = create(null);
  const feeds = new Map<number | null, typeof initial>([[null, initial]]);
  const current = signal(initial);
  const select = (privilege: number | null) => {
    if (initial.list.loading() || privilege === current().privilege) return;
    if (!feeds.has(privilege)) feeds.set(privilege, create(privilege));
    current().list.setVisible(false);
    current.set(feeds.get(privilege)!);
  };
  effect(() => {
    const { list, read } = current();
    list.setVisible(!props.hidden);
    if (!props.hidden && !list.started()) void list.load(read);
  });
  cleanup(() => { for (const feed of feeds.values()) feed.list.dispose(); });
  const refresh = () => void current().list.refresh();
  return <View accessibilityElementsHidden={props.hidden}
    style={{ flex: 1, flexDirection: "column", width: "100%", maxWidth: 760, alignSelf: "center", paddingHorizontal: 12, paddingBottom: 8,
      display: props.hidden ? "none" : "flex", gap: 6 }}>
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Scroll scrollbar={showScrollbars} horizontal style={{ flex: 1, minWidth: 0 }}>
        <Each of={levels().length > 1 ? levels() : []}>{(level, index) => {
          // Flutter uses the first tab for the unfiltered response, even if it carries a tier ID.
          const privilege = () => index() === 0 ? null : level().privilege;
          return <Tab label={(level().name || (index() === 0 ? "全部" : "档位 " + level().privilege)) + " (" + (level().count ?? 0) + ")"}
            disabled={initial.list.loading()} selected={current().privilege === privilege()} run={() => select(privilege())} />;
        }}</Each>
      </Scroll>
      <LibraryTool name="refresh" label={"刷新" + rankingNames[props.kind]} disabled={current().list.loading()} run={refresh} />
    </View>
    <Each of={!props.hidden ? [current()] : []}>{(feed) => {
      const { list } = feed();
      // The first three guards share one visible row and one position in the viewport.
      const rows = () => guard && list.items().length ? [list.items()[0], ...list.items().slice(3)] : list.items();
      const viewport = listViewport({ ...list, items: rows });
      return <>
        {!!list.items().length && <List {...viewport} each={rows()} keyExtractor={entry => entry.id}
          style={{ flex: 1 }} estimatedItemSize={62} onRefresh={refresh} refreshing={list.retaining()}>
          {(entry, index) => guard && index() === 0 ?
            <View style={{ flexDirection: "row", alignItems: "flex-end", paddingVertical: 10, gap: 4 }}>
              {[1, 0, 2].map(place => <View style={{ flex: 1, minWidth: 0 }}>
                {list.items()[place] && <Member entry={list.items()[place]} podium rank={place + 1} guard open={props.open} />}
              </View>)}
            </View> : <Member entry={entry()} rank={index() + (guard ? 3 : 1)} guard={guard} open={props.open} />}
        </List>}
        <LibraryFooter list={list} centerEmpty refreshEmpty={refresh} empty={guard ? "暂无舰队成员" : "暂无充电记录"} />
      </>;
    }}</Each>
  </View>;
}
