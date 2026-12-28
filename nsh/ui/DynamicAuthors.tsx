import { cleanup, effect, host, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { HomeIcon, LineIcon } from "./HomeIcon";
import { color } from "./Controls";
import { createFilteredList, listViewport } from "./FilteredList";
import { UserAvatar } from "./UserAvatar";

export type DynamicAuthor = { mid: string; name: string; avatar: string | null; updated: boolean };
type LiveAuthors = { count: number; items: (DynamicAuthor & { room: string })[] };
type Page = { items: DynamicAuthor[]; offset: string | null; live?: LiveAuthors };

export function createDynamicAuthors(revision: number, visible: () => boolean) {
  const live = signal<LiveAuthors | undefined>(undefined);
  const expanded = signal(false);
  const list = createFilteredList<DynamicAuthor, string | null, Page>({
    first: null, key: item => item.mid,
    next(page, offset) {
      if (offset === null) live.set(page.live);
      return page.offset;
    },
  });
  cleanup(list.dispose);
  list.setVisible(visible());
  effect(() => list.setVisible(visible()));
  const refresh = () => list.load(offset => host.call<Page>("vod.query", {
    action: "dynamicAuthors", roleRevision: revision, offset,
  }));
  void refresh();
  return { list, refresh, live, expanded };
}

function RefreshButton(props: { label: string; run: () => void }) {
  return <Button accessibilityLabel={props.label} onPress={props.run}
    style={{ height: 48, width: 48, alignSelf: "center", alignItems: "center", justifyContent: "center", borderRadius: 24 }}
    hoverStyle={{ backgroundColor: color.onSurface + "14" }} focusVisibleStyle={{ backgroundColor: color.onSurface + "1a" }}>
    <LineIcon path="M19 10A7 7 0 1 0 18.6 14 M19 5V10H14" stroke={color.onSurfaceVariant} size={24} />
  </Button>;
}

export function AuthorError(props: { retry: () => void }) {
  return <View style={{ width: 64 }}>
    <RefreshButton label="重新加载关注作者" run={props.retry} />
    <View style={{ flex: 1, justifyContent: "center" }}>
      <RefreshButton label="刷新关注作者" run={props.retry} />
    </View>
  </View>;
}

export function DynamicAuthors(props: {
  authors: ReturnType<typeof createDynamicAuthors>;
  selected: string;
  avatar?: string | null;
  ownMid?: string;
  open: (address: string) => void;
  select: (author: DynamicAuthor | "own" | "all") => void;
  openCreator: (mid: string) => void;
}) {
  const { list, live, expanded } = props.authors;
  const retry = () => void list.load();
  const openOwn = () => { if (props.ownMid) props.openCreator(props.ownMid); };
  const shortcuts = <View>
    <Button accessibilityLabel="关注直播" selected={expanded()} onPress={() => expanded.set(!expanded())}
      style={{ height: 60, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ fontSize: 13, color: color.primary }}>{"Live(" + (live()?.count ?? 0) + ")"}</Text>
      <LineIcon path={expanded() ? "M6 15L12 9L18 15" : "M6 9L12 15L18 9"} stroke={color.primary} size={12} />
    </Button>
    <Each of={expanded() ? live()?.items ?? [] : []}>{item => {
      const open = () => props.openCreator(item().mid);
      return <View role="button" focusable accessibilityLabel={"观看" + item().name + "的直播"}
        onPress={() => props.open("live" + item().room)} onLongPress={open} onContextMenu={open}
        style={{ height: 76, alignItems: "center", justifyContent: "center", gap: 4 }}>
        <View>
          <UserAvatar src={item().avatar} size={38} />
          <Text style={{ position: "absolute", right: -10, top: -5, borderRadius: 8, paddingHorizontal: 4,
            backgroundColor: color.secondaryContainer + "bf", color: color.onSecondaryContainer, fontSize: 10 }}>Live</Text>
        </View>
        <Text style={{ maxWidth: 56, numberOfLines: 2, fontSize: 12.5, lineHeight: 14, textAlign: "center",
          color: color.outline }}>{item().name}</Text>
      </View>;
    }}</Each>
    {(["all", "own"] as const).map(id => (
      <View role="button" focusable accessibilityLabel={id === "all" ? "全部动态" : "我的动态"}
        accessibilityState={{ selected: props.selected === id }} onLongPress={id === "own" ? openOwn : undefined}
        onContextMenu={id === "own" ? openOwn : undefined}
        onPress={() => props.select(id)} style={{ height: 76, alignItems: "center", justifyContent: "center", gap: 4 }}>
        {id === "own" ? <UserAvatar src={props.avatar} size={38} /> : <View style={{ width: 38, height: 38, borderRadius: 19,
          backgroundColor: color.primaryContainer, alignItems: "center", justifyContent: "center" }}>
          <HomeIcon name="dynamics" stroke={color.onPrimaryContainer} />
        </View>}
        <Text style={{ fontSize: 12.5, color: props.selected === id ? color.primary : color.outline }}>
          {id === "all" ? "全部动态" : "我"}
        </Text>
      </View>
    ))}
  </View>;
  return <>
    {!!list.error() && !list.items().length ? <AuthorError retry={retry} /> : <View style={{ width: 64 }}>
      {!!list.error() && <RefreshButton label="重新加载关注作者" run={retry} />}
      <Each of={[list.position()]}>{() => {
        const viewport = listViewport(list);
        return <List {...viewport} header={shortcuts} each={list.items()} keyExtractor={item => item.mid}
          estimatedItemSize={76} style={{ flex: 1 }} contentStyle={{ paddingBottom: 200 }}>
          {item => {
            const open = () => props.openCreator(item().mid);
            const selected = () => props.selected === item().mid;
            return <View role="button" focusable accessibilityLabel={"筛选" + item().name + "的动态"}
              accessibilityState={{ selected: selected() }} accessibilityHint="长按查看空间"
              onLongPress={open} onContextMenu={open} onPress={() => props.select(item())}
              style={{ height: 76, alignItems: "center", justifyContent: "center", gap: 4,
                opacity: selected() || props.selected === "all" ? 1 : 0.6 }}>
              <View>
                <UserAvatar src={item().avatar} size={38} />
                {item().updated && !selected() && <View style={{ position: "absolute", right: 0, top: 0, width: 8,
                  height: 8, borderRadius: 4, backgroundColor: color.primary }} />}
              </View>
              <Text style={{ maxWidth: 56, numberOfLines: 2, fontSize: 12.5, lineHeight: 14, textAlign: "center",
                color: selected() ? color.primary : color.outline }}>{item().name}</Text>
            </View>;
          }}
        </List>;
      }}</Each>
    </View>}
  </>;
}
