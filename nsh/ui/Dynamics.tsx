import { Emote } from "./Emote";
import { Hint } from "./Hint";
import { cleanup, computed, effect, host, Image, List, type ListRef, safeArea, Scroll, signal, Text, untracked, View } from "nsh";
import { opusAddress } from "./Article";
import { LineIcon } from "./HomeIcon";
import { Button, TextView } from "nsh/base";
import { dynamicText, type PostLinks, type PostSpan } from "./DynamicText";
import { createTopicHeaders, RecommendedTopics, type Topic, TopicIcon, type TopicRoute, TopicStats } from "./DynamicTopics";
import { AuthorError, createDynamicAuthors, DynamicAuthors, type DynamicAuthor } from "./DynamicAuthors";
import { ActivityRows, ActivityTabs, createDynamicActivity, type ActivityTab } from "./DynamicActivity";
import { PictureGrid, type Preview } from "./Gallery";
import { createCommentSession, type CommentSession, type Subject } from "./CommentSession";
import { Comments } from "./Comments";
import { EmptyState } from "./EmptyState";
import { LibraryTool } from "./LibraryRow";
import { Action, BackButton, color, Tab, Loading, showScrollbars } from "./Controls";
import { DynamicComposer, type DraftPicker, type DynamicDraft, type PublishResult, type RepostTarget, type UploadedPicture } from "./DynamicComposer";
import type { AuthorChecks } from "./DiscoveryList";
import { createFilteredList, listViewport } from "./FilteredList";
import { VideoRow, type Video } from "./VideoRow";

type Like = { liked: boolean; count: number | null };
type LikeResult = ({ state: "applied" } & Like) | { state: "unknown" };
type Post = {
  id: string;
  author: string;
  mid?: string;
  avatar: string | null;
  published: string;
  topic: string | null;
  topicId?: string;
  title: string | null;
  text: string;
  spans?: PostSpan[];
  collectionId?: string;
  pictures: string[];
  video: Video | null;
  articleId?: string;
  opus?: boolean;
  commentSubject?: Subject;
  like: Like | null;
  reposts?: number;
  original: Post | null;
  checkAuthors?: string[];
};
type TopicSort = { sort: number; label: string };
type TopicFold = { index: number; description: string; count: number };
type TimelineRow = Post | { id: "fold"; fold: TopicFold; checkAuthors?: never };
type Page = { items: TimelineRow[]; offset: string | null; total?: number; sorts?: TopicSort[]; selected?: number; fold?: TopicFold | null };
export type TopicScope = () => { filterRevision: number; recommendRevision: number | null; incognito: boolean };
type TopicFeed = { topic: string; sort: number; recommendRevision: number | null; configure: (sorts: TopicSort[], selected: number) => void };
type Feed = "all" | "video" | "pgc" | "article" | "own" | DynamicAuthor;
type TimelineSource = Feed | TopicFeed | { space: string } | { search: { mid: string; keyword: string } };

const errorText = (error: unknown) => error instanceof Error ? error.message : "读取动态失败";

type CreatorLink = { preview: Preview; openCreator: (mid: string) => void };

function PostHeading(props: { post: Post; openCreator: (mid: string) => void }) {
  return props.post.mid ? (
    <Button accessibilityLabel={`进入${props.post.author}的空间`} onPress={() => props.openCreator(props.post.mid!)}
      style={{ alignItems: "stretch" }} activeStyle={{ opacity: 0.7 }}>
      <AuthorIdentity post={props.post} />
    </Button>
  ) : <AuthorIdentity post={props.post} />;
}

function AuthorIdentity(props: { post: Post }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <View style={{ width: 40, height: 40, borderRadius: 20, overflow: "hidden", backgroundColor: color.divider,
        alignItems: "center", justifyContent: "center" }}>
        {props.post.avatar
          ? <Image src={props.post.avatar} style={{ width: 40, height: 40, objectFit: "cover" }} />
          : <Text style={{ color: color.accent, fontSize: 17 }}>{Array.from(props.post.author)[0]}</Text>}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ color: color.text, fontSize: 15, fontWeight: "600", numberOfLines: 1 }}>{props.post.author}</Text>
        {!!props.post.published && <Text style={{ color: color.secondary, fontSize: 12 }}>{props.post.published}</Text>}
      </View>
    </View>
  );
}

function PostText(props: { post: Post; short?: boolean; links?: PostLinks }) {
  return (
    <>
      {props.post.topic && (props.links && props.post.topicId ? (
        <Button accessibilityLabel={"查看话题" + props.post.topic} style={{ alignSelf: "flex-start" }}
          onPress={() => props.links!.openTopic(props.post.topicId!, props.post.topic!)}>
          <Text style={{ color: color.accent, fontSize: 13 }}>{"#" + props.post.topic}</Text>
        </Button>
      ) : <Text style={{ color: color.accent, fontSize: 13 }}>{"#" + props.post.topic}</Text>)}
      {props.post.title && <Text style={{
        color: color.text, fontSize: 17, fontWeight: "600", numberOfLines: props.short ? 2 : undefined,
      }}>{props.post.title}</Text>}
      {props.links && props.post.spans?.length ? (
        <TextView selectable {...dynamicText(props.post.spans, props.links)}
          contextMenu={[{ id: "openLink", label: "打开链接" }, { id: "copy", label: "复制" }]}
          styles={{ link: { color: color.accent }, root: { color: color.text, fontSize: 16, lineHeight: 24 } }} />
      ) : !!props.post.text && <Text style={{
        color: color.text, fontSize: props.short ? 15 : 16, lineHeight: props.short ? 23 : 24,
        numberOfLines: props.short ? 6 : undefined,
      }}>{props.post.spans?.length ? props.post.spans.map(span => span.emote
        ? <Emote item={{ ...span.emote, text: span.text }} /> : span.text) : props.post.text}</Text>}
    </>
  );
}

function PostBody(props: CreatorLink & PostLinks & { original?: boolean; post: Post }) {
  return (
    <>
      {props.original && <PostHeading post={props.post} openCreator={props.openCreator} />}
      <PostText post={props.post} links={props} />
      {props.post.collectionId && <Action label="查看文集" run={() => props.open("rl" + props.post.collectionId)} />}
      {!!props.post.pictures.length && <PictureGrid pictures={props.post.pictures} id={`detail-${props.post.id}`}
        label={`${props.post.author}的动态`} preview={props.preview} />}
      {props.post.video && <VideoRow responsive video={props.post.video} open={() => props.open(props.post.video!.bvid)} />}
      {props.post.articleId ? <Action label="阅读专栏全文" run={() => props.open(`cv${props.post.articleId}`)} />
        : props.post.opus && <Action label="阅读图文全文" run={() => props.open(opusAddress(props.post.id))} />}
    </>
  );
}

export type DynamicNavigation = { back: () => boolean };
type DetailNavigation = { goBack: () => void; registerDetail: (navigation: DynamicNavigation | null) => void };

export function DynamicDetail(props: CreatorLink & DetailNavigation & {
  checks: AuthorChecks;
  topicScope: TopicScope;
  id: string;
  revision?: number;
  open: (address: string) => void;
  editor: DynamicEditor | null;
  hidden: boolean;
}) {
  const post = signal<Post | null>(null);
  const error = signal("");
  const loading = signal(false);
  const savingLike = signal(false);
  const likeNeedsRefresh = signal(false);
  const discussion = signal<CommentSession | null>(null);
  const width = signal(0);
  const activity = createDynamicActivity(props.id, props.revision);
  const panel = signal<ActivityTab | null>(null);
  const child = signal<string | null>(null);
  const topic = signal<{ id: string; name: string } | null>(null);
  const openTopic = (id: string, name: string) => topic.set({ id, name });
  const covered = () => !!panel() || !!topic();
  const nested = signal<DynamicNavigation | null>(null);
  let alive = true;
  const back = () => {
    if (child()) {
      if (!nested()?.back()) child.set(null);
    } else if (topic()) topic.set(null);
    else if (!panel()) return false;
    else if (panel() !== "comments" || !discussion()?.back()) panel.set(null);
    return true;
  };
  props.registerDetail({ back });
  const select = (tab: ActivityTab) => {
    if (tab === "comments" && !discussion()) {
      const subject = post()?.commentSubject;
      if (!subject) return;
      discussion.set(createCommentSession(subject, props.revision));
    }
    panel.set(tab);
  };
  effect(() => {
    const visible = props.hidden || child() ? null : panel();
    untracked(() => activity.show(visible));
  });
  let publication = props.editor?.publication();
  effect(() => {
    const result = props.editor?.publication();
    if (result === publication) return;
    publication = result;
    if (result?.repostId !== props.id) return;
    untracked(() => {
      const current = post();
      const count = activity.reposts.total() ?? current?.reposts;
      if (current && count != null) post.set({ ...current, reposts: count + 1 });
      activity.reposts.invalidate();
    });
  });
  cleanup(() => {
    alive = false;
    discussion()?.dispose();
    props.registerDetail(null);
  });
  const load = async () => {
    if (loading() || savingLike()) return;
    loading.set(true);
    error.set("");
    try {
      const result = await host.call<Post>("vod.query", {
        action: "dynamicDetail", id: props.id, roleRevision: props.revision ?? null,
      });
      if (alive) {
        if (JSON.stringify(result.commentSubject) !== JSON.stringify(post()?.commentSubject)) {
          discussion()?.dispose();
          discussion.set(null);
        }
        if (post()) activity.likes.invalidate();
        post.set(result);
        likeNeedsRefresh.set(false);
      }
    } catch (failure) {
      if (alive) error.set(errorText(failure));
    } finally {
      if (alive) loading.set(false);
    }
  };
  const toggleLike = async () => {
    const current = post();
    if (props.revision === undefined || !current?.like || savingLike() || loading() || likeNeedsRefresh()) return;
    const liked = !current.like.liked;
    savingLike.set(true);
    error.set("");
    try {
      const result = await host.call<LikeResult>("vod.query", {
        action: "setDynamicLike", id: props.id, liked, roleRevision: props.revision,
      });
      if (!alive) return;
      if (result.state === "unknown") {
        likeNeedsRefresh.set(true);
        error.set("点赞结果待确认，请刷新动态。");
        return;
      }
      const previousCount = activity.likes.total() ?? current.like.count;
      const count = result.count ?? (previousCount === null ? null : Math.max(0, previousCount + (liked ? 1 : -1)));
      post.set({ ...current, like: { liked: result.liked, count } });
    } catch (failure) {
      if (alive) {
        likeNeedsRefresh.set(true);
        error.set(failure instanceof Error ? failure.message : "点赞结果待确认，请刷新动态。");
      }
    } finally {
      if (alive) {
        activity.likes.invalidate();
        savingLike.set(false);
      }
    }
  };
  void load();

  const Tabs = () => <ActivityTabs activity={activity} selected={panel()} select={select}
    comments={!!post()?.commentSubject} commentCount={discussion()?.total()} likeCount={post()?.like?.count}
    repostCount={post()?.reposts} disabled={loading() || savingLike() || !!discussion()?.writing()} />;
  const listTabs = () => {
    const tab = panel();
    return tab && tab !== "comments" ? [tab] : [];
  };
  return (
    <>
    {!covered() && <View style={{ width: "100%", maxWidth: 752, alignSelf: "center", paddingHorizontal: 8,
      height: 56, flexDirection: "row", alignItems: "center", gap: 6 }}>
      {!props.hidden && <BackButton run={props.goBack} />}
      {post() && <View style={{ flex: 1, minWidth: 0 }}><PostHeading post={post()!} openCreator={props.openCreator} /></View>}
    </View>}
    <Scroll scrollbar={showScrollbars} accessibilityElementsHidden={covered()} contentStyle={{ paddingHorizontal: 16, paddingBottom: 16 }}
      onLayout={({ bounds }) => { if (bounds.size.width > 32) width.set(bounds.size.width - 32); }}
      style={{ flex: 1, display: covered() ? "none" : "flex", width: "100%", maxWidth: 752, alignSelf: "center" }}>
      <View style={{ width: width() || undefined, gap: 14 }}>
        {post() ? (
          <>
            <PostBody preview={props.preview} post={post()!} openCreator={props.openCreator} open={props.open} openTopic={openTopic} />
            {post()?.original && (
              <View style={{ padding: 12, gap: 10, borderRadius: 12, backgroundColor: color.surface }}>
                <PostBody original preview={props.preview} post={post()!.original!} openCreator={props.openCreator} open={props.open} openTopic={openTopic} />
              </View>
            )}
            {props.editor && <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              {props.revision !== undefined && post()?.like && (
                <>
                  <Action label={post()!.like!.liked ? "取消点赞" : "点赞"} primary={post()!.like!.liked} selected={post()!.like!.liked}
                    disabled={savingLike() || loading() || likeNeedsRefresh()} run={() => void toggleLike()} />
                  {likeNeedsRefresh() && <Action label="刷新点赞状态" disabled={loading()} run={() => void load()} />}
                </>
              )}
              <Action label={props.editor.draft() ? "继续草稿" : "转发"} run={() => {
                const item = post();
                if (item) props.editor?.beginDraft({
                  id: item.id, author: item.author, summary: item.title ?? item.video?.title ?? item.text,
                });
              }} />
            </View>}
            {!!error() && <Text style={{ color: color.text }}>{error()}</Text>}
            {!panel() && <Tabs />}
          </>
        ) : loading() ? <Loading label="正在读取动态…" /> : !!error() && (
          <View style={{ alignItems: "flex-start", gap: 8 }}>
            <Text style={{ color: color.text }}>{error()}</Text>
            <Action label="重试" run={() => void load()} />
          </View>
        )}
      </View>
    </Scroll>
    {panel() && !child() && (
      <View style={{ flex: 1, flexDirection: "column", alignSelf: "center", width: "100%", maxWidth: 760, paddingHorizontal: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {!props.hidden && <BackButton run={props.goBack} />}
          <View style={{ flex: 1, minWidth: 0 }}><Tabs /></View>
        </View>
        {!props.hidden && panel() === "comments" && discussion() && <Comments session={discussion()!} preview={props.preview} />}
        <Each of={listTabs()}>
          {(kind) => <ActivityRows activity={activity} kind={kind()} preview={props.preview}
            openCreator={props.openCreator} openRepost={(id) => { if (id !== props.id) child.set(id); }} />}
        </Each>
      </View>
    )}
    <Each of={topic() ? [topic()!] : []}>
      {(entry) => <TopicPanel id={entry().id} name={entry().name} checks={props.checks} revision={props.revision} topicScope={props.topicScope}
        goBack={props.goBack} preview={props.preview} openCreator={props.openCreator} select={child.set}
        editor={props.editor} hidden={props.hidden || !!child()} />}
    </Each>
    <Each of={child() ? [child()!] : []}>
      {(id) => <DynamicDetail {...props} id={id()} registerDetail={nested.set} />}
    </Each>
    </>
  );
}

function PostPreview(props: { post: Post; preview: Preview }) {
  return (
    <>
      {!!props.post.pictures.length && <PictureGrid pictures={props.post.pictures} id={`post-${props.post.id}`}
        label={`${props.post.author}的动态`} preview={props.preview} />}
      {props.post.video && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          {props.post.video.cover && <Image src={props.post.video.cover} style={{
            width: "36%", maxWidth: 150, aspectRatio: 16 / 9, objectFit: "cover", borderRadius: 8,
          }} />}
          <Text style={{ flex: 1, minWidth: 0, color: color.text, numberOfLines: 2 }}>{props.post.video.title}</Text>
        </View>
      )}
      {!!props.post.articleId && <Text style={{ fontSize: 13, color: color.accent }}>专栏 · 阅读全文</Text>}
    </>
  );
}

function PostRow(props: CreatorLink & { post: Post; select: (id: string) => void }) {
  const attachment = () => props.post.video ?? props.post.original?.video;
  return (
    <View style={{ width: "100%", flexDirection: "column", gap: 8, padding: 12, borderRadius: 14,
      backgroundColor: color.surface }}>
      <PostHeading post={props.post} openCreator={props.openCreator} />
      <Button accessibilityLabel={`${props.post.author}的动态，${props.post.title ?? attachment()?.title ?? props.post.text.slice(0, 60)}`}
        onPress={() => props.select(props.post.id)}
        style={{ flexDirection: "column", alignItems: "stretch", gap: 8, minHeight: 32, borderRadius: 8 }}
        hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
        <PostText post={props.post} short />
        <PostPreview post={props.post} preview={props.preview} />
        {props.post.original && (
          <View style={{ padding: 10, gap: 8, borderRadius: 10, backgroundColor: color.background }}>
            <Text style={{ color: color.secondary, numberOfLines: 2 }}>
              {`转发 ${props.post.original.author}：${props.post.original.title ?? props.post.original.text}`}
            </Text>
            <PostPreview post={props.post.original} preview={props.preview} />
          </View>
        )}
      </Button>
    </View>
  );
}

export function createTimeline(mode: TimelineSource, revision: number | undefined,
  checks: AuthorChecks, editor: DynamicEditor | null) {
  const search = typeof mode === "object" && "search" in mode ? mode.search : undefined;
  const topic = typeof mode === "object" && "topic" in mode ? mode : undefined;
  let effectiveSort = topic?.sort ?? 0;
  const feed = typeof mode === "object" && "mid" in mode ? { up: mode.mid } : mode;
  const total = signal<number>();
  const committedFold = signal<TopicFold | null>(null);
  let committedCount = 0;
  let pageNumber = 1;
  const verifyPost = async (post: Post, current: () => boolean) => {
    if (revision === undefined || !post.checkAuthors?.length) return post;
    for (const bvid of post.checkAuthors) {
      if (!current() || await checks.check(bvid, revision, current)) return null;
    }
    return { ...post, checkAuthors: undefined };
  };
  const list = createFilteredList<TimelineRow, string | null, Page>({
    first: null,
    key: (post) => post.id,
    next(page, _cursor, accepted) {
      if (topic) {
        committedCount = accepted;
        effectiveSort = page.selected ?? effectiveSort;
        if (page.fold && !committedFold()) committedFold.set(page.fold);
        topic.configure(page.sorts ?? [], effectiveSort);
      }
      if (search) {
        if (pageNumber === 1 || page.total != null) total.set(page.total);
        // Verification can fail after the response arrives. Advance the page
        // only together with its committed offset, so retries stay paired.
        if (pageNumber >= 100) return null;
        ++pageNumber;
      }
      return page.offset;
    },
    verify: mode === "own" || revision === undefined ? undefined : {
      pending: (post) => !!post.checkAuthors?.length,
      resolve: async (row, current) => "fold" in row ? row : verifyPost(row, current),
    },
  });
  const { items, loading, error, load, dispose } = list;
  let alive = true;
  cleanup(() => { alive = false; dispose(); });
  const expanded = signal<Post[] | null>(null);
  const expanding = signal(false);
  const foldError = signal("");
  const expandedIds = new Set<string>();
  const read = async (offset: string | null) => {
    const page = await host.call<Page>("vod.query", {
      ...(topic ? { action: "dynamicTopicFeed", id: topic.topic, sort: effectiveSort, recommendRevision: topic.recommendRevision } : {
        action: "dynamics", feed: search ? { search: { ...search, page: pageNumber } } : feed,
      }),
      offset, roleRevision: revision ?? null,
    });
    if (!topic) return page;
    // Insert before paging deduplication and author checks so both sides keep their order.
    const rows = page.items.slice();
    if (page.fold) rows.splice(page.fold.index, 0, { id: "fold", fold: page.fold });
    return { ...page, items: rows.filter(row => !expandedIds.has(row.id)) };
  };
  const unfold = async (fold: TopicFold) => {
    if (!topic || !alive || expanding() || expanded()) return;
    const source = list.position();
    const current = () => alive && source === list.position() && committedFold() === fold;
    if (!current()) return;
    expanding.set(true);
    foldError.set("");
    try {
      const result = await host.call<{ items: Post[] }>("vod.query", {
        action: "dynamicTopicFold", id: topic.topic, sort: effectiveSort, roleRevision: revision ?? null,
        recommendRevision: topic.recommendRevision,
      });
      if (!current()) return;
      if (!result.items.length) {
        foldError.set("暂无可展开的动态");
        return;
      }
      const checked = await Promise.all(result.items.map(post => verifyPost(post, current)));
      if (!current()) return;
      // A pending page can roll back on author-check failure. Only committed posts own their positions.
      const seen = new Set(items().slice(0, committedCount).map(row => row.id));
      const additions: Post[] = [];
      for (const post of checked) {
        if (!post || seen.has(post.id) || expandedIds.has(post.id)) continue;
        expandedIds.add(post.id);
        additions.push(post);
      }
      expanded.set(additions);
    } catch (cause) {
      if (current()) foldError.set(errorText(cause));
    } finally {
      if (alive && source === list.position()) expanding.set(false);
    }
  };
  // A retry can resume an empty first page's backfill. Keep the original draft
  // identity until this read succeeds, never treating a later draft as checked.
  // The timeline is scoped to a single account, filter revision and category.
  const previous = signal<Post[]>([]);
  const refreshing = signal(false);
  const visibleItems = computed(() => {
    if (!items().length) return previous();
    const additions = expanded();
    if (!additions) return items();
    return items().flatMap(row => {
      if ("fold" in row) return additions;
      return expandedIds.has(row.id) ? [] : [row];
    });
  });
  let verifying: DynamicDraft | null = null;
  let generation = 0;
  const loadPage = async (refresh = false, invalidate = false) => {
    if (!alive || (loading() && !invalidate)) return;
    const owner = ++generation;
    if (refresh) {
      pageNumber = 1;
      if (invalidate) total.set(undefined);
      verifying = mode === "own" ? editor?.draft() ?? null : null;
      previous.set(invalidate ? [] : visibleItems().filter((row): row is Post => !("fold" in row) && !row.checkAuthors?.length));
      committedFold.set(null);
      committedCount = 0;
      expanded.set(null);
      expandedIds.clear();
      expanding.set(false);
      foldError.set("");
      refreshing.set(!!previous().length);
    }
    await load(refresh ? read : undefined);
    if (!alive || owner !== generation) return;
    refreshing.set(false);
    if (!error() || items().length) previous.set([]);
    if (error()) return;
    if (verifying?.phase === "unknown" && editor?.draft() === verifying) editor.verified(verifying);
    verifying = null;
  };
  if (topic) effect(() => {
    if (expanded() && !visibleItems().length) list.prefetch();
  });
  return { ...list, visibleItems, refreshing, loadPage, total, committedFold, unfold, expanding, foldError };
}

function FoldRow(props: { fold: TopicFold; timeline: ReturnType<typeof createTimeline> }) {
  const { committedFold, expanding, foldError, unfold } = props.timeline;
  const label = () => foldError() ? "重试展开折叠动态" : props.fold.description ||
    (props.fold.count ? `展开 ${props.fold.count} 条折叠动态` : "展开折叠动态");
  return <View style={{ gap: 6 }}>
    {!!foldError() && <Text style={{ color: color.secondary }}>{foldError()}</Text>}
    <Button accessibilityLabel={label()} disabled={expanding() || committedFold() !== props.fold}
      onPress={() => void unfold(props.fold)} style={{ minHeight: 44, flexDirection: "row", gap: 6, padding: 10,
        alignItems: "center", justifyContent: "center", backgroundColor: color.surface, borderRadius: 10 }}
      hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
      {expanding() ? <Loading label="正在展开动态…" /> : <>
        <Text style={{ color: color.text, flexShrink: 1 }}>{label()}</Text>
        <LineIcon path="M9 6L15 12L9 18" stroke={color.secondary} size={20} />
      </>}
    </Button>
  </View>;
}

export function TimelineRows(props: CreatorLink & {
  timeline: ReturnType<typeof createTimeline>;
  testID?: string;
  embedded?: boolean;
  empty?: string;
  register?: (list: ListRef) => void;
  refresh?: () => void;
  select: (id: string) => void;
}) {
  const { loading, error, loadPage, visibleItems, refreshing, position } = props.timeline;
  return (
    <>
      <Each of={[position()]}>{() => {
        const viewport = listViewport({ ...props.timeline, items: visibleItems });
        return <List scrollbar={props.embedded ? undefined : showScrollbars} testID={props.testID} ref={props.register}
          each={visibleItems()} keyExtractor={(post) => post.id} estimatedItemSize={210}
          viewport={props.embedded ? "parent" : "own"} style={props.embedded ? undefined : { flex: 1 }}
          refreshing={refreshing()} onRefresh={props.refresh} onViewableItemsChange={viewport.onViewableItemsChange}
          contentStyle={{ gap: 10 }}>
          {(post) => <>{"fold" in post()
            ? <FoldRow fold={(post() as { fold: TopicFold }).fold} timeline={props.timeline} />
            : post().checkAuthors?.length
              ? <Text style={{ color: color.secondary, padding: 16 }}>正在核对合作作者…</Text>
              : <PostRow preview={props.preview} post={post() as Post} openCreator={props.openCreator} select={props.select} />}</>}
        </List>;
      }}</Each>
      {error() ? (
        <View style={{ alignItems: "flex-start", gap: 8 }}>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重试" run={() => void loadPage()} />
        </View>
      ) : loading() ? !refreshing() && <Loading label="正在加载动态…" />
        : !visibleItems().length && <Text style={{ color: color.secondary }}>{props.empty ?? "暂无动态"}</Text>}
    </>
  );
}

function TopicPanel(props: CreatorLink & {
  id: string;
  name: string;
  editor: DynamicEditor | null;
  topicScope: TopicScope;
  revision?: number;
  checks: AuthorChecks;
  goBack: () => void;
  hidden: boolean;
  select: (id: string) => void;
}) {
  const header = (props.editor?.topics ?? createTopicHeaders(props.revision)).acquire(props.id);
  const { info, error, uncertain } = header;
  const selected = signal(0);
  const sortRevision = signal(0);
  const feedKey = () => {
    const scope = props.topicScope();
    return `${sortRevision()}:${scope.filterRevision}:${scope.recommendRevision}:${scope.incognito}`;
  };
  const sorts = signal<TopicSort[]>([]);
  const configure = (options: TopicSort[], active: number) => {
    if (options.length) sorts.set(options);
    selected.set(active);
  };
  return (
    <View accessibilityElementsHidden={props.hidden} style={{ flex: 1, display: props.hidden ? "none" : "flex",
      flexDirection: "column", width: "100%", maxWidth: 752, alignSelf: "center", paddingHorizontal: 12, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", height: 48 }}>
        {!props.hidden && <BackButton run={props.goBack} />}
        <Text style={{ flex: 1, color: color.text, fontWeight: "600", fontSize: 17, numberOfLines: 1 }}>
          {"#" + (info()?.name ?? props.name)}
        </Text>
        {props.editor && <Action compact quiet="accent" label={props.editor.draft() ? "继续草稿" : "参与话题"}
          run={() => props.editor?.beginDraft(null, { id: props.id, name: info()?.name ?? props.name })} />}
      </View>
      {info() && <TopicStats header={header} />}
      {!!info()?.description && <Text style={{ color: color.text, numberOfLines: 3 }}>{info()!.description}</Text>}
      {(!!error() || uncertain()) && <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, color: color.secondary }}>{error() || "操作结果待确认，请刷新核对。"}</Text>
        <Action compact label={uncertain() ? "刷新核对" : "重试话题详情"} disabled={header.busy()} run={() => void header.load()} />
      </View>}
      <Each of={[feedKey()]}>{() => {
        const timeline = createTimeline({ topic: props.id, sort: untracked(selected), configure,
          recommendRevision: props.topicScope().recommendRevision }, props.revision, props.checks, null);
        timeline.setVisible(!props.hidden);
        effect(() => timeline.setVisible(!props.hidden));
        const refresh = () => void timeline.loadPage(true);
        refresh();
        return <>
          <View style={{ flexDirection: "row", alignItems: "center", height: 44 }}>
            <Scroll scrollbar={showScrollbars} horizontal style={{ flex: 1, minWidth: 0 }}>
              <Each of={sorts()}>{(entry) => <Tab label={entry().label} selected={entry().sort === selected()}
                run={() => {
                  if (entry().sort === selected()) return refresh();
                  selected.set(entry().sort);
                  sortRevision.set(sortRevision() + 1);
                }} />}</Each>
            </Scroll>
            <LibraryTool name="refresh" label="刷新话题动态" disabled={timeline.loading()} run={refresh} />
          </View>
          <TimelineRows testID="topic-feed" timeline={timeline} refresh={refresh} preview={props.preview}
            openCreator={props.openCreator} select={props.select} empty="暂无话题动态" />
        </>;
      }}</Each>
    </View>
  );
}

const feedTabs = [["all", "全部"], ["video", "投稿"], ["pgc", "番剧"], ["article", "专栏"], ["up", "UP"]] as const;
type FeedTab = typeof feedTabs[number][0];

function FeedHeader(props: { selected: FeedTab; choose: (tab: FeedTab) => void; topics: () => void; compose: () => void; resume?: boolean }) {
  const width = signal(360);
  return <View style={{ flexDirection: "row", height: 50, alignItems: "center" }}
    onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <Scroll scrollbar={showScrollbars} horizontal style={{ flex: 1, minWidth: 0, height: 48 }} contentStyle={{ flexDirection: "row" }}>
      {feedTabs.map(([id, label]) => (
        <Button accessibilityLabel={label} selected={props.selected === id} onPress={() => props.choose(id)}
          hoverStyle={{ backgroundColor: color.onSurface + "14" }} focusVisibleStyle={{ backgroundColor: color.onSurface + "1a" }}
          style={{ height: 48, alignItems: "center", justifyContent: "center",
            minWidth: id === "up" || width() < 340 ? 44 : width() < 396 ? 48 : 58,
            paddingHorizontal: width() < 340 ? 6 : width() < 396 ? 9 : 16 }}>
          <Text style={{ color: props.selected === id ? color.primary : color.onSurface, fontSize: 13, fontWeight: "500" }}>{label}</Text>
          {props.selected === id && <View style={{ position: "absolute", bottom: 0, width: id === "up" ? 18 : 26,
            height: 3, borderTopLeftRadius: 3, borderTopRightRadius: 3, backgroundColor: color.primary }} />}
        </Button>
      ))}
    </Scroll>
    <Button accessibilityLabel="推荐话题" tooltip={<Hint label="推荐话题" />} onPress={props.topics}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}
      hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
      <TopicIcon />
    </Button>
    <ComposeButton resume={props.resume} run={props.compose} />
  </View>;
}

function FeedError(props: { message: string; retry: () => void; refresh: () => void; guest?: boolean }) {
  const height = signal(400);
  return <Scroll scrollbar={showScrollbars} style={{ flex: 1, minWidth: 0 }} onRefresh={props.refresh} onLayout={({ bounds }) => height.set(bounds.size.height)}>
    <EmptyState scrollHeight={height()} message={props.message || "没有数据"}
      action={{ label: "点击重试", accessibilityLabel: props.guest ? "前往账号与备份" : "重试", run: props.retry }} />
    {!!props.message && <Button accessibilityLabel={props.message + " · 重试"} onPress={props.retry}
      style={{ alignSelf: "center", minHeight: 48, justifyContent: "center", marginTop: 100 + safeArea().bottom }}>
      <Text style={{ color: color.primary, textAlign: "center", fontSize: 14, fontWeight: "500" }}>{props.message + " · 重试"}</Text>
    </Button>}
  </Scroll>;
}

function ComposeButton(props: { resume?: boolean; run: () => void }) {
  return <Button accessibilityLabel={props.resume ? "继续草稿" : "写动态"}
    tooltip={<Hint label={props.resume ? "继续草稿" : "发布动态"} />}
    onPress={props.run} hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}
    style={{ width: 44, height: 44, marginRight: 11, borderRadius: 22, alignItems: "center", justifyContent: "center" }}>
    <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: color.secondaryContainer, alignItems: "center", justifyContent: "center" }}>
      <LineIcon path={props.resume ? "M4 20L5 15 16 4 20 8 9 19Z M14 6L18 10" : "M6 12H18 M12 6V18"} stroke={color.onSecondaryContainer} size={18} />
    </View>
  </Button>;
}

type FeedOwner = { avatar?: string | null; ownMid?: string; open: (address: string) => void };

function DynamicTimeline(props: CreatorLink & FeedOwner & {
  topics: () => void;
  mode: Feed;
  visible: () => boolean;
  revision: number;
  checks: AuthorChecks;
  setFilter: (mode: Feed) => void;
  lastAuthor: () => DynamicAuthor | "own";
  authors: ReturnType<typeof createDynamicAuthors>;
  editor: DynamicEditor;
  select: (id: string) => void;
}) {
  const { mode, revision, checks } = props;
  const posts = createTimeline(mode, revision, checks, props.editor);
  const { loadPage, loading, visibleItems } = posts;
  posts.setVisible(props.visible());
  effect(() => posts.setVisible(props.visible()));
  void loadPage(true);
  const refresh = () => {
    if (loading()) return;
    void props.authors.refresh();
    void loadPage(true);
  };
  let timeline: ListRef | undefined;
  const choose = (next: Feed) => {
    if (mode !== next) props.setFilter(next);
    else if (visibleItems().length) timeline?.scrollToIndex({ index: 0, animated: true });
  };
  const category = typeof mode === "object" || mode === "own" ? "up" : mode;
  const selected = typeof mode === "object" ? mode.mid : mode === "own" ? "own" : "all";
  const selectAuthor = (author: DynamicAuthor | "own" | "all") => {
    const id = typeof author === "string" ? author : author.mid;
    if (id !== selected || (category !== "up" && category !== "all")) return choose(author);
    if (visibleItems().length) timeline?.scrollToIndex({ index: 0, animated: true });
    if (id === "all") refresh();
    else void loadPage(true);
  };
  return (
    <>
      <FeedHeader selected={category} topics={props.topics} choose={tab => choose(tab === "up" ? props.lastAuthor() : tab)}
        resume={!!props.editor.draft()} compose={() => props.editor.beginDraft(null)} />
      <View style={{ flex: 1, flexDirection: "row", minHeight: 0 }}>
        <DynamicAuthors authors={props.authors} selected={selected} openCreator={props.openCreator}
          avatar={props.avatar} ownMid={props.ownMid} open={props.open} select={selectAuthor} />
        <View style={{ flex: 1, minWidth: 0 }}>
          {!visibleItems().length && !loading() ? (
            <FeedError message={posts.error()} retry={() => void loadPage(!posts.error())} refresh={refresh} />
          ) : (
            <TimelineRows timeline={posts} register={(list) => { timeline = list; }} refresh={refresh}
              preview={props.preview} openCreator={props.openCreator} select={props.select} />
          )}
        </View>
      </View>
    </>
  );
}

function GuestDynamics(props: { profile: () => void; topics: () => void }) {
  const tab = signal<FeedTab>("all");
  return <View style={{ flex: 1 }}>
    <FeedHeader selected={tab()} choose={tab.set} topics={props.topics} compose={props.profile} />
    <View style={{ flex: 1, flexDirection: "row", minHeight: 0 }}>
      <AuthorError retry={props.profile} />
      <FeedError guest message="账号未登录" retry={props.profile} refresh={props.profile} />
    </View>
  </View>;
}

// The main timeline and creator spaces share the same account-owned draft.
export function createDynamicEditor(revision: number) {
  const topics = createTopicHeaders(revision);
  const feed = signal<Feed>("all");
  const composing = signal(false);
  const choosing = signal<DraftPicker>(null);
  const back = () => {
    const picker = choosing();
    if (picker && typeof picker === "object") picker.back();
    else if (picker) choosing.set(null);
    else composing.set(false);
  };
  const reload = signal(0);
  const draft = signal<DynamicDraft | null>(null);
  const publication = signal<{ id: string | null; repostId?: string; message: string } | null>(null);
  let alive = true;
  const releasePictures = () => {
    for (const picture of draft()?.pictures ?? []) URL.revokeObjectURL(picture.preview);
  };
  const dispose = () => {
    alive = false;
    const picker = choosing();
    if (picker && typeof picker === "object") picker.dispose();
    topics.dispose();
    releasePictures();
  };
  const verified = (current: DynamicDraft) => {
    draft.set({ ...current, checked: true, message: "已读取我的动态。核对后可以继续编辑草稿。" });
  };
  const beginDraft = (repost: RepostTarget | null, topic?: Topic) => {
    if (!alive) return;
    if (typeof choosing() === "string") choosing.set(null);
    if (!draft()) draft.set({ repost, topic, text: "", pictures: [], phase: "editing", checked: false, message: "" });
    publication.set(null);
    composing.set(true);
  };
  const editDraft = (text: string, mentions: DynamicDraft["mentions"], vote?: DynamicDraft["vote"]) => {
    const current = draft();
    if (alive && current?.phase === "editing") draft.set({ ...current, text, mentions, vote, message: "" });
  };
  const editTopic = (topic?: Topic) => {
    const current = draft();
    if (alive && current?.phase === "editing") draft.set({ ...current, topic, message: "" });
  };
  const editPictures = (pictures: DynamicDraft["pictures"]) => {
    const current = draft();
    if (current?.phase === "editing" && !current.repost) draft.set({ ...current, pictures, message: "" });
  };
  const discardDraft = () => {
    if (draft()?.phase === "sending") return;
    composing.set(false);
    releasePictures();
    draft.set(null);
  };
  const resumeDraft = () => {
    const current = draft();
    if (current?.phase === "unknown" && current.checked) {
      draft.set({ ...current, phase: "editing", checked: false, message: "" });
    }
  };
  const publishDraft = async () => {
    const current = draft();
    if (!alive || choosing() || current?.phase !== "editing" || (!current.repost && !current.text.trim() && !current.pictures.length)) return;
    draft.set({ ...current, phase: "sending", checked: false, message: "" });
    const pictures: UploadedPicture[] = [];
    const attachments = current.pictures.slice();
    for (const [index, picture] of attachments.entries()) {
      if (picture.uploaded) {
        pictures.push(picture.uploaded);
        continue;
      }
      draft.set({ ...current, phase: "sending", message: `正在上传图片 ${index + 1}/${attachments.length}…` });
      try {
        const bytes = await picture.file.arrayBuffer();
        if (!alive) return;
        const uploaded = await host.call<UploadedPicture>("vod.query", {
          action: "uploadDynamicPicture", data: Buffer.from(bytes).toString("base64"), roleRevision: revision,
        });
        if (!alive) return;
        attachments[index] = { ...picture, uploaded };
        pictures.push(uploaded);
      } catch {
        if (alive) draft.set({ ...current, pictures: attachments,
          message: `第 ${index + 1} 张图片上传未确认，动态尚未提交。请重试或移除图片。` });
        return;
      }
    }
    const prepared = { ...current, pictures: attachments };
    draft.set({ ...prepared, phase: "sending", message: "" });
    let result: PublishResult;
    try {
      result = await host.call<PublishResult>("vod.query", {
        action: "publishDynamic", message: current.text, repostId: current.repost?.id ?? null,
        ...(current.topic ? { topic: current.topic } : {}),
        ...(current.vote ? { vote: current.vote } : {}),
        ...(current.mentions?.length ? { mentions: current.mentions } : {}),
        roleRevision: revision, ...(pictures.length ? { pictures } : {}),
      });
    } catch {
      result = { state: "unknown" };
    }
    if (!alive) return;
    switch (result.state) {
      case "published":
        composing.set(false);
        releasePictures();
        draft.set(null);
        publication.set({ id: result.id, repostId: current.repost?.id, message: current.repost ? "已转发" : "已发布" });
        reload.set(reload() + 1);
        break;
      case "rejected":
        draft.set({ ...prepared, message: result.message });
        break;
      case "unknown":
        draft.set({ ...prepared, phase: "unknown", message: "提交结果待确认。请在我的动态中核对这条内容。" });
        break;
    }
  };

  const viewOwn = () => {
    composing.set(false);
    if (feed() === "own") reload.set(reload() + 1);
    else feed.set("own");
  };
  return { feed, topics, viewOwn, composing, choosing, back, revision, draft, publication, reload, beginDraft, verified, editDraft, editPictures, editTopic,
    publishDraft, discardDraft, resumeDraft, dispose };
}

export type DynamicEditor = ReturnType<typeof createDynamicEditor>;

export function DynamicEditorPanel(props: {
  editor: DynamicEditor; select: (id: string) => void; viewOwn: () => void;
}) {
  const { composing, draft, publication, editDraft, editPictures, publishDraft, discardDraft, resumeDraft } = props.editor;
  return (
    <>
      {composing() && <DynamicComposer draft={() => draft()!} changeText={editDraft} changePictures={editPictures}
        revision={props.editor.revision} choosing={props.editor.choosing} changeTopic={props.editor.editTopic}
        submit={() => void publishDraft()} discard={discardDraft} viewOwn={props.viewOwn} resume={resumeDraft} />}
      {!composing() && publication() && (
        <View style={{
          paddingHorizontal: 16, paddingBottom: 8, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8,
        }}>
          <Text style={{ color: color.accent }}>{publication()!.message}</Text>
          <Action label={publication()!.id ? "查看已发布动态" : "查看我的动态"} run={() => {
            const id = publication()?.id;
            publication.set(null);
            if (id) props.select(id);
            else props.viewOwn();
          }} />
        </View>
      )}
    </>
  );
}

type DynamicsProps = CreatorLink & DetailNavigation & FeedOwner & {
  checks: AuthorChecks;
  filterRevision: number;
  topicScope: TopicScope;
  topic: TopicRoute;
  showTopics: (route: TopicRoute) => void;
  profile: () => void;
  selected: string | null;
  select: (id: string | null) => void;
  editor: DynamicEditor | null;
  covered: boolean;
};

function SignedInFeed(props: DynamicsProps & { editor: DynamicEditor; visible: () => boolean }) {
  const { feed, reload, revision } = props.editor;
  const lastAuthor = signal<DynamicAuthor | "own">("own");
  effect(() => {
    const mode = feed();
    if (typeof mode === "object" || mode === "own") lastAuthor.set(mode);
  });
  const authors = createDynamicAuthors(revision, props.visible);
  const selectedMid = () => {
    const current = feed();
    return typeof current === "string" ? undefined : current.mid;
  };
  return <Each of={[`${selectedMid() ?? feed()}:${feed() === "own" ? 0 : props.filterRevision}:${reload()}`]}>
    {() => <DynamicTimeline preview={props.preview} openCreator={props.openCreator} mode={feed()} revision={revision} checks={props.checks}
      avatar={props.avatar} ownMid={props.ownMid} open={props.open} topics={() => props.showTopics("list")}
      editor={props.editor} authors={authors} visible={props.visible} lastAuthor={lastAuthor} setFilter={feed.set} select={props.select} />}
  </Each>;
}

export function Dynamics(props: DynamicsProps) {
  const editor = props.editor;
  const composing = () => !!editor?.composing();
  const covered = () => props.covered || !!props.selected || composing();
  const visible = () => !covered() && !props.topic;
  const recommendationKey = () => {
    const scope = props.topicScope();
    return `${scope.recommendRevision}:${scope.incognito}`;
  };
  const viewOwn = () => {
    props.select(null);
    props.showTopics(null);
    editor?.viewOwn();
  };

  return (
    <>
      <View accessibilityElementsHidden={!visible()} style={{
        flex: 1, flexDirection: "column", width: "100%",
        display: visible() ? "flex" : "none",
      }}>
        {editor ? <SignedInFeed {...props} editor={editor} visible={visible} />
          : <GuestDynamics profile={props.profile} topics={() => props.showTopics("list")} />}
      </View>
      <Each of={props.topic ? [recommendationKey()] : []}>
        {() => <RecommendedTopics revision={props.topicScope().recommendRevision} goBack={props.goBack}
          hidden={covered() || props.topic !== "list"} select={props.showTopics} />}
      </Each>
      <Each of={props.topic && props.topic !== "list" ? [props.topic] : []}>
        {entry => <TopicPanel id={entry().id} name={entry().name} checks={props.checks} revision={editor?.revision}
          topicScope={props.topicScope} goBack={props.goBack} preview={props.preview} openCreator={props.openCreator}
          select={props.select} editor={editor} hidden={covered()} />}
      </Each>
      <Each of={props.selected ? [props.selected] : []}>
        {(id) => (
          <View accessibilityElementsHidden={composing()} style={{ flex: 1, flexDirection: "column", display: composing() ? "none" : "flex" }}>
            <DynamicDetail goBack={props.goBack} registerDetail={props.registerDetail} preview={props.preview} openCreator={props.openCreator} id={id()} revision={editor?.revision} open={props.open}
              editor={editor} hidden={props.covered || composing()} checks={props.checks} topicScope={props.topicScope} />
          </View>
        )}
      </Each>
      {!props.covered && editor && <DynamicEditorPanel editor={editor} select={props.select} viewOwn={viewOwn} />}
    </>
  );
}
