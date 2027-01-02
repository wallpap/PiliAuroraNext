import { cleanup, effect, Scroll, signal, untracked, View, type ScrollRef } from "nsh";
import type { ChangeBlock } from "./Blacklist";
import { Action, Tab, showScrollbars } from "./Controls";
import { createArchive, CreatorVideos, type WatchedUpload } from "./CreatorArchive";
import { createCreatorCollections, createCreatorPlaylist, CreatorCollections, CreatorPlaylist } from "./CreatorCollections";
import { createCreatorFavorites, CreatorFavorites } from "./CreatorFavorites";
import { createCreatorListings, CreatorArticles, CreatorBangumi, CreatorCourses } from "./CreatorListings";
import { createCreatorOpus, CreatorOpus } from "./CreatorOpus";
import { createCreatorOverview, CreatorOverview, CreatorRecent, type RecentKind } from "./CreatorOverview";
import { CreatorRankings, rankingNames, type Ranking } from "./CreatorRankings";
import { CreatorSearch } from "./CreatorSearch";
import type { AuthorChecks } from "./DiscoveryList";
import { createTimeline, DynamicDetail, DynamicEditorPanel, TimelineRows, type DynamicEditor, type DynamicNavigation, type TopicScope } from "./Dynamics";
import type { Folder } from "./FavoritesSession";
import { createFollowingSession, CreatorProfile, Following, type FollowPreferences, type SharedFollowing } from "./Following";
import type { Preview } from "./Gallery";
import { LibraryTool } from "./LibraryRow";
import type { OpenQueue } from "./PlaybackOrder";
import { ProfileEditor } from "./ProfileEditor";
import { SpacePrivacy } from "./SpacePrivacy";
import type { SubscriptionChanged } from "./Subscription";

export type SpaceNavigation = {
  back: () => boolean;
  title: () => string;
  watched: (mid: string, video: WatchedUpload) => void;
  changed: (section: "favorites" | "subscriptions" | "bangumi" | RecentKind) => void;
};

type SpaceProps = {
  mid: string;
  currentVideo?: WatchedUpload;
  initialPosts?: boolean;
  goBack: () => void;
  viewer?: string;
  revision?: number;
  hidden: boolean;
  checks: AuthorChecks;
  filterRevision: number;
  topicScope: TopicScope;
  editor: DynamicEditor | null;
  viewOwn: () => void;
  preview: Preview;
  open: (address: string) => void;
  openQueue: OpenQueue;
  subscriptionsChanged: SubscriptionChanged;
  register: (navigation: SpaceNavigation | null) => void;
  changeBlock: ChangeBlock;
  followingChanged?: () => void;
  followPreferences: FollowPreferences;
  updateAvatar: (avatar: string) => void;
  searchPublic: (keyword: string, mid: string) => void;
};

function listingTab(label: string, feed: { reload: () => void; list: { loading: () => boolean } }) {
  return { label, refresh: feed.reload, loading: feed.list.loading, refreshing: feed.list.loading };
}

export function CreatorSpace(props: SpaceProps) {
  const name = signal("");
  const width = signal(0);
  const archive = createArchive(props.mid, props.revision, props.currentVideo);
  const overview = createCreatorOverview(props.mid, props.revision);
  const recent = signal<RecentKind | null>(null);
  const ranking = signal<Ranking | null>(null);
  const { bangumi, articles, courses } = createCreatorListings(props.mid, props.revision);
  const opus = createCreatorOpus(props.mid, props.revision);
  const directory = createCreatorCollections(props.mid, props.revision);
  const favorites = createCreatorFavorites(props.mid, props.revision);
  const playlist = signal<ReturnType<typeof createCreatorPlaylist> | null>(null);
  const openFolder = (folder: Folder) => playlist.set(createCreatorPlaylist(props.mid, props.revision, { folder }));
  const timeline = createTimeline({ space: props.mid }, props.revision, props.checks, props.editor);
  const tabs = {
    overview, favorites,
    archive: { label: "刷新投稿", refresh: archive.refresh, loading: archive.page.loading,
      refreshing: () => archive.page.loading() && !!archive.visibleItems().length },
    collections: listingTab("刷新合集和列表", directory),
    bangumi: listingTab("刷新追番", bangumi),
    courses: listingTab("刷新课堂", courses),
    articles: listingTab("刷新专栏", articles),
    opus: listingTab("刷新图文", opus),
    posts: { label: "刷新空间动态", refresh: () => void timeline.loadPage(true), loading: timeline.loading,
      refreshing: timeline.refreshing },
  };
  const tab = signal<keyof typeof tabs>(props.initialPosts ? "posts" : "archive");
  let lastContribution: "archive" | "opus" | "articles" = "archive";
  const contributions = () => tab() === lastContribution;
  const compact = () => width() < 396;
  let scroll: ScrollRef | undefined;
  const show = (section: keyof typeof tabs) => {
    if (section === "archive" || section === "opus" || section === "articles") lastContribution = section;
    tab.set(section);
    scroll?.scrollTo({ y: 0, animated: false });
  };
  const current = () => tabs[tab()];
  const refresh = () => {
    if (tab() === "opus" && overview.error()) overview.refresh();
    current().refresh();
  };
  let filter: number | undefined;
  effect(() => {
    if (tab() !== "posts" || filter === props.filterRevision) return;
    filter = props.filterRevision;
    untracked(() => void timeline.loadPage(true, true));
  });
  const selected = signal<string | null>(null);
  const detail = signal<DynamicNavigation | null>(null);
  const child = signal<string | null>(null);
  const searching = signal(false);
  const management = signal<"profile" | "privacy" | null>(null);
  let managementBack: (() => void) | undefined;
  const registerManagement = (back?: () => void) => { managementBack = back; };
  const closeManagement = () => management.set(null);
  const nested = signal<SpaceNavigation | null>(null);
  const relations = signal<ReturnType<typeof createFollowingSession> | null>(null);
  let parentFollowing: ReturnType<typeof createFollowingSession> | null = null;
  const peer = () => props.revision !== undefined && !!props.viewer && props.viewer !== props.mid;
  const showShared = (kind: SharedFollowing) => {
    if (!peer()) return;
    parentFollowing = relations();
    relations.set(createFollowingSession(kind, props.revision, props.mid));
  };
  const composing = () => props.editor?.composing();
  const covered = () => !!child() || !!relations() || !!selected() || !!playlist() || !!recent() || !!ranking() ||
    searching() || !!management() || composing();
  effect(() => {
    const visible = !props.hidden && !covered();
    overview.setVisible(visible && (tab() === "overview" || tab() === "opus"));
    overview.coins.setVisible(!props.hidden && recent() === "coins");
    overview.likes.setVisible(!props.hidden && recent() === "likes");
    bangumi.setVisible(visible && tab() === "bangumi");
    courses.setVisible(visible && tab() === "courses");
    articles.setVisible(visible && tab() === "articles");
    opus.setVisible(visible && tab() === "opus");
    archive.setVisible(visible && tab() === "archive");
    timeline.setVisible(visible && tab() === "posts");
    directory.setVisible(visible && tab() === "collections");
    favorites.setVisible(visible && tab() === "favorites");
  });
  const openCreator = (mid: string) => {
    if (mid !== props.mid || selected()) child.set(mid);
  };
  const back = () => {
    if (child()) {
      if (!nested()?.back()) child.set(null);
    } else if (composing()) props.editor?.back();
    else if (selected()) {
      if (!detail()?.back()) selected.set(null);
    } else if (management()) managementBack?.();
    else if (searching()) searching.set(false);
    else if (playlist()) {
      if (!playlist()!.back()) playlist.set(null);
    } else if (recent()) recent.set(null);
    else if (ranking()) ranking.set(null);
    else if (relations()) {
      if (relations()?.back()) return true;
      relations()?.dispose();
      relations.set(parentFollowing);
      parentFollowing = null;
    } else return opus.back();
    return true;
  };
  const title = () => {
    if (child()) return nested()?.title() ?? "";
    if (composing()) return "动态编辑";
    if (playlist()) return playlist()!.row.title;
    const kind = ranking();
    if (kind) {
      const count = overview.data()?.[kind]?.count;
      return (name() || "作者") + "的" + rankingNames[kind] + (count == null ? "" : `(${count})`);
    }
    if (recent()) return (props.viewer === props.mid ? "我" : name() || "作者") + (recent() === "coins" ? "的最近投币" : "的推荐");
    const session = relations();
    if (session?.mode === "same") return `我与${name()}的共同关注`;
    if (session?.mode === "followed") {
      const total = session.list.itemCount();
      return `我关注的${total == null ? "" : total}人也关注了${name()}`;
    }
    if (session) return name() + (session.mode === "fans" ? "的粉丝" : "的关注");
    return "";
  };
  const ownFolder = () => {
    const folder = playlist()?.folder;
    return !!folder && !!props.viewer && (folder.authorId ?? (folder.kind ? undefined : props.mid)) === props.viewer;
  };
  props.register({ back, title, watched(mid, video) {
    if (mid === props.mid) archive.watched.set(video);
    nested()?.watched(mid, video);
  }, changed(section) {
    nested()?.changed(section);
    if (props.viewer === props.mid) {
      if (section !== "subscriptions") overview.refresh();
      if (section === "favorites" || section === "subscriptions") favorites.changed(section);
      else if (section === "bangumi") bangumi.reload();
      else overview[section].reload();
    }
    if (section === "favorites" && ownFolder()) playlist()?.feed.reload();
  } });
  cleanup(() => {
    relations()?.dispose();
    parentFollowing?.dispose();
    props.register(null);
  });

  return <View style={{ flex: 1, flexDirection: "column" }} onLayout={({ bounds }) => {
    if (bounds.size.width > 32) width.set(Math.min(760, bounds.size.width - 32));
  }}>
    <Scroll scrollbar={showScrollbars} ref={(ref) => { scroll = ref; }} testID="creator-scroll" accessibilityElementsHidden={!!covered()}
      style={{ flex: 1, width: "100%", maxWidth: 792, alignSelf: "center", display: covered() ? "none" : "flex" }}
      onRefresh={refresh} refreshing={current().refreshing()}
      contentStyle={{ padding: 16 }}>
      <View style={{ width: width() || undefined, gap: 10 }}>
        {(props.revision === undefined || (!props.hidden && !child() && management() !== "profile")) &&
          <CreatorProfile mid={props.mid} revision={props.revision} changeBlock={props.changeBlock}
            shared={peer() ? showShared : undefined}
            followingChanged={props.followingChanged} onCard={(card) => name.set(card.name)}
            space={{ goBack: props.hidden || covered() ? undefined : props.goBack, preview: props.preview,
              manage: props.revision !== undefined && props.viewer === props.mid ? management.set : undefined,
              search: () => searching.set(true), relations: (mode) => {
                const ownFollowing = mode === "following" && props.viewer === props.mid;
                relations.set(createFollowingSession(mode, props.revision, ownFollowing ? undefined : props.mid,
                  { viewer: props.viewer, preferences: props.followPreferences, changed: props.followingChanged }));
              } }} />}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginHorizontal: width() < 320 ? -14 : 0 }}>
          <Scroll scrollbar={showScrollbars} horizontal style={{ flex: 1, minWidth: 0 }}>
            <Tab label="主页" compact={compact()} selected={tab() === "overview"} run={() => show("overview")} />
            <Tab label="投稿" compact={compact()} selected={contributions()} run={() => show(lastContribution)} />
            <Tab label="全部合集/列表" compact={compact()} caption={compact() ? "合集" : "合集/列表"}
              selected={tab() === "collections"} run={() => show("collections")} />
            <Tab label="动态" compact={compact()} selected={tab() === "posts"} run={() => show("posts")} />
            <Tab label="收藏" compact={compact()} selected={tab() === "favorites"} run={() => show("favorites")} />
            <Tab label="追番" compact={compact()} selected={tab() === "bangumi"} run={() => show("bangumi")} />
            <Tab label="课堂" compact={compact()} selected={tab() === "courses"} run={() => show("courses")} />
          </Scroll>
          <LibraryTool name="refresh" label={current().label} disabled={current().loading()} run={refresh} />
        </View>
        {contributions() && <View style={{ flexDirection: "row", gap: 6 }}>
          <Action label="视频" selected={tab() === "archive"} quiet={tab() !== "archive"} run={() => show("archive")} />
          <Action label="图文" selected={tab() === "opus"} quiet={tab() !== "opus"} run={() => show("opus")} />
          <Action label="专栏" selected={tab() === "articles"} quiet={tab() !== "articles"} run={() => show("articles")} />
          {tab() === "archive" && <Action label="网页投稿" compact quiet="accent" run={() =>
            playlist.set(createCreatorPlaylist(props.mid, props.revision, { uploads: (name() || "作者") + "的网页投稿" }))} />}
        </View>}
        {tab() === "opus" && !!overview.error() &&
          <Action label="重试图文筛选" quiet run={overview.refresh} />}
        {tab() === "overview" ? <CreatorOverview session={overview} own={props.viewer === props.mid}
            select={selected.set} folder={openFolder} recent={recent.set} ranking={ranking.set} show={show} open={props.open} width={width()} preview={props.preview} />
          : tab() === "bangumi" ? <CreatorBangumi feed={bangumi} open={props.open} width={width()} preview={props.preview} />
          : tab() === "courses" ? <CreatorCourses feed={courses} open={props.open} width={width()} preview={props.preview} />
          : tab() === "articles" ? <CreatorArticles feed={articles} open={props.open} select={selected.set} width={width()} preview={props.preview} />
          : tab() === "opus" ? <CreatorOpus session={opus} width={width()} preview={props.preview}
              filters={overview.data()?.filters ?? []} select={selected.set} />
          : tab() === "posts" ? <TimelineRows embedded timeline={timeline} preview={props.preview} openCreator={openCreator} select={selected.set} />
          : tab() === "collections" ? <CreatorCollections directory={directory} width={width()} preview={props.preview}
              select={(collection) => playlist.set(createCreatorPlaylist(props.mid, props.revision, { collection }))} />
          : tab() === "favorites" ? <CreatorFavorites session={favorites} width={width()} preview={props.preview} select={openFolder} />
          : <CreatorVideos mid={props.mid} archive={archive} width={width()} name={name()} currentVideo={props.currentVideo}
              open={props.open} openQueue={props.openQueue} searchPublic={props.searchPublic} />}
      </View>
    </Scroll>
    {management() === "profile" && <ProfileEditor mid={props.mid} revision={props.revision!} hidden={props.hidden}
      register={registerManagement} close={closeManagement} updateAvatar={props.updateAvatar} />}
    {management() === "privacy" && <SpacePrivacy mid={props.mid} revision={props.revision!} hidden={props.hidden}
      register={registerManagement} close={closeManagement}
      changed={uploads => {
        overview.refresh();
        if (uploads && archive.page.started()) archive.search(archive.submitted(), true);
      }} />}
    {searching() && <CreatorSearch mid={props.mid} name={name()} revision={props.revision} checks={props.checks}
      filterRevision={props.filterRevision} hidden={props.hidden || !!selected() || !!child() || !!composing()}
      preview={props.preview} open={props.open} openCreator={openCreator} select={selected.set} close={() => searching.set(false)} />}
    {recent() && <CreatorRecent session={overview} kind={recent()!} hidden={props.hidden}
      width={width()} open={props.open} preview={props.preview} />}
    {ranking() && <CreatorRankings kind={ranking()!} mid={props.mid} revision={props.revision}
      hidden={props.hidden || !!child()} open={openCreator} />}
    {playlist() && <CreatorPlaylist session={playlist()!} openCreator={openCreator} open={props.open}
      ownFolder={ownFolder()}
      hidden={props.hidden || !!child()} openQueue={props.openQueue} subscriptionsChanged={props.subscriptionsChanged} />}
    <Each of={relations() && !child() && !props.hidden ? [relations()!] : []} key={session => session.mode}>
      {session => <Following session={session()} open={openCreator}
        showSame={session().mode === "following" && peer() ? () => showShared("same") : undefined} />}
    </Each>
    <Each of={selected() ? [selected()!] : []} key={(id) => id}>
      {(id) => <View accessibilityElementsHidden={!!child() || !!composing()}
        style={{ flex: 1, flexDirection: "column", display: child() || composing() ? "none" : "flex" }}>
        <DynamicDetail goBack={props.goBack} id={id()} revision={props.revision} editor={props.editor} open={props.open}
          hidden={props.hidden || !!child() || !!composing()} registerDetail={detail.set} checks={props.checks} topicScope={props.topicScope}
          preview={props.preview} openCreator={openCreator} />
      </View>}
    </Each>
    {props.editor && !child() && !relations() && !playlist() && !recent() && !ranking() && <DynamicEditorPanel editor={props.editor}
      select={selected.set} viewOwn={props.viewOwn} />}
    {child() && <CreatorSpace {...props} currentVideo={undefined} initialPosts={false} mid={child()!} register={nested.set} />}
  </View>;
}
