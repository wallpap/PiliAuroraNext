import { Hint } from "./Hint";
import { cleanup, effect, host, Image, List, type ListRef, Scroll, signal, Text, untracked, View } from "nsh";
import { LineIcon } from "./HomeIcon";
import { Button } from "nsh/base";
import { createDynamicAuthors, DynamicAuthors, type DynamicAuthor } from "./DynamicAuthors";
import { ActivityRows, ActivityTabs, createDynamicActivity, type ActivityTab } from "./DynamicActivity";
import { PictureGrid, type Preview } from "./Gallery";
import { createCommentSession, type CommentSession, type Subject } from "./CommentSession";
import { Comments } from "./Comments";
import { LibraryEmpty } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { Action, BackButton, color, Tab, Loading } from "./Controls";
import { DynamicComposer, type DynamicDraft, type PublishResult, type RepostTarget, type UploadedPicture } from "./DynamicComposer";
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
  title: string | null;
  text: string;
  pictures: string[];
  video: Video | null;
  articleId?: string;
  commentSubject?: Subject;
  like: Like | null;
  reposts?: number;
  original: Post | null;
  checkAuthors?: string[];
};
type Page = { items: Post[]; offset: string | null; total?: number };
type Feed = "all" | "video" | "pgc" | "article" | "own" | DynamicAuthor;
type TimelineSource = Feed | { space: string } | { search: { mid: string; keyword: string } };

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

function PostText(props: { post: Post; short?: boolean }) {
  return (
    <>
      {props.post.topic && <Text style={{ color: color.accent, fontSize: 13 }}>{`#${props.post.topic}`}</Text>}
      {props.post.title && <Text style={{
        color: color.text, fontSize: 17, fontWeight: "600", numberOfLines: props.short ? 2 : undefined,
      }}>{props.post.title}</Text>}
      {!!props.post.text && <Text style={{
        color: color.text, fontSize: 15, lineHeight: 23, numberOfLines: props.short ? 4 : undefined,
      }}>{props.post.text}</Text>}
    </>
  );
}

function PostBody(props: CreatorLink & { original?: boolean; post: Post; open: (address: string) => void }) {
  return (
    <>
      {props.original && <PostHeading post={props.post} openCreator={props.openCreator} />}
      <PostText post={props.post} />
      <Each of={props.post.pictures.map((_, index) => index)}>
        {(index) => <Button accessibilityLabel={`${props.post.author}的动态第 ${index() + 1} 张图片`}
          onPress={() => props.preview(props.post.pictures, index())}>
          <Image src={props.post.pictures[index()]} style={{
            width: "100%", aspectRatio: 4 / 3, maxHeight: 420, objectFit: "contain",
            backgroundColor: color.surface, borderRadius: 8,
          }} />
        </Button>}
      </Each>
      {props.post.video && <VideoRow responsive video={props.post.video} open={() => props.open(props.post.video!.bvid)} />}
      {props.post.articleId && <Action label="阅读专栏全文" run={() => props.open(`cv${props.post.articleId}`)} />}
    </>
  );
}

export type DynamicNavigation = { back: () => boolean };
type DetailNavigation = { goBack: () => void; registerDetail: (navigation: DynamicNavigation | null) => void };

export function DynamicDetail(props: CreatorLink & DetailNavigation & {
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
  const nested = signal<DynamicNavigation | null>(null);
  let alive = true;
  const back = () => {
    if (child()) {
      if (!nested()?.back()) child.set(null);
    } else if (!panel()) return false;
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
    {!panel() && <View style={{ width: "100%", maxWidth: 752, alignSelf: "center", paddingHorizontal: 8,
      height: 56, flexDirection: "row", alignItems: "center", gap: 6 }}>
      {!props.hidden && <BackButton run={props.goBack} />}
      {post() && <View style={{ flex: 1, minWidth: 0 }}><PostHeading post={post()!} openCreator={props.openCreator} /></View>}
    </View>}
    <Scroll accessibilityElementsHidden={!!panel()} contentStyle={{ paddingHorizontal: 16, paddingBottom: 16 }}
      onLayout={({ bounds }) => { if (bounds.size.width > 32) width.set(bounds.size.width - 32); }}
      style={{ flex: 1, display: panel() ? "none" : "flex", width: "100%", maxWidth: 752, alignSelf: "center" }}>
      <View style={{ width: width() || undefined, gap: 14 }}>
        {post() ? (
          <>
            <PostBody preview={props.preview} post={post()!} openCreator={props.openCreator} open={props.open} />
            {post()?.original && (
              <View style={{ padding: 12, gap: 10, borderRadius: 12, backgroundColor: color.surface }}>
                <PostBody original preview={props.preview} post={post()!.original!} openCreator={props.openCreator} open={props.open} />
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
  const feed = typeof mode === "object" && "mid" in mode ? { up: mode.mid } : mode;
  const total = signal<number>();
  let pageNumber = 1;
  const list = createFilteredList<Post, string | null, Page>({
    first: null,
    key: (post) => post.id,
    next(page) {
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
      resolve: async (post, current) => {
        for (const bvid of post.checkAuthors!) {
          if (!current() || await checks.check(bvid, revision, current)) return null;
        }
        return { ...post, checkAuthors: undefined };
      },
    },
  });
  const { items, loading, error, load, dispose } = list;
  let alive = true;
  cleanup(() => { alive = false; dispose(); });
  const read = (offset: string | null) => host.call<Page>("vod.query", {
    action: "dynamics", feed: search ? { search: { ...search, page: pageNumber } } : feed,
    offset, roleRevision: revision ?? null,
  });
  // A retry can resume an empty first page's backfill. Keep the original draft
  // identity until this read succeeds, never treating a later draft as checked.
  // The timeline is scoped to a single account, filter revision and category.
  const previous = signal<Post[]>([]);
  const refreshing = signal(false);
  const visibleItems = () => items().length ? items() : previous();
  let verifying: DynamicDraft | null = null;
  let generation = 0;
  const loadPage = async (refresh = false, invalidate = false) => {
    if (!alive || (loading() && !invalidate)) return;
    const owner = ++generation;
    if (refresh) {
      pageNumber = 1;
      if (invalidate) total.set(undefined);
      verifying = mode === "own" ? editor?.draft() ?? null : null;
      previous.set(invalidate ? [] : visibleItems().filter(post => !post.checkAuthors?.length));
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
  return { ...list, visibleItems, refreshing, loadPage, total };
}

export function TimelineRows(props: CreatorLink & {
  timeline: ReturnType<typeof createTimeline>;
  embedded?: boolean;
  empty?: string;
  register?: (list: ListRef) => void;
  refresh?: () => void;
  select: (id: string) => void;
}) {
  const { items, loading, error, loadPage, visibleItems, refreshing, position } = props.timeline;
  return (
    <>
      <Each of={[position()]}>{() => {
        const viewport = listViewport(props.timeline);
        return <List ref={props.register} each={visibleItems()} keyExtractor={(post) => post.id} estimatedItemSize={210}
          viewport={props.embedded ? "parent" : "own"} style={props.embedded ? undefined : { flex: 1 }}
          refreshing={refreshing()} onRefresh={props.refresh} onViewableItemsChange={viewport.onViewableItemsChange}
          contentStyle={{ gap: 10 }}>
          {(post) => <>{post().checkAuthors?.length
            ? <Text style={{ color: color.secondary, padding: 16 }}>正在核对合作作者…</Text>
            : <PostRow preview={props.preview} post={post()} openCreator={props.openCreator} select={props.select} />}</>}
        </List>;
      }}</Each>
      {error() ? (
        <View style={{ alignItems: "flex-start", gap: 8 }}>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重试" run={() => void loadPage()} />
        </View>
      ) : loading() ? !refreshing() && <Loading label="正在加载动态…" />
        : !items().length && <Text style={{ color: color.secondary }}>{props.empty ?? "暂无动态"}</Text>}
    </>
  );
}

function DynamicTimeline(props: CreatorLink & {
  mode: Feed;
  visible: () => boolean;
  revision: number;
  checks: AuthorChecks;
  setFilter: (mode: Feed) => void;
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
  const tabs = [["all", "全部"], ["video", "投稿"], ["pgc", "番剧"], ["article", "专栏"], ["own", "我的动态"]] as const;
  const selectedMid = typeof mode === "string" ? undefined : mode.mid;

  return (
    <>
      <View style={{ flexDirection: "row", height: 50, alignItems: "center", paddingRight: 6 }}>
        <Scroll horizontal style={{ flex: 1, minWidth: 0 }}>
          {tabs.map(([id, label]) => <Tab label={label} selected={mode === id} run={() => choose(id)} />)}
        </Scroll>
        <LibraryTool name="refresh" label="刷新" disabled={loading()} run={refresh} />
        <Button accessibilityLabel={props.editor.draft() ? "继续草稿" : "写动态"} tooltip={<Hint label={props.editor.draft() ? "继续草稿" : "发布动态"} />}
          onPress={() => props.editor.beginDraft(null)} hoverStyle={{ backgroundColor: color.divider }}
          focusVisibleStyle={{ backgroundColor: color.divider }}
          style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: "#41452f", alignItems: "center", justifyContent: "center" }}>
          <LineIcon path={props.editor.draft() ? "M4 20L5 15 16 4 20 8 9 19Z M14 6L18 10" : "M4 12H20 M12 4V20"} stroke={color.text} size={18} />
        </Button>
      </View>
      <DynamicAuthors authors={props.authors} selected={selectedMid}
        select={author => choose(selectedMid === author.mid ? "all" : author)} />
      {typeof mode !== "string" && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ flex: 1, color: color.accent, numberOfLines: 1 }}>{mode.name}的动态</Text>
          <Action compact label="取消筛选" run={() => props.setFilter("all")} />
        </View>
      )}
      <TimelineRows timeline={posts} register={(list) => { timeline = list; }} refresh={refresh}
        preview={props.preview} openCreator={props.openCreator} select={props.select} />
    </>
  );
}

export function GuestDynamics(props: { profile: () => void }) {
  return (
    <View style={{ flex: 1, padding: 20, alignItems: "center", gap: 12 }}>
      <LibraryEmpty message="设置主账号后，就能查看关注动态和发布内容。" />
      <Action primary label="前往账号与备份" run={props.profile} />
    </View>
  );
}

// The main timeline and creator spaces share the same account-owned draft.
export function createDynamicEditor(revision: number) {
  const feed = signal<Feed>("all");
  const composing = signal(false);
  const reload = signal(0);
  const draft = signal<DynamicDraft | null>(null);
  const publication = signal<{ id: string | null; repostId?: string; message: string } | null>(null);
  let alive = true;
  const releasePictures = () => {
    for (const picture of draft()?.pictures ?? []) URL.revokeObjectURL(picture.preview);
  };
  const dispose = () => { alive = false; releasePictures(); };
  const verified = (current: DynamicDraft) => {
    draft.set({ ...current, checked: true, message: "已读取我的动态。核对后可以继续编辑草稿。" });
  };
  const beginDraft = (repost: RepostTarget | null) => {
    if (!draft()) draft.set({ repost, text: "", pictures: [], phase: "editing", checked: false, message: "" });
    publication.set(null);
    composing.set(true);
  };
  const editDraft = (text: string) => {
    const current = draft();
    if (current?.phase === "editing") draft.set({ ...current, text, message: "" });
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
    if (current?.phase !== "editing" || (!current.repost && !current.text.trim() && !current.pictures.length)) return;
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
  return { feed, viewOwn, composing, draft, publication, reload, beginDraft, verified, editDraft, editPictures,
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

export function Dynamics(props: CreatorLink & DetailNavigation & {
  checks: AuthorChecks;
  filterRevision: number;
  revision: number;
  selected: string | null;
  select: (id: string | null) => void;
  editor: DynamicEditor;
  covered: boolean;
  open: (address: string) => void;
}) {
  const feed = props.editor.feed;
  const visible = () => !props.covered && !props.selected && !props.editor.composing();
  const authors = createDynamicAuthors(props.revision, visible);
  const selectedMid = () => {
    const current = feed();
    return typeof current === "string" ? undefined : current.mid;
  };
  const { composing, reload } = props.editor;
  const viewOwn = () => {
    props.select(null);
    props.editor.viewOwn();
  };

  return (
    <>
      <View accessibilityElementsHidden={!!props.selected || composing()} style={{
        flex: 1, flexDirection: "column", alignSelf: "center", width: "100%", maxWidth: 752, paddingHorizontal: 10, gap: 8,
        display: props.selected || composing() ? "none" : "flex",
      }}>
        <Each of={[`${selectedMid() ?? feed()}:${feed() === "own" ? 0 : props.filterRevision}:${reload()}`]}>
          {() => <DynamicTimeline preview={props.preview} openCreator={props.openCreator} mode={feed()} revision={props.revision} checks={props.checks}
            editor={props.editor} authors={authors} visible={visible} setFilter={feed.set} select={props.select} />}
        </Each>
      </View>
      <Each of={props.selected ? [props.selected] : []}>
        {(id) => (
          <View accessibilityElementsHidden={composing()} style={{ flex: 1, flexDirection: "column", display: composing() ? "none" : "flex" }}>
            <DynamicDetail goBack={props.goBack} registerDetail={props.registerDetail} preview={props.preview} openCreator={props.openCreator} id={id()} revision={props.revision} open={props.open}
              editor={props.editor} hidden={props.covered || composing()} />
          </View>
        )}
      </Each>
      {!props.covered && <DynamicEditorPanel editor={props.editor} select={props.select} viewOwn={viewOwn} />}
    </>
  );
}
