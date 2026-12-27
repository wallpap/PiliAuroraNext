import { cleanup, host, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, Loading } from "./Controls";
import { FolderSummary } from "./Favorites";
import { folderKey, type Folder } from "./FavoritesSession";
import { createRouteList, listViewport } from "./FilteredList";
import type { Preview } from "./Gallery";
import { LineIcon } from "./HomeIcon";

type FolderPage = { items: Folder[]; hasMore: boolean; total: number | null };

export function createCreatorFavorites(mid: string, revision?: number) {
  const section = (collected: boolean) => {
    const expanded = signal(true);
    const total = signal<number | null>(null);
    const feed = createRouteList<Folder>(folderKey, async (page): Promise<FolderPage> => {
      const position = feed.list.position();
      const result = await host.call<FolderPage>("vod.query", {
        action: "folderDirectory", mid, collected, page, roleRevision: revision ?? null,
      });
      if (page === 1 && position === feed.list.position() && feed.list.started()) total.set(result.total ?? null);
      return result;
    });
    cleanup(feed.dispose);
    return { ...feed, expanded, total, collected, name: collected ? "订阅" : "收藏夹" };
  };
  const folders = section(false);
  const subscriptions = section(true);
  const sections = [folders, subscriptions];
  const loading = () => sections.some((part) => part.expanded() && part.list.loading());
  const refresh = () => {
    if (loading()) return;
    for (const part of sections) part.reload();
  };
  return {
    label: "刷新空间收藏", loading, refreshing: loading, refresh, sections,
    setVisible(visible: boolean) { for (const part of sections) part.setVisible(visible && part.expanded()); },
    changed(section: "favorites" | "subscriptions") {
      (section === "favorites" ? folders : subscriptions).reload();
    },
  };
}

export function CreatorFavorites(props: {
  session: ReturnType<typeof createCreatorFavorites>; width: number; preview: Preview;
  select: (folder: Folder) => void;
}) {
  const columns = () => props.width >= 660 ? 2 : 1;
  return <Each of={props.session.sections}>{(section) => {
    const { name, expanded, list, total, collected } = section();
    return <>
      <Button accessibilityLabel={name} expanded={expanded()} onPress={() => expanded.set(!expanded())}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 8,
          backgroundColor: color.surface, borderRadius: 10 }}
        hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
        <LineIcon path={expanded() ? "M6 15L12 9 18 15" : "M6 9L12 15 18 9"} stroke={color.secondary} size={18} />
        <Text style={{ fontSize: 14, color: color.text }}>{name}</Text>
        {total() != null && <Text style={{ fontSize: 13, color: color.secondary }}>{String(total())}</Text>}
      </Button>
      <Each of={expanded() ? [list.position()] : []}>{() => {
        const viewport = listViewport(list, columns);
        return <List each={list.items()} viewport="parent" numColumns={columns()} keyExtractor={folderKey}
          onViewableItemsChange={viewport.onViewableItemsChange} estimatedItemSize={94} contentStyle={{ columnGap: 16 }}>
          {(row) => {
            const preview = () => { if (row().cover) props.preview([row().cover!], 0); };
            const kind = () => row().kind === "season" ? "合集" : "收藏夹";
            return <View role="button" focusable accessibilityLabel={kind() + " · " + row().title}
              accessibilityDescription={row().invalid ? "已失效" : row().count + " 项"} disabled={!!row().invalid}
              onPress={() => { if (!row().invalid) props.select(row()); }} onLongPress={preview} onContextMenu={preview}
              style={{ minWidth: 0, minHeight: 94, justifyContent: "center", borderRadius: 10, opacity: row().invalid ? 0.6 : 1 }}
              hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
              <FolderSummary row={row()} space subscribed={collected} />
            </View>;
          }}
        </List>;
      }}</Each>
      {expanded() && <>
        {list.error() ? <>
          <Text style={{ color: color.secondary }}>{list.error()}</Text>
          <Action quiet label="重试" accessibilityLabel={"重试加载" + name} run={() => void list.load()} />
        </> : list.loading() ? <Loading label={"正在读取" + name + "…"} />
          : !list.items().length && <Text style={{ color: color.secondary, textAlign: "center" }}>{"暂无" + name}</Text>}
      </>}
    </>;
  }}</Each>;
}
