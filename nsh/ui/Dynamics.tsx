import { cleanup, host, Image, List, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";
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
  like: Like | null;
  original: Post | null;
};
type Page = { items: Post[]; offset: string | null };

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

function PostBody(props: { post: Post; openVideo: (bvid: string) => void }) {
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
      {props.post.video && <VideoRow video={props.post.video} open={() => props.openVideo(props.post.video!.bvid)} />}
    </>
  );
}

function DynamicDetail(props: { id: string; revision: number; openVideo: (bvid: string) => void }) {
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
            <PostBody post={post()!} openVideo={props.openVideo} />
            {post()?.original && (
              <View style={{ paddingLeft: 12, gap: 12, borderLeftWidth: 2, borderLeftColor: color.divider }}>
                <PostBody post={post()!.original!} openVideo={props.openVideo} />
              </View>
            )}
            {post()?.like && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <Action label={post()!.like!.liked ? "取消点赞" : "点赞"} primary={post()!.like!.liked}
                  disabled={savingLike() || loading() || likeNeedsRefresh()} run={() => void toggleLike()} />
                {post()!.like!.count !== null && <Text style={{ color: color.secondary }}>{`${post()!.like!.count} 赞`}</Text>}
                {likeNeedsRefresh() && <Action label="刷新点赞状态" disabled={loading()} run={() => void load()} />}
              </View>
            )}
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

export function Dynamics(props: {
  revision: number;
  selected: string | null;
  select: (id: string) => void;
  openVideo: (bvid: string) => void;
}) {
  const items = signal<Post[]>([]);
  const offset = signal<string | null>(null);
  const videosOnly = signal(false);
  const loading = signal(false);
  const error = signal<{ message: string; refresh: boolean } | null>(null);
  let generation = 0;
  let seenOffsets = new Set<string>();
  cleanup(() => { ++generation; });

  const load = async (refresh: boolean) => {
    const cursor = refresh ? null : offset();
    if (!refresh && (loading() || !cursor)) return;
    const current = ++generation;
    loading.set(true);
    error.set(null);
    try {
      const result = await host.call<Page>("vod.query", {
        action: "dynamics", videosOnly: videosOnly(), offset: cursor, roleRevision: props.revision,
      });
      if (current !== generation) return;
      if (refresh) seenOffsets = new Set();
      const next = result.offset && !seenOffsets.has(result.offset) ? result.offset : null;
      if (next) seenOffsets.add(next);
      offset.set(next);
      const previous = refresh ? [] : items();
      const seen = new Set(previous.map((post) => post.id));
      const fresh = result.items.filter((post) => {
        if (seen.has(post.id)) return false;
        seen.add(post.id);
        return true;
      });
      items.set([...previous, ...fresh]);
    } catch (failure) {
      if (current === generation) error.set({ message: errorText(failure), refresh });
    } finally {
      if (current === generation) loading.set(false);
    }
  };
  const setFilter = (onlyVideos: boolean) => {
    if (videosOnly() === onlyVideos) return;
    videosOnly.set(onlyVideos);
    items.set([]);
    offset.set(null);
    void load(true);
  };
  void load(true);

  return (
    <>
      <View accessibilityElementsHidden={!!props.selected} style={{
        flex: 1, alignSelf: "center", width: "100%", maxWidth: 752, padding: 16, gap: 10,
        display: props.selected ? "none" : "flex",
      }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Action label="全部" primary={!videosOnly()} run={() => setFilter(false)} />
          <Action label="视频投稿" primary={videosOnly()} run={() => setFilter(true)} />
          <Action label="刷新" disabled={loading()} run={() => void load(true)} />
        </View>
        <List each={items()} keyExtractor={(post) => post.id} estimatedItemSize={150} style={{ flex: 1 }}>
          {(post) => {
            const attachment = () => post().video ?? post().original?.video;
            const picture = () => attachment()?.cover ?? post().pictures[0] ?? post().original?.pictures[0];
            return (
              <Button accessibilityLabel={`${post().author}的动态，${post().title ?? attachment()?.title ?? post().text.slice(0, 60)}`}
                onPress={() => props.select(post().id)}
                style={{
                  width: "100%", alignItems: "stretch", gap: 8, paddingVertical: 12, paddingHorizontal: 8,
                  borderBottomWidth: 1, borderBottomColor: color.divider,
                }}
                hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}>
                <PostHeading post={post()} />
                <PostText post={post()} short />
                {post().original && !attachment() && (
                  <Text style={{ color: color.secondary, numberOfLines: 2 }}>{`转发 ${post().original!.author}：${post().original!.text}`}</Text>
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
          }}
        </List>
        {error() ? (
          <View style={{ alignItems: "flex-start", gap: 8 }}>
            <Text style={{ color: color.text }}>{error()!.message}</Text>
            <Action label="重试" run={() => void load(error()!.refresh)} />
          </View>
        ) : loading() ? <Text style={{ color: color.secondary }}>正在加载动态…</Text>
          : offset() ? <Action label="加载更多" run={() => void load(false)} />
          : !items().length && <Text style={{ color: color.secondary }}>暂无动态</Text>}
      </View>
      <Each of={props.selected ? [props.selected] : []}>
        {(id) => <DynamicDetail id={id()} revision={props.revision} openVideo={props.openVideo} />}
      </Each>
    </>
  );
}
