import { effect, List, signal, untracked, View, type InputRef, type ListRef, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { BackButton, color, Tab, showScrollbars } from "./Controls";
import { HomeIcon } from "./HomeIcon";
import { toolStyle } from "./HomeNavigation";
import { createArchive } from "./CreatorArchive";
import type { AuthorChecks } from "./DiscoveryList";
import { createTimeline, TimelineRows } from "./Dynamics";
import { listViewport } from "./FilteredList";
import type { Preview } from "./Gallery";
import { LibraryEmpty, LibraryFooter } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { VideoRow } from "./VideoRow";

type SearchProps = {
  mid: string; name: string; revision?: number; checks: AuthorChecks; filterRevision: number; hidden: boolean;
  preview: Preview; open: (address: string) => void; openCreator: (mid: string) => void;
  select: (id: string) => void; close: () => void;
};

export function CreatorSearch(props: SearchProps) {
  const input = signal("");
  const submitted = signal<{ keyword: string; id: number } | null>(null);
  const dynamics = signal(false);
  let field: InputRef | undefined;
  let serial = 0;
  const edit = (value: string) => {
    input.set(value);
    submitted.set(null);
  };
  const clear = () => {
    if (!input()) return props.close();
    edit("");
    field?.focus();
  };
  const submit = (text: string) => {
    const keyword = text.trim();
    if (!keyword) return;
    field?.blur();
    submitted.set({ keyword, id: ++serial });
  };
  return <View accessibilityElementsHidden={props.hidden} style={{ display: props.hidden ? "none" : "flex",
    flex: 1, flexDirection: "column", width: "100%", maxWidth: 792, alignSelf: "center", paddingHorizontal: 8, gap: 8 }}>
    <View style={{ flexDirection: "row", height: 60, gap: 4, alignItems: "center" }}>
      {!props.hidden && <BackButton run={props.close} />}
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", borderRadius: 24, backgroundColor: color.surface }}>
        <Input ref={(node) => { field = node; }} autoFocus accessibilityLabel="空间搜索关键词" placeholder="搜索"
          value={input()} maxLength={120} returnKeyType="search" onChange={({ value }) => edit(value)}
          onSubmit={({ text }) => submit(text)}
          style={{ flex: 1, minWidth: 0, minHeight: 48, paddingLeft: 16,
            color: color.text, backgroundColor: "transparent", placeholderColor: color.secondary }} />
        <Button accessibilityLabel="清空" onPress={clear} style={toolStyle}><HomeIcon name="clear" /></Button>
      </View>
      <LibraryTool name="search" label="搜索" disabled={!input().trim()} run={() => submit(input())} />
    </View>
    {!submitted() && <LibraryEmpty message={"搜索「" + (props.name || "UID " + props.mid) + "」的动态、视频"} />}
    <Each of={submitted() ? [submitted()!] : []} key={(query) => query.id}>
      {(query) => <SearchResults {...props} keyword={query().keyword} dynamics={dynamics} />}
    </Each>
  </View>;
}

function SearchResults(props: SearchProps & { keyword: string; dynamics: Signal<boolean> }) {
  const { mid, keyword, revision, dynamics } = props;
  const archive = createArchive(mid, revision);
  const posts = createTimeline({ search: { mid, keyword } }, revision, props.checks, null);
  const width = signal(0);
  const columns = () => width() >= 660 ? 2 : 1;
  let videos: ListRef | undefined;
  let timeline: ListRef | undefined;
  const choose = (showPosts: boolean) => {
    if (dynamics() !== showPosts) dynamics.set(showPosts);
    else (showPosts ? timeline : videos)?.scrollToIndex({ index: 0, animated: true });
  };
  // Both counts belong to this submission. Only the visible result list may
  // start another page, including backfill after a page of filtered entries.
  archive.order.set("relevance");
  archive.search(keyword);
  void posts.loadPage(true);
  let filter = props.filterRevision;
  effect(() => {
    archive.setVisible(!props.hidden && !dynamics());
    posts.setVisible(!props.hidden && dynamics());
    if (filter !== props.filterRevision) {
      filter = props.filterRevision;
      untracked(() => void posts.loadPage(true, true));
    }
  });
  const caption = (name: string, count: number | null | undefined) => count == null ? name : name + " " + count;
  const refreshPosts = () => void posts.loadPage(true);
  return <>
    <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
      <Tab label="空间搜索视频" caption={caption("视频", archive.count())} selected={!dynamics()} run={() => choose(false)} />
      <Tab label="空间搜索动态" caption={caption("动态", posts.total())} selected={dynamics()} run={() => choose(true)} />
      <View style={{ flex: 1 }} />
      <LibraryTool name="refresh" label="刷新搜索结果"
        disabled={dynamics() ? posts.loading() : archive.page.loading()} run={dynamics() ? refreshPosts : archive.refresh} />
    </View>
    <View accessibilityElementsHidden={dynamics()} onLayout={({ bounds }) => width.set(bounds.size.width)}
      style={{ display: dynamics() ? "none" : "flex", flex: 1, flexDirection: "column" }}>
      <Each of={[archive.page.position()]}>{() => {
        const viewport = listViewport(archive.page, columns);
        return <List scrollbar={showScrollbars} ref={(node) => { videos = node; }} each={archive.visibleItems()} keyExtractor={(row) => row.bvid}
          onViewableItemsChange={viewport.onViewableItemsChange} onRefresh={archive.refresh}
          refreshing={archive.page.loading() && !!archive.visibleItems().length}
          numColumns={columns()} estimatedItemSize={101} style={{ flex: 1 }} contentStyle={{ columnGap: 16 }}>
          {(item) => <VideoRow responsive video={item()} open={() => props.open(item().bvid)} />}
        </List>;
      }}</Each>
      <LibraryFooter list={archive.page} empty="没有找到匹配的视频" centerEmpty />
    </View>
    <View accessibilityElementsHidden={!dynamics()} style={{ display: dynamics() ? "flex" : "none", flex: 1, flexDirection: "column" }}>
      <TimelineRows timeline={posts} preview={props.preview} openCreator={props.openCreator} select={props.select}
        refresh={refreshPosts} register={(node) => { timeline = node; }} empty="没有找到匹配的动态" />
    </View>
  </>;
}
