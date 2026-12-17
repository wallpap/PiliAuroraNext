import { cleanup, host, Image, List, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";
import { DynamicComposer, type DynamicDraft, type PublishResult, type RepostTarget, type UploadedPicture } from "./DynamicComposer";
import type { AuthorChecks } from "./DiscoveryList";
import { createFilteredList } from "./FilteredList";
import { VideoRow, type Video } from "./VideoRow";

type Like = { liked: boolean; count: number | null };
type LikeResult = ({ state: "applied" } & Like) | { state: "unknown" };
type Post = {
  id: string;
  author: string;
  avatar: string | null;
  published: string;
  topic: string | null;
  title: string | null;
  text: string;
  pictures: string[];
  video: Video | null;
  articleId?: string;
  like: Like | null;
  original: Post | null;
  checkAuthors?: string[];
};
type Page = { items: Post[]; offset: string | null };
type Feed = "all" | "videos" | "own";

const errorText = (error: unknown) => error instanceof Error ? error.message : "读取动态失败";

function PostHeading(props: { post: Post }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      {props.post.avatar && (
        <Image src={props.post.avatar} style={{ width: 36, height: 36, borderRadius: 18, objectFit: "cover" }} />
      )}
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
        color: color.text, fontSize: 15, numberOfLines: props.short ? 3 : undefined,
      }}>{props.post.text}</Text>}
    </>
  );
}

function PostBody(props: { post: Post; open: (address: string) => void }) {
  return (
    <>
      <PostHeading post={props.post} />
      <PostText post={props.post} />
      <Each of={props.post.pictures}>
        {(picture) => <Image src={picture()} style={{
          width: "100%", aspectRatio: 4 / 3, maxHeight: 420, objectFit: "contain",
          backgroundColor: color.surface, borderRadius: 8,
        }} />}
      </Each>
      {props.post.video && <VideoRow video={props.post.video} open={() => props.open(props.post.video!.bvid)} />}
      {props.post.articleId && <Action label="阅读专栏全文" run={() => props.open(`cv${props.post.articleId}`)} />}
    </>
  );
}

function DynamicDetail(props: {
  id: string;
  revision: number;
  open: (address: string) => void;
  hasDraft: boolean;
  repost: (target: RepostTarget) => void;
}) {
  const post = signal<Post | null>(null);
  const error = signal("");
  const loading = signal(false);
  const savingLike = signal(false);
  const likeNeedsRefresh = signal(false);
  let alive = true;
  cleanup(() => { alive = false; });
  const load = async () => {
    if (loading() || savingLike()) return;
    loading.set(true);
    error.set("");
    try {
      const result = await host.call<Post>("vod.query", {
        action: "dynamicDetail", id: props.id, roleRevision: props.revision,
      });
      if (alive) {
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
    if (!current?.like || savingLike() || loading() || likeNeedsRefresh()) return;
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
      const previousCount = current.like.count;
      const count = result.count ?? (previousCount === null ? null : Math.max(0, previousCount + (liked ? 1 : -1)));
      post.set({ ...current, like: { liked: result.liked, count } });
    } catch (failure) {
      if (alive) {
        likeNeedsRefresh.set(true);
        error.set(failure instanceof Error ? failure.message : "点赞结果待确认，请刷新动态。");
      }
    } finally {
      if (alive) savingLike.set(false);
    }
  };
  void load();

  return (
    <Scroll style={{ flex: 1 }} contentStyle={{ alignItems: "center", padding: 16 }}>
      <View style={{ width: "100%", maxWidth: 720, gap: 14 }}>
        {post() ? (
          <>
            <PostBody post={post()!} open={props.open} />
            {post()?.original && (
              <View style={{ paddingLeft: 12, gap: 12, borderLeftWidth: 2, borderLeftColor: color.divider }}>
                <PostBody post={post()!.original!} open={props.open} />
              </View>
            )}
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              {post()?.like && (
                <>
                  <Action label={post()!.like!.liked ? "取消点赞" : "点赞"} primary={post()!.like!.liked}
                    disabled={savingLike() || loading() || likeNeedsRefresh()} run={() => void toggleLike()} />
                  {post()!.like!.count !== null && <Text style={{ color: color.secondary }}>{`${post()!.like!.count} 赞`}</Text>}
                  {likeNeedsRefresh() && <Action label="刷新点赞状态" disabled={loading()} run={() => void load()} />}
                </>
              )}
              <Action label={props.hasDraft ? "继续草稿" : "转发"} run={() => {
                const item = post();
                if (item) props.repost({
                  id: item.id, author: item.author, summary: item.title ?? item.video?.title ?? item.text,
                });
              }} />
            </View>
            {!!error() && <Text style={{ color: color.text }}>{error()}</Text>}
          </>
        ) : loading() ? <Text style={{ color: color.secondary }}>正在读取动态…</Text> : !!error() && (
          <View style={{ alignItems: "flex-start", gap: 8 }}>
            <Text style={{ color: color.text }}>{error()}</Text>
            <Action label="重试" run={() => void load()} />
          </View>
        )}
      </View>
    </Scroll>
  );
}

function PostRow(props: { post: Post; select: (id: string) => void }) {
  const attachment = () => props.post.video ?? props.post.original?.video;
  const picture = () => attachment()?.cover ?? props.post.pictures[0] ?? props.post.original?.pictures[0];
  return (
    <Button accessibilityLabel={`${props.post.author}的动态，${props.post.title ?? attachment()?.title ?? props.post.text.slice(0, 60)}`}
      onPress={() => props.select(props.post.id)}
      style={{
        width: "100%", alignItems: "stretch", gap: 8, paddingVertical: 12, paddingHorizontal: 8,
        borderBottomWidth: 1, borderBottomColor: color.divider,
      }}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}>
      <PostHeading post={props.post} />
      <PostText post={props.post} short />
      {props.post.original && !attachment() && (
        <Text style={{ color: color.secondary, numberOfLines: 2 }}>{`转发 ${props.post.original!.author}：${props.post.original!.title ?? props.post.original!.text}`}</Text>
      )}
      {(picture() || attachment()) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          {picture() && <Image src={picture()!} style={{
            width: 104, height: 64, objectFit: "cover", borderRadius: 6, backgroundColor: color.surface,
          }} />}
          {attachment() && <Text style={{ flex: 1, minWidth: 0, color: color.text, numberOfLines: 2 }}>{attachment()!.title}</Text>}
        </View>
      )}
    </Button>
  );
}

function DynamicTimeline(props: {
  mode: Feed;
  revision: number;
  checks: AuthorChecks;
  setFilter: (mode: Feed) => void;
  draft: () => DynamicDraft | null;
  verified: (draft: DynamicDraft) => void;
  compose: () => void;
  select: (id: string) => void;
}) {
  const { mode, revision, checks } = props;
  const { items, loading, error, more, load, dispose } = createFilteredList<Post, string | null, Page>({
    first: null,
    key: (post) => post.id,
    next: (page) => page.offset,
    verify: mode === "own" ? undefined : {
      pending: (post) => !!post.checkAuthors?.length,
      resolve: async (post, current) => {
        for (const bvid of post.checkAuthors!) {
          if (!current() || await checks.check(bvid, revision, current)) return null;
        }
        return { ...post, checkAuthors: undefined };
      },
    },
  });
  let alive = true;
  cleanup(() => { alive = false; dispose(); });
  const read = (offset: string | null) => host.call<Page>("vod.query", {
    action: "dynamics", videosOnly: mode === "videos", own: mode === "own", offset, roleRevision: revision,
  });
  // A retry can resume an empty first page's backfill. Keep the original draft
  // identity until this read succeeds, never treating a later draft as checked.
  let verifying: DynamicDraft | null = null;
  const loadPage = async (refresh = false) => {
    if (loading()) return;
    if (refresh) verifying = mode === "own" ? props.draft() : null;
    await load(refresh ? read : undefined);
    if (!alive || error()) return;
    if (verifying?.phase === "unknown" && props.draft() === verifying) props.verified(verifying);
    verifying = null;
  };
  void loadPage(true);

  return (
    <>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Action label="全部" primary={mode === "all"} run={() => props.setFilter("all")} />
        <Action label="视频投稿" primary={mode === "videos"} run={() => props.setFilter("videos")} />
        <Action label="我的动态" primary={mode === "own"} run={() => props.setFilter("own")} />
        <Action label={props.draft() ? "继续草稿" : "写动态"} run={props.compose} />
        <Action label="刷新" disabled={loading()} run={() => void loadPage(true)} />
      </View>
      <List each={items()} keyExtractor={(post) => post.id} estimatedItemSize={150} style={{ flex: 1 }}>
        {(post) => <>{post().checkAuthors?.length
          ? <Text style={{ color: color.secondary, padding: 16 }}>正在核对合作作者…</Text>
          : <PostRow post={post()} select={props.select} />}</>}
      </List>
      {error() ? (
        <View style={{ alignItems: "flex-start", gap: 8 }}>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重试" run={() => void loadPage()} />
        </View>
      ) : loading() ? <Text style={{ color: color.secondary }}>正在加载动态…</Text>
        : more() ? <Action label="加载更多" run={() => void loadPage()} />
        : !items().length && <Text style={{ color: color.secondary }}>暂无动态</Text>}
    </>
  );
}

export function Dynamics(props: {
  checks: AuthorChecks;
  filterRevision: number;
  revision: number;
  selected: string | null;
  select: (id: string | null) => void;
  composing: boolean;
  setComposing: (open: boolean) => void;
  open: (address: string) => void;
}) {
  const feed = signal<Feed>("all");
  const reload = signal(0);
  const draft = signal<DynamicDraft | null>(null);
  const publication = signal<{ id: string | null; message: string } | null>(null);
  let alive = true;
  const releasePictures = () => {
    for (const picture of draft()?.pictures ?? []) URL.revokeObjectURL(picture.preview);
  };
  cleanup(() => { alive = false; releasePictures(); });

  const viewOwn = () => {
    props.setComposing(false);
    props.select(null);
    if (feed() === "own") reload.set(reload() + 1);
    else feed.set("own");
  };
  const verified = (current: DynamicDraft) => {
    draft.set({ ...current, checked: true, message: "已读取我的动态。核对后可以继续编辑草稿。" });
  };
  const beginDraft = (repost: RepostTarget | null) => {
    if (!draft()) draft.set({ repost, text: "", pictures: [], phase: "editing", checked: false, message: "" });
    publication.set(null);
    props.setComposing(true);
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
    props.setComposing(false);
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
          action: "uploadDynamicPicture", data: Buffer.from(bytes).toString("base64"), roleRevision: props.revision,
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
        roleRevision: props.revision, ...(pictures.length ? { pictures } : {}),
      });
    } catch {
      result = { state: "unknown" };
    }
    if (!alive) return;
    switch (result.state) {
      case "published":
        props.setComposing(false);
        releasePictures();
        draft.set(null);
        publication.set({ id: result.id, message: current.repost ? "已转发" : "已发布" });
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

  return (
    <>
      <View accessibilityElementsHidden={!!props.selected || props.composing} style={{
        flex: 1, alignSelf: "center", width: "100%", maxWidth: 752, padding: 16, gap: 10,
        display: props.selected || props.composing ? "none" : "flex",
      }}>
        <Each of={[`${feed()}:${feed() === "own" ? 0 : props.filterRevision}:${reload()}`]}>
          {() => <DynamicTimeline mode={feed()} revision={props.revision} checks={props.checks}
            draft={draft} verified={verified} setFilter={feed.set} compose={() => beginDraft(null)} select={props.select} />}
        </Each>
      </View>
      <Each of={props.selected ? [props.selected] : []}>
        {(id) => (
          <View accessibilityElementsHidden={props.composing} style={{ flex: 1, display: props.composing ? "none" : "flex" }}>
            <DynamicDetail id={id()} revision={props.revision} open={props.open}
              hasDraft={!!draft()} repost={beginDraft} />
          </View>
        )}
      </Each>
      {props.composing && <DynamicComposer draft={() => draft()!} changeText={editDraft} changePictures={editPictures}
        submit={() => void publishDraft()} discard={discardDraft} viewOwn={viewOwn} resume={resumeDraft} />}
      {!props.composing && publication() && (
        <View style={{
          paddingHorizontal: 16, paddingBottom: 8, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8,
        }}>
          <Text style={{ color: color.accent }}>{publication()!.message}</Text>
          <Action label={publication()!.id ? "查看已发布动态" : "查看我的动态"} run={() => {
            const id = publication()?.id;
            publication.set(null);
            if (id) props.select(id);
            else viewOwn();
          }} />
        </View>
      )}
    </>
  );
}
