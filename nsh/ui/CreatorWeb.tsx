import { computed, host, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { ConfirmDialog } from "./ConfirmDialog";
import { Action, color, Tab, showScrollbars } from "./Controls";
import type { CreatorCollection } from "./CreatorCollections";
import type { DiscoveryVideo } from "./DiscoveryList";
import { createFilteredList } from "./FilteredList";

type Tag = { tid: number; specialType?: string | null; name: string; count?: number | null };
export type SpaceUpload = DiscoveryVideo & { history?: { progress: number; duration: number } };
type Page = { items: SpaceUpload[]; hasMore: boolean; count?: number | null; tags?: Tag[] };
const all: Tag = { tid: 0, name: "全部类型" };
const same = (a: Tag, b: Tag) => a.tid === b.tid && (a.specialType ?? null) === (b.specialType ?? null);

export function createWebPages(mid: string, revision: number | undefined, collection?: CreatorCollection) {
  const order = signal("pubdate");
  const reverse = signal(false);
  const tag = signal(all);
  const tags = signal<Tag[]>([]);
  const totalCount = signal<number | null>(null);
  const count = signal<number | null>(null);
  const total = () => Math.ceil((count() ?? 0) / 30);
  const page = signal(1);
  const editing = signal(false);
  let alive = true;
  // A jump starts a new list. Its cursor is relative to that page, including
  // retries, empty batches and any pages requested by the covered player.
  const first = signal(1);
  const list = createFilteredList<SpaceUpload, number, Page>({
    first: 1, key: item => item.bvid,
    next(result, index) {
      const number = first() + index - 1;
      if (index === 1 || result.items.length) page.set(number);
      if (result.count != null) count.set(result.count);
      if (!collection && index === 1) {
        if (same(tag(), all)) totalCount.set(count());
        if (result.tags?.length || (number === 1 && same(tag(), all))) tags.set(result.tags ?? []);
      }
      const canAdvance = count() == null ? index < 100 : number < total();
      return result.hasMore && canAdvance ? index + 1 : null;
    },
  });
  const replace = (start: number) => {
    if (!alive) return;
    editing.set(false);
    first.set(start);
    page.set(start);
    const target = { mid, roleRevision: revision ?? null };
    const query = collection
      ? { action: "creatorCollectionVideos", ...target, kind: collection.kind, id: collection.id, reverse: reverse() }
      : { action: "creatorVideos", ...target, order: order(), web: { tid: tag().tid, specialType: tag().specialType ?? null } };
    void list.load(index => host.call<Page>("vod.query", { ...query, page: start + index - 1 }));
  };
  const reload = () => {
    count.set(null);
    replace(1);
  };
  return {
    list, order, reverse, tags, tag, totalCount, count, total, page, first, editing, reload,
    jump(value: number) {
      if (!total() || list.loading()) return;
      replace(Math.max(1, Math.min(value, total())));
    },
    back() {
      if (!editing()) return false;
      editing.set(false);
      return true;
    },
    setVisible(visible: boolean) {
      if (!alive) return;
      list.setVisible(visible && !editing());
      if (visible && !list.started()) replace(1);
    },
    dispose() { alive = false; list.dispose(); },
  };
}

type Pages = ReturnType<typeof createWebPages>;

function JumpDialog(props: { pages: Pages }) {
  const { page, total, jump, back, editing } = props.pages;
  const input = signal(String(page()));
  const error = signal("");
  const submit = (text: string) => {
    if (!editing()) return;
    const value = text.trim();
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
      error.set("请输入有效页数");
      return;
    }
    jump(Number(value));
  };
  return <ConfirmDialog title="跳至" confirmLabel="跳转" cancel={back} confirm={() => submit(input())}>
    <Input accessibilityLabel="页数" autoFocus returnKeyType="go" value={input()} placeholder={`1 至 ${total()}`}
      onChange={({ value }) => { input.set(value); error.set(""); }} onSubmit={({ text }) => submit(text)}
      style={{ minWidth: 0, height: 44, paddingHorizontal: 12, borderRadius: 12,
        backgroundColor: color.background, color: color.text, placeholderColor: color.secondary }} />
    {!!error() && <Text style={{ color: color.error, fontSize: 13 }}>{error()}</Text>}
  </ConfirmDialog>;
}

export function WebPageBar(props: { pages: Pages; hidden: boolean }) {
  const { list, count, page, total, jump, editing, tag, tags, totalCount, reload } = props.pages;
  const filters = computed(() => {
    const options = tags();
    if (!options.length && same(tag(), all)) return [];
    const selected = tag();
    return [{ ...all, count: totalCount() }, ...options,
      ...(!same(selected, all) && !options.some(item => same(item, selected)) ? [selected] : [])];
  });
  return <>
    {count() != null && <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center",
      flexWrap: "wrap", gap: 4 }}>
      <Text style={{ color: color.secondary, fontSize: 13 }}>{"共 " + count() + " 视频"}</Text>
      {page() > total() && total() > 0 ? <Action label="返回末页" disabled={list.loading()} run={() => jump(total())} />
        : total() > 0 && <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Action quiet compact label="上一页" disabled={list.loading() || page() <= 1} run={() => jump(page() - 1)} />
        <Action compact label={page() + " / " + total()} accessibilityLabel="跳至指定页"
          disabled={list.loading()} run={() => editing.set(true)} />
        <Action quiet compact label="下一页" disabled={list.loading() || page() >= total()} run={() => jump(page() + 1)} />
      </View>}
    </View>}
    {!!filters().length && <Scroll scrollbar={showScrollbars} horizontal style={{ height: 44, flexShrink: 0 }}>
      <Each of={filters()}>{(item) => <Tab label={item().name + (item().count == null ? "" : " " + item().count)}
        selected={same(tag(), item())} run={() => {
          if (same(tag(), item())) return;
          tag.set(item());
          reload();
        }} />}
      </Each>
    </Scroll>}
    {!props.hidden && editing() && <JumpDialog pages={props.pages} />}
  </>;
}
