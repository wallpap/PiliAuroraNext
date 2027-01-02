import { Canvas, cleanup, computed, effect, host, Image, List, Overlay, signal, Text, untracked, View, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { color, showScrollbars } from "./Controls";
import { createFilteredList, listViewport } from "./FilteredList";
import type { Preview } from "./Gallery";
import { LineIcon } from "./HomeIcon";
import { LibraryFooter } from "./LibraryControls";
import { likePath, Surface } from "./Paint";
import { compactCount } from "./VideoRow";

type Opus = { id: string; content: string; cover: string | null; ratio: number; likes: string | null };
type Page = { items: Opus[]; offset: string | null };
const key = (item: Opus) => item.id;

export function createCreatorOpus(mid: string, revision?: number) {
  const filter = signal("all");
  const expanded = signal(false);
  let alive = true;
  let page = 1;
  const list = createFilteredList<Opus, string | null, Page>({
    first: null, key,
    // Only committed pages advance the page number. The offset alone identifies a cycle.
    next(result) {
      if (!result.offset || page >= 100) return null;
      ++page;
      return result.offset;
    },
  });
  list.setVisible(false);
  const start = () => {
    page = 1;
    const selected = filter();
    void list.load((offset) => host.call("vod.query", {
      action: "creatorOpus", mid, roleRevision: revision ?? null, page, offset, filter: selected,
    }));
  };
  const reload = () => { if (alive && list.started()) start(); };
  const dispose = () => { alive = false; list.dispose(); };
  cleanup(dispose);
  return {
    list, reload, dispose, filter, expanded,
    back() {
      if (!expanded()) return false;
      expanded.set(false);
      return true;
    },
    setFilter(value: string) {
      if (!alive || value === filter()) return;
      filter.set(value);
      reload();
    },
    setVisible(visible: boolean) {
      if (!alive) return;
      list.setVisible(visible);
      if (visible && !list.started()) start();
    },
  };
}

function Likes(props: { value: string; overlay?: boolean }) {
  const ink = () => props.overlay ? "#ffffff" : color.secondary;
  const caption = () => Number.isFinite(Number(props.value)) ? compactCount(Number(props.value)) : props.value;
  return <View style={{ flexDirection: "row", gap: 2, alignItems: "center", paddingHorizontal: 8,
    paddingBottom: props.overlay ? 4 : 8 }}>
    <LineIcon path={likePath} stroke={ink()} size={13} />
    <Text style={{ color: ink(), fontSize: 12 }}>{caption()}</Text>
  </View>;
}

function OpusCard(props: { item: Opus; preview: Preview; select: (id: string) => void }) {
  const preview = () => { if (props.item.cover) props.preview([props.item.cover], 0); };
  return <View role="button" focusable accessibilityLabel={props.item.content || "查看图文 " + props.item.id}
    accessibilityDescription={props.item.likes ? props.item.likes + " 赞" : undefined} onPress={() => props.select(props.item.id)}
    onLongPress={preview} onContextMenu={preview} activeStyle={{ opacity: 0.75 }} hoverStyle={{ opacity: 0.9 }}
    focusVisibleStyle={{ borderColor: color.accent, borderWidth: 1 }}
    style={{ backgroundColor: color.surface, borderRadius: 6, overflow: "hidden", minHeight: 44 }}>
    {props.item.cover && <View style={{ width: "100%", aspectRatio: 1 / props.item.ratio }}>
      <Image src={props.item.cover} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      {props.item.likes && <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 45, justifyContent: "flex-end" }}>
        <Canvas accessible={false} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0,
          pointerEvents: "none" }} draw={(cx, { width, height }) => {
          const shade = cx.createLinearGradient(0, 0, 0, height);
          shade.addColorStop(0, "#00000000");
          shade.addColorStop(1, "#0000008a");
          cx.fillStyle = shade;
          cx.fillRect(0, 0, width, height);
        }} />
        <Likes value={props.item.likes} overlay />
      </View>}
    </View>}
    {!!props.item.content && <Text style={{ paddingHorizontal: 8, paddingVertical: 10, color: color.text,
      fontSize: 14, lineHeight: 20, numberOfLines: props.item.cover ? 4 : 6 }}>{props.item.content}</Text>}
    {!props.item.cover && props.item.likes && <Likes value={props.item.likes} />}
  </View>;
}

const gap = 12;
// Independent parent-scrolled lists let short cards pack beneath one another.
// Estimate the next free slot from the cover height and the capped text lines.
function waterfall(items: Opus[], width: number) {
  const count = Math.max(1, Math.ceil(width / (240 + gap)));
  const cardWidth = (width + gap) / count - gap;
  const columns = Array.from({ length: count }, () => ({ height: 0, items: [] as Opus[] }));
  for (const item of items) {
    const column = columns.reduce((a, b) => a.height <= b.height ? a : b);
    column.items.push(item);
    const lines = Math.min(item.cover ? 4 : 6, Math.ceil(item.content.length * 14 / Math.max(1, cardWidth - 16)));
    const media = item.cover ? cardWidth * item.ratio : item.likes ? 24 : 0;
    column.height += gap + Math.max(44, media + (lines ? lines * 20 + 20 : 0));
  }
  return columns;
}

type Filter = { value: string; label: string };
const all = { value: "all", label: "全部图文" };

function FilterPicker(props: { options: Filter[]; current: Filter; session: ReturnType<typeof createCreatorOpus> }) {
  const { expanded, setFilter } = props.session;
  const close = () => expanded.set(false);
  cleanup(close);
  let anchor: ViewRef | undefined;
  return <View style={{ alignItems: "flex-end" }}>
    <Button ref={(node) => { anchor = node; }} accessibilityLabel="图文筛选" accessibilityDescription={props.current.label}
      expanded={expanded()} hasPopup onPress={() => expanded.set(!expanded())}
      hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ borderColor: color.accent }}
      style={{ minHeight: 44, maxWidth: "100%", paddingHorizontal: 12, gap: 6, flexDirection: "row", alignItems: "center",
        backgroundColor: color.surface, borderRadius: 16, borderWidth: 1, borderColor: "transparent" }}>
      <LineIcon path="M3 6H21 M3 12H15 M3 18H9" stroke={color.accent} size={20} />
      <Text style={{ flexShrink: 1, numberOfLines: 1, fontSize: 14, color: color.text }}>{props.current.label}</Text>
    </Button>
    {expanded() && <Overlay anchor={anchor} margin={12} offset={4} onCancel={close} onPressOutside={close}
      style={{ width: 224, height: Math.min(5, props.options.length) * 46 + 12, padding: 6,
        backgroundColor: color.surface, borderRadius: 12 }}>
      <List scrollbar={showScrollbars} each={props.options} keyExtractor={(entry) => entry.value} estimatedItemSize={46} style={{ flex: 1 }}>
        {(entry) => {
          const selected = () => entry().value === props.current.value;
          return <Button accessibilityLabel={"图文筛选：" + entry().label} selected={selected()}
            onPress={() => { const value = entry().value; close(); setFilter(value); }}
            hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ borderColor: color.accent }}
            style={{ height: 46, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8,
              borderWidth: 1, borderColor: "transparent" }}>
            {selected() && <Surface kind="selection" />}
            <Text style={{ numberOfLines: 1, fontSize: 14, color: selected() ? color.accent : color.text }}>{entry().label}</Text>
          </Button>;
        }}
      </List>
    </Overlay>}
  </View>;
}

export function CreatorOpus(props: {
  session: ReturnType<typeof createCreatorOpus>; width: number; preview: Preview;
  select: (id: string) => void; filters: readonly Filter[];
}) {
  const { list, filter, setFilter } = props.session;
  const filters = computed(() => [all, ...props.filters.filter((option) => option.value !== all.value)]);
  const current = computed(() => filters().find((option) => option.value === filter()));
  effect(() => {
    if (!current()) untracked(() => setFilter(all.value));
  });
  const columns = computed(() => waterfall(list.items(), props.width));
  return <>
    {filters().length > 1 && <FilterPicker options={filters()} current={current() ?? all} session={props.session} />}
    <Each of={[list.position()]}>{() => {
      const owner = list.position();
      return <View style={{ flexDirection: "row", alignItems: "flex-start", gap }}>
        <Each of={columns()} key="index">{(column) => {
          const position = { firstVisible: 0 };
          const viewport = listViewport({
            position: () => list.position() === owner ? position : list.position(),
            items: () => column().items, prefetch: list.prefetch,
          });
          return <List each={column().items} keyExtractor={key} viewport="parent" style={{ flex: 1, minWidth: 0 }}
            estimatedItemSize={240} contentStyle={{ gap }} onViewableItemsChange={viewport.onViewableItemsChange}>
            {(item) => <OpusCard item={item()} preview={props.preview} select={props.select} />}
          </List>;
        }}</Each>
      </View>;
    }}</Each>
    <LibraryFooter list={list} empty="暂无图文" />
  </>;
}
