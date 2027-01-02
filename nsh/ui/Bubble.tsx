import { batch, cleanup, effect, host, List, Scroll, signal, Text, View, type ListRef, type Signal } from "nsh";
import { Button } from "nsh/base";
import { Action, BackButton, color, Tab, showScrollbars } from "./Controls";
import { createFilteredList, listViewport } from "./FilteredList";
import { LibraryFooter } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { SheetChoice, VideoSheet } from "./VideoSheet";

type Post = { id: string; title: string; time: string | null };
type Catalog = {
  title: string | null; categories: { id: string; name: string }[];
  sorts: { value: number; name: string }[]; sort: number | null;
};
type Page = { items: Post[]; received: number; total: number | null; catalog: Catalog | null };

function createFeed(id: string, revision: number | undefined, category: string | null, sort: number | null,
  publish: (catalog: Catalog) => void) {
  let rows: ListRef | undefined;
  let received = 0;
  let total: number | null = null;
  const list = createFilteredList<Post, number, Page>({
    first: 1, key: post => post.id,
    next(result, page) {
      // Only a committed first page of the default tab owns the directory.
      if (page === 1 && category === null && result.catalog) publish(result.catalog);
      received = (page === 1 ? 0 : received) + result.received;
      if (page === 1 || result.total != null) total = result.total;
      return result.received && (total === null || received < total) && page < 100 ? page + 1 : null;
    },
  });
  const read = (page: number) => host.call<Page>("vod.query", {
    action: "bubble", id, category, sort, page, roleRevision: revision ?? null,
  });
  return {
    category, sort, list,
    setVisible(visible: boolean) {
      list.setVisible(visible);
      if (visible && !list.started()) void list.load(read);
    },
    register(ref: ListRef) { rows = ref; },
    top() { if (list.items().length) rows?.scrollToIndex({ index: 0, animated: true }); },
  };
}

type Feed = ReturnType<typeof createFeed>;

function Posts(props: { feed: Feed; visible: boolean; columns: number; openPost: (id: string) => void }) {
  const { list, register, setVisible } = props.feed;
  effect(() => setVisible(props.visible));
  cleanup(list.dispose);
  const viewport = listViewport(list, () => props.columns, 5);
  return <View accessibilityElementsHidden={!props.visible} style={{ flex: 1, minHeight: 0,
    flexDirection: "column", display: props.visible ? "flex" : "none" }}>
    {!!list.items().length && <List {...viewport} ref={register} testID={"bubble-posts-" + (props.feed.category ?? "all")}
      each={list.items()} keyExtractor={post => post.id} numColumns={props.columns} estimatedItemSize={56}
      style={{ flex: 1 }} onRefresh={list.refresh} refreshing={list.retaining()}>
      {post => <Button accessibilityLabel={post().title} accessibilityDescription={post().time ?? undefined}
        onPress={() => props.openPost(post().id)} hoverStyle={{ backgroundColor: color.surface }}
        focusVisibleStyle={{ backgroundColor: color.divider }} activeStyle={{ backgroundColor: color.divider }}
        style={{ height: 56, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16,
          borderBottomWidth: 1, borderBottomColor: color.divider }}>
        <Text style={{ flex: 1, minWidth: 0, fontSize: 15, numberOfLines: 1, color: color.text }}>{post().title}</Text>
        {!!post().time && <Text style={{ maxWidth: "38%", numberOfLines: 1, fontSize: 13, color: color.secondary }}>{post().time}</Text>}
      </Button>}
    </List>}
    <LibraryFooter list={list} empty="暂无帖子" centerEmpty refreshEmpty={list.refresh} />
  </View>;
}

export function Bubble(props: {
  id: string; revision?: number; hidden: boolean; sorting: Signal<boolean>;
  goBack: () => void; openPost: (id: string) => void;
}) {
  const { id, revision, sorting } = props;
  const catalog = signal<Catalog | null>(null);
  const categories = () => catalog()?.categories ?? [];
  const columns = signal(1);
  const close = () => sorting.set(false);
  cleanup(close);
  const publish = (next: Catalog) => batch(() => {
    close();
    const previous = categories();
    if (catalog() && (previous.length !== next.categories.length ||
        previous.some((tab, index) => tab.id !== next.categories[index].id))) {
      const root = feeds()[0];
      root.top();
      feeds.set([root]);
      current.set(root);
    }
    catalog.set(next);
  });
  const root = createFeed(id, revision, null, null, publish);
  const feeds = signal<Feed[]>([root]);
  const current = signal(root);
  const select = (category: string | null) => {
    if (category === current().category) return current().top();
    let next = feeds().find(feed => feed.category === category);
    if (!next) {
      next = createFeed(id, revision, category, current().sort, publish);
      feeds.set([...feeds(), next]);
    }
    current.set(next);
  };
  const sort = (value: number) => batch(() => {
    close();
    if (value === catalog()?.sort) return;
    const next = createFeed(id, revision, null, value, publish);
    catalog.set(null);
    feeds.set([next]);
    current.set(next);
  });

  return <View style={{ flexDirection: "column", flex: 1, minHeight: 0, width: "100%", maxWidth: 1200, alignSelf: "center" }}
    onLayout={({ bounds }) => { if (bounds.size.width > 0) columns.set(Math.ceil(bounds.size.width / 600)); }}>
    <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 12, minHeight: 58, gap: 6 }}>
      {!props.hidden && <BackButton run={props.goBack} />}
      <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, color: color.text, fontSize: 20, fontWeight: "700" }}>
        {(catalog()?.title ?? "") + "小站"}
      </Text>
      <LibraryTool name="refresh" label="刷新小站" disabled={current().list.loading()} run={() => current().list.refresh()} />
    </View>
    {!!categories().length && <Scroll scrollbar={showScrollbars} horizontal style={{ height: 44, flexShrink: 0 }} contentStyle={{ paddingHorizontal: 8 }}>
      <Each of={categories()} key={item => item.id}>{(item, index) => {
        const category = () => index() === 0 ? null : item().id;
        return <Tab label={item().name} selected={current().category === category()} run={() => select(category())} />;
      }}</Each>
    </Scroll>}
    <Each of={feeds()}>{item => <Posts feed={item()} visible={!props.hidden && current() === item()}
      columns={columns()} openPost={props.openPost} />}</Each>
    {!!catalog()?.sorts.length && <View style={{ alignSelf: "flex-end", padding: 12 }}>
      <Action label="排序" run={() => sorting.set(true)} />
    </View>}
    {!props.hidden && sorting() && catalog() && <VideoSheet title="排序" dismiss="关闭排序" close={close}>
      <Each of={catalog()!.sorts}>{option => <SheetChoice label={option().name} title={option().name}
        selected={option().value === catalog()?.sort} run={() => sort(option().value)} />}</Each>
    </VideoSheet>}
  </View>;
}
