import { cleanup, effect, host, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { BackButton, color, showScrollbars } from "./Controls";
import { DynamicPicker } from "./DynamicPicker";
import { createNumberedList, createRouteList, listViewport } from "./FilteredList";
import { LineIcon } from "./HomeIcon";
import { LibraryFooter } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { compactCount } from "./VideoRow";
import { VideoTool } from "./VideoTool";

export type Topic = { id: string; name: string };
export type TopicRoute = "list" | Topic | null;
type TopicItem = Topic & { views: number; discuss: number };
type Kind = "like" | "favorite";
type Reaction = { active: boolean; count: number };
type TopicInfo = Omit<TopicItem, "id"> & { description?: string; like?: Reaction; favorite?: Reaction };
type Receipt = { state: "applied" | "unknown" } | { state: "rejected"; message: string };

// A topic can occur in multiple nested posts. Keep its header while any panel
// is mounted or awaiting a write, scoped to one main-account revision.
export function createTopicHeaders(revision?: number) {
  const headers = new Map<string, ReturnType<typeof create>>();
  function create(id: string) {
    const info = signal<TopicInfo | null>(null);
    const error = signal("");
    const reading = signal(false);
    const uncertain = signal(false);
    const saving = { like: signal(false), favorite: signal(false) };
    const busy = () => reading() || saving.like() || saving.favorite();
    let readers = 0;
    const current = () => headers.get(id) === header;
    const release = () => {
      if (!readers && !saving.like() && !saving.favorite() && current()) headers.delete(id);
    };
    const load = async () => {
      if (!current() || busy()) return;
      reading.set(true);
      error.set("");
      try {
        const result = await host.call<TopicInfo>("vod.query", {
          action: "dynamicTopic", id, roleRevision: revision ?? null,
        });
        if (!current()) return;
        info.set(result);
        uncertain.set(false);
      } catch (cause) {
        if (current()) error.set(cause instanceof Error ? cause.message : "读取话题失败");
      } finally {
        if (current()) reading.set(false);
      }
    };
    const disabled = (kind: Kind) => revision === undefined || reading() || uncertain() || saving[kind]();
    const toggle = async (kind: Kind) => {
      const before = info()?.[kind];
      if (!before || !current() || disabled(kind)) return;
      const active = !before.active;
      saving[kind].set(true);
      error.set("");
      try {
        const receipt = await host.call<Receipt>("vod.query", {
          action: "setTopicReaction", id, kind, active, roleRevision: revision,
        });
        if (!current()) return;
        if (receipt.state === "applied") {
          // Merge against the latest header so a concurrent favorite survives a like.
          const count = Math.max(0, before.count + (active ? 1 : -1));
          info.set({ ...info()!, [kind]: { active, count } });
        } else if (receipt.state === "rejected") {
          error.set(receipt.message);
        } else uncertain.set(true);
      } catch {
        if (current()) uncertain.set(true);
      } finally {
        saving[kind].set(false);
        release();
      }
    };
    const retain = () => {
      ++readers;
      cleanup(() => { --readers; release(); });
    };
    const header = { info, error, uncertain, busy, disabled, load, toggle, retain };
    return header;
  }
  return {
    acquire(id: string) {
      let header = headers.get(id);
      if (!header) {
        header = create(id);
        headers.set(id, header);
        void header.load();
      }
      header.retain();
      return header;
    },
    dispose: () => headers.clear(),
  };
}

export function TopicStats(props: { header: ReturnType<ReturnType<typeof createTopicHeaders>["acquire"]> }) {
  const { info, disabled, toggle } = props.header;
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
    <Text style={{ flex: 1, color: color.secondary, fontSize: 13 }}>
      {compactCount(info()!.views) + " 浏览 · " + compactCount(info()!.discuss) + " 讨论"}
    </Text>
    {info()!.like && info()!.favorite && <View style={{ width: 118, flexDirection: "row" }}>
      {(["like", "favorite"] as const).map(kind => {
        const state = () => info()![kind]!;
        return <VideoTool icon={kind === "like" ? "like" : "star"} selected={state().active}
          label={(state().active ? "取消" : "") + (kind === "like" ? "点赞话题" : "收藏话题")}
          caption={compactCount(state().count)} disabled={disabled(kind)} run={() => void toggle(kind)} />;
      })}
    </View>}
  </View>;
}

export function TopicIcon() {
  return <LineIcon path="M10 3L6 21 M18 3L14 21 M4 9H21 M3 15H20" size={20} stroke={color.onSurface} />;
}

function TopicRow(props: { item: TopicItem; action: string; select: (topic: Topic) => void }) {
  return <Button accessibilityLabel={props.action + props.item.name}
    onPress={() => props.select({ id: props.item.id, name: props.item.name })}
    hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
    style={{ minHeight: 64, padding: 10, gap: 6, flexDirection: "row", alignItems: "flex-start" }}>
    <TopicIcon />
    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
      <Text style={{ color: color.text, fontSize: 14, lineHeight: 20 }}>{props.item.name}</Text>
      <Text style={{ color: color.secondary, fontSize: 13 }}>
        {compactCount(props.item.views) + "浏览 · " + compactCount(props.item.discuss) + "讨论"}
      </Text>
    </View>
  </Button>;
}

export function RecommendedTopics(props: {
  revision: number | null; hidden: boolean; goBack: () => void; select: (topic: Topic) => void;
}) {
  const revision = props.revision;
  const session = createRouteList<TopicItem>(item => item.id, () => host.call("vod.query", {
    action: "recommendedTopics", recommendRevision: revision,
  }));
  const { list } = session;
  cleanup(session.dispose);
  effect(() => session.setVisible(!props.hidden));
  return <View accessibilityElementsHidden={props.hidden} style={{ flex: 1, display: props.hidden ? "none" : "flex",
    width: "100%", maxWidth: 752, alignSelf: "center", paddingHorizontal: 12 }}>
    <View style={{ height: 48, flexDirection: "row", alignItems: "center" }}>
      {!props.hidden && <BackButton run={props.goBack} />}
      <Text style={{ flex: 1, color: color.text, fontWeight: "600", fontSize: 17 }}>话题</Text>
      <LibraryTool name="refresh" label="刷新推荐话题" disabled={list.loading()} run={list.refresh} />
    </View>
    <List scrollbar={showScrollbars} testID="recommended-topics" each={list.items()} keyExtractor={item => item.id}
      estimatedItemSize={64} style={{ flex: 1 }} onRefresh={list.refresh} refreshing={list.retaining() && list.loading()}>
      {item => <TopicRow item={item()} action="查看话题" select={props.select} />}
    </List>
    <LibraryFooter list={list} empty="暂无推荐话题" loading="正在加载话题…" />
  </View>;
}

// Keep the last search and its loaded pages only for this composer. Changing
// the input invalidates the old reader immediately, before the debounce runs.
export function createTopicSearch(revision: number) {
  const list = createNumberedList<TopicItem>(item => item.id);
  const input = signal("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pause = () => {
    clearTimeout(timer);
    list.setVisible(false);
  };
  cleanup(() => { pause(); list.dispose(); });
  const search = (value: string, debounce = false) => {
    pause();
    input.set(value);
    const keyword = value.trim();
    void list.load(page => host.call("vod.query", { action: "searchPublishTopics", keyword, page, roleRevision: revision }));
    if (debounce && keyword) timer = setTimeout(() => list.setVisible(true), 300);
    else list.setVisible(true);
  };
  return { input, list, search, pause };
}

export function TopicPicker(props: {
  lookup: ReturnType<typeof createTopicSearch>; select: (topic: Topic) => void; cancel: () => void;
}) {
  const { input, list, search, pause } = props.lookup;
  if (!list.started()) search("");
  else list.setVisible(true);
  cleanup(pause);
  return <DynamicPicker kind="topic" input={input} search={search} expanded={list.position().firstVisible > 0} cancel={props.cancel}>
    <Each of={[list.position()]}>{() => {
      const position = list.position();
      return <List testID="topic-results" {...listViewport(list)} each={list.items()} keyExtractor={item => item.id}
        keyboardDismissMode="on-drag" estimatedItemSize={64} style={{ flex: 1 }}>
        {item => <TopicRow item={item()} action="选择话题" select={topic => {
          if (list.position() === position) props.select(topic);
        }} />}
      </List>;
    }}</Each>
    <LibraryFooter list={list} empty="没有找到话题" loading="正在查找话题…" />
  </DynamicPicker>;
}
