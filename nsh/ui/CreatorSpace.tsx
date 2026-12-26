import { cleanup, effect, Scroll, signal, untracked, View } from "nsh";
import type { ChangeBlock } from "./Blacklist";
import { Tab } from "./Controls";
import { createCreatorCollections, createCreatorPlaylist, CreatorCollections, CreatorPlaylist } from "./CreatorCollections";
import { createCreatorFavorites, CreatorFavorites } from "./CreatorFavorites";
import type { AuthorChecks } from "./DiscoveryList";
import { createTimeline, DynamicDetail, DynamicEditorPanel, TimelineRows, type DynamicEditor } from "./Dynamics";
import { createArchive, createFollowingSession, CreatorProfile, CreatorVideos, Following } from "./Following";
import type { Preview } from "./Gallery";
import { LibraryTool } from "./LibraryRow";
import type { OpenQueue } from "./PlaybackOrder";
import type { SubscriptionChanged } from "./Subscription";

export type SpaceNavigation = {
  back: () => boolean;
  title: () => string;
  changed: (section: "favorites" | "subscriptions") => void;
};

type SpaceProps = {
  mid: string;
  viewer?: string;
  revision?: number;
  hidden: boolean;
  checks: AuthorChecks;
  filterRevision: number;
  editor: DynamicEditor | null;
  viewOwn: () => void;
  preview: Preview;
  open: (address: string) => void;
  openQueue: OpenQueue;
  subscriptionsChanged: SubscriptionChanged;
  register: (navigation: SpaceNavigation | null) => void;
  changeBlock: ChangeBlock;
  followingChanged?: () => void;
  searchPublic: (keyword: string, mid: string) => void;
};

export function CreatorSpace(props: SpaceProps) {
  const name = signal("");
  const width = signal(0);
  const archive = createArchive(props.mid, props.revision);
  const tab = signal<"archive" | "collections" | "posts" | "favorites">("archive");
  const directory = createCreatorCollections(props.mid, props.revision);
  const favorites = createCreatorFavorites(props.mid, props.revision);
  const playlist = signal<ReturnType<typeof createCreatorPlaylist> | null>(null);
  const timeline = createTimeline({ space: props.mid }, props.revision, props.checks, props.editor);
  const tabs = {
    favorites,
    archive: { label: "刷新投稿", refresh: archive.refresh, loading: archive.page.loading,
      refreshing: () => archive.page.loading() && !!archive.visibleItems().length },
    collections: { label: "刷新合集和列表", refresh: directory.reload, loading: directory.list.loading,
      refreshing: directory.list.loading },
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
  const covered = () => !!child() || !!relations() || !!selected() || !!playlist() || composing();
  effect(() => {
    const visible = !props.hidden && !covered();
    archive.page.setVisible(visible && tab() === "archive");
    timeline.setVisible(visible && tab() === "posts");
    directory.setVisible(visible && tab() === "collections");
    favorites.setVisible(visible && tab() === "favorites");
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
    else if (playlist()) {
      if (!playlist()!.back()) playlist.set(null);
    } else if (relations()) {
      relations()?.dispose();
      relations.set(null);
    } else return false;
    return true;
  };
  const title = () => {
    if (child()) return nested()?.title() || "作者空间";
    if (composing()) return "动态编辑";
    if (selected()) return discussion() ? "动态评论" : "动态详情";
    if (playlist()) return playlist()!.row.title;
    if (relations()) return name() + (relations()?.mode === "fans" ? "的粉丝" : "的关注");
    return "";
  };
  const ownFolder = () => {
    const folder = playlist()?.folder;
    return !!folder && !!props.viewer && (folder.authorId ?? (folder.kind ? undefined : props.mid)) === props.viewer;
  };
  props.register({ back, title, changed(section) {
    nested()?.changed(section);
    if (props.viewer === props.mid) favorites.changed(section);
    if (section === "favorites" && ownFolder()) playlist()?.feed.reload();
  } });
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
            <Tab label="全部合集/列表" caption="合集/列表" selected={tab() === "collections"} run={() => tab.set("collections")} />
            <Tab label="动态" selected={tab() === "posts"} run={() => tab.set("posts")} />
            <Tab label="收藏" selected={tab() === "favorites"} run={() => tab.set("favorites")} />
          </Scroll>
          <LibraryTool name="refresh" label={current().label} disabled={current().loading()} run={refresh} />
        </View>
        {tab() === "posts" ? <TimelineRows embedded timeline={timeline} preview={props.preview} openCreator={openCreator} select={selected.set} />
          : tab() === "collections" ? <CreatorCollections directory={directory} width={width()} preview={props.preview}
              select={(collection) => playlist.set(createCreatorPlaylist(props.mid, props.revision, { collection }))} />
          : tab() === "favorites" ? <CreatorFavorites session={favorites} width={width()} preview={props.preview}
              select={(folder) => playlist.set(createCreatorPlaylist(props.mid, props.revision, { folder }))} />
          : <CreatorVideos mid={props.mid} archive={archive} width={width()} name={name()}
              open={props.open} searchPublic={props.searchPublic} />}
      </View>
    </Scroll>
    {playlist() && <CreatorPlaylist session={playlist()!} openCreator={openCreator}
      ownFolder={ownFolder()}
      hidden={props.hidden || !!child()} openQueue={props.openQueue} subscriptionsChanged={props.subscriptionsChanged} />}
    {relations() && !child() && <Following session={relations()!} open={openCreator} />}
    <Each of={selected() ? [selected()!] : []} key={(id) => id}>
      {(id) => <View accessibilityElementsHidden={!!child() || !!composing()}
        style={{ flex: 1, flexDirection: "column", display: child() || composing() ? "none" : "flex" }}>
        <DynamicDetail id={id()} revision={props.revision} editor={props.editor} open={props.open}
          registerDiscussion={discussion.set} preview={props.preview} openCreator={openCreator} />
      </View>}
    </Each>
    {props.editor && !child() && !relations() && !playlist() && <DynamicEditorPanel editor={props.editor}
      select={selected.set} viewOwn={props.viewOwn} />}
    {child() && <CreatorSpace {...props} mid={child()!} register={nested.set} />}
  </View>;
}
