import { cleanup, effect, Scroll, signal, untracked, View } from "nsh";
import type { ChangeBlock } from "./Blacklist";
import { Tab } from "./Controls";
import type { AuthorChecks } from "./DiscoveryList";
import { createTimeline, DynamicDetail, DynamicEditorPanel, TimelineRows, type DynamicEditor } from "./Dynamics";
import { createArchive, createFollowingSession, CreatorProfile, CreatorVideos, Following } from "./Following";
import type { Preview } from "./Gallery";
import { LibraryTool } from "./LibraryRow";

export type SpaceNavigation = {
  back: () => boolean;
  title: () => string;
};

type SpaceProps = {
  mid: string;
  revision?: number;
  hidden: boolean;
  checks: AuthorChecks;
  filterRevision: number;
  editor: DynamicEditor | null;
  viewOwn: () => void;
  preview: Preview;
  open: (address: string) => void;
  register: (navigation: SpaceNavigation | null) => void;
  changeBlock: ChangeBlock;
  followingChanged?: () => void;
  searchPublic: (keyword: string, mid: string) => void;
};

export function CreatorSpace(props: SpaceProps) {
  const name = signal("");
  const width = signal(0);
  const archive = createArchive(props.mid, props.revision);
  const tab = signal<"archive" | "posts">("archive");
  const timeline = createTimeline({ space: props.mid }, props.revision, props.checks, props.editor);
  const tabs = {
    archive: { label: "刷新投稿", refresh: archive.refresh, loading: archive.page.loading,
      refreshing: () => archive.page.loading() && !!archive.visibleItems().length },
    posts: { label: "刷新空间动态", refresh: () => void timeline.loadPage(true), loading: timeline.loading,
      refreshing: timeline.refreshing },
  };
  const current = () => tabs[tab()];
  const refresh = () => current().refresh();
  let filter: number | undefined;
  effect(() => {
    if (tab() !== "posts" || filter === props.filterRevision) return;
    filter = props.filterRevision;
    untracked(() => void timeline.loadPage(true, true));
  });
  const selected = signal<string | null>(null);
  const discussion = signal<(() => void) | null>(null);
  const child = signal<string | null>(null);
  const nested = signal<SpaceNavigation | null>(null);
  const relations = signal<ReturnType<typeof createFollowingSession> | null>(null);
  const composing = () => props.editor?.composing();
  const covered = () => !!child() || !!relations() || !!selected() || composing();
  effect(() => {
    const visible = !props.hidden && !covered();
    archive.page.setVisible(visible && tab() === "archive");
    timeline.setVisible(visible && tab() === "posts");
  });
  const openCreator = (mid: string) => {
    if (mid !== props.mid) child.set(mid);
  };
  const back = () => {
    if (child()) {
      if (!nested()?.back()) child.set(null);
    } else if (composing()) props.editor?.composing.set(false);
    else if (discussion()) discussion()!();
    else if (selected()) selected.set(null);
    else if (relations()) {
      relations()?.dispose();
      relations.set(null);
    } else return false;
    return true;
  };
  const title = () => {
    if (child()) return nested()?.title() || "作者空间";
    if (composing()) return "动态编辑";
    if (selected()) return discussion() ? "动态评论" : "动态详情";
    if (relations()) return name() + (relations()?.mode === "fans" ? "的粉丝" : "的关注");
    return "";
  };
  props.register({ back, title });
  cleanup(() => {
    relations()?.dispose();
    props.register(null);
  });

  return <View style={{ flex: 1, flexDirection: "column" }} onLayout={({ bounds }) => {
    if (bounds.size.width > 32) width.set(Math.min(760, bounds.size.width - 32));
  }}>
    <Scroll testID="creator-scroll" accessibilityElementsHidden={!!covered()}
      style={{ flex: 1, width: "100%", maxWidth: 792, alignSelf: "center", display: covered() ? "none" : "flex" }}
      onRefresh={refresh} refreshing={current().refreshing()}
      contentStyle={{ padding: 16 }}>
      <View style={{ width: width() || undefined, gap: 10 }}>
        {(props.revision === undefined || (!props.hidden && !child())) &&
          <CreatorProfile mid={props.mid} revision={props.revision} changeBlock={props.changeBlock}
            followingChanged={props.followingChanged} onCard={(card) => name.set(card.name)}
            space={{ preview: props.preview, relations: (mode) => {
              relations.set(createFollowingSession(mode, props.revision, props.mid));
            } }} />}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Scroll horizontal style={{ flex: 1, minWidth: 0 }}>
            <Tab label="投稿" selected={tab() === "archive"} run={() => tab.set("archive")} />
            <Tab label="动态" selected={tab() === "posts"} run={() => tab.set("posts")} />
          </Scroll>
          <LibraryTool name="refresh" label={current().label} disabled={current().loading()} run={refresh} />
        </View>
        {tab() === "posts" ? <TimelineRows embedded timeline={timeline} preview={props.preview} openCreator={openCreator} select={selected.set} />
          : <CreatorVideos mid={props.mid} archive={archive} width={width()} name={name()}
              open={props.open} searchPublic={props.searchPublic} />}
      </View>
    </Scroll>
    {relations() && !child() && <Following session={relations()!} open={openCreator} />}
    <Each of={selected() ? [selected()!] : []} key={(id) => id}>
      {(id) => <View accessibilityElementsHidden={!!child() || !!composing()}
        style={{ flex: 1, flexDirection: "column", display: child() || composing() ? "none" : "flex" }}>
        <DynamicDetail id={id()} revision={props.revision} editor={props.editor} open={props.open}
          registerDiscussion={discussion.set} preview={props.preview} openCreator={openCreator} />
      </View>}
    </Each>
    {props.editor && !child() && !relations() && <DynamicEditorPanel editor={props.editor}
      select={selected.set} viewOwn={props.viewOwn} />}
    {child() && <CreatorSpace {...props} mid={child()!} register={nested.set} />}
  </View>;
}
