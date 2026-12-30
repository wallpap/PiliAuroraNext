import { cleanup, effect, host, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { BackButton, color } from "./Controls";
import { DynamicPicker } from "./DynamicPicker";
import { createNumberedList, createRouteList, listViewport } from "./FilteredList";
import { LineIcon } from "./HomeIcon";
import { LibraryFooter } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { compactCount } from "./VideoRow";

export type Topic = { id: string; name: string };
export type TopicRoute = "list" | Topic | null;
type TopicItem = Topic & { views: number; discuss: number };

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
    <List testID="recommended-topics" each={list.items()} keyExtractor={item => item.id}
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
