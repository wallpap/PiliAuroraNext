import { Canvas, cleanup, Clipboard, host, Image, List, platform, Scroll, signal, type Signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Comments } from "./Comments";
import { createCommentSession, type CommentSession } from "./CommentSession";
import { Action, color, dateLabel, Loading, showScrollbars } from "./Controls";
import type { Preview } from "./Gallery";
import { LibraryTool } from "./LibraryRow";
import { UserAvatar } from "./UserAvatar";
import { compactCount, type Video, VideoRow } from "./VideoRow";

export const musicAddress = (id: string) => "https://music.bilibili.com/h5/music-detail?music_id=" + id;

type Point = { date: number; heat: number };
type Artist = { name: string | null; identity: string | null; mid: string | null; face: string | null };
type Music = {
  id: string; title: string; artists: Artist[]; cover: string | null; published: string | null;
  original: string | null; album: string | null; source: string | null; badges: string[];
  mv: { address: string; cid: string } | null; heat: number | null; trend: Point[];
  plays: number | null; uses: number | null; oid: string | null; likes: number | null; liked: boolean;
};
type Wish = { state: "applied" } | { state: "rejected"; message: string } | { state: "unknown" };
type OpenVideo = (address: string, cid?: string) => void;
type MusicVideo = Video & { cid?: string };

function Trend(props: { points: Point[] }) {
  const points = props.points;
  const high = points.reduce((n, point) => Math.max(n, point.heat), points[0].heat);
  const low = points.reduce((n, point) => Math.min(n, point.heat), high);
  const last = points.length - 1;
  const dates = last && last % 2 === 0 ? [0, last / 2, last] : last ? [0, last] : [0];
  return <View style={{ gap: 8, paddingVertical: 8 }}>
    <Text style={{ textAlign: "center", color: color.text, fontSize: 16, fontWeight: "600" }}>近{points.length}日热度趋势</Text>
    <View style={{ flexDirection: "row", gap: 6 }}>
      <View style={{ justifyContent: low === high ? "center" : "space-between", alignItems: "flex-end", paddingBottom: 20 }}>
        <Text style={{ fontSize: 12, color: color.secondary }}>{compactCount(high)}</Text>
        {low !== high && <Text style={{ fontSize: 12, color: color.secondary }}>{compactCount(low)}</Text>}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Canvas accessibilityLabel={points.map(p => dateLabel(p.date) + " 热度 " + p.heat).join("，")}
          style={{ height: 112 }} draw={(cx, { width, height }) => {
            if (width < 40) return;
            const x = (i: number) => last ? 18 + (width - 36) * i / last : width / 2;
            const y = (v: number) => low === high ? height / 2 : 8 + (height - 16) * (high - v) / (high - low);
            cx.strokeStyle = color.divider;
            cx.lineWidth = 1;
            for (const value of high === low ? [high] : [low, (high + low) / 2, high]) {
              cx.beginPath();
              cx.moveTo(0, y(value));
              cx.lineTo(width, y(value));
              cx.stroke();
            }
            cx.strokeStyle = color.accent;
            cx.lineWidth = 2;
            cx.beginPath();
            points.forEach((point, i) => i ? cx.lineTo(x(i), y(point.heat)) : cx.moveTo(x(i), y(point.heat)));
            cx.stroke();
            cx.fillStyle = color.accent;
            for (const i of dates) {
              cx.beginPath();
              cx.arc(x(i), y(points[i].heat), 3, 0, Math.PI * 2);
              cx.fill();
            }
          }} />
        <View style={{ flexDirection: "row", justifyContent: last ? "space-between" : "center" }}>
          {dates.map(i => <Text style={{ color: color.secondary, fontSize: 12, lineHeight: 20 }}>{dateLabel(points[i].date).slice(5)}</Text>)}
        </View>
      </View>
    </View>
  </View>;
}

function MusicVideos(props: { id: string; revision?: number; open: OpenVideo }) {
  const rows = signal<MusicVideo[]>([]);
  const busy = signal(false);
  const error = signal("");
  let alive = true;
  cleanup(() => { alive = false; });
  const reload = async () => {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const list = await host.call<MusicVideo[]>("vod.query", {
        action: "musicVideos", id: props.id, recommendRevision: props.revision ?? null,
      });
      if (alive) rows.set(list);
    } catch (e) {
      if (alive) error.set(e instanceof Error ? e.message : "读取关联稿件失败");
    } finally {
      if (alive) busy.set(false);
    }
  };
  void reload();
  return <View style={{ flex: 1, minHeight: 0, width: "100%", maxWidth: 720, alignSelf: "center", paddingHorizontal: 14 }}>
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      <Text style={{ flex: 1, color: color.secondary }}>{error() || (busy() ? "正在加载关联稿件…" : rows().length ? "推荐稿件" : "暂无关联稿件")}</Text>
      <Action quiet label={error() ? "重试关联稿件" : "刷新关联稿件"} disabled={busy()} run={() => void reload()} />
    </View>
    <List scrollbar={showScrollbars} each={rows()} keyExtractor={item => item.bvid + ":" + item.cid} estimatedItemSize={101}
      style={{ flex: 1 }} refreshing={busy()} onRefresh={() => void reload()}>
      {item => <VideoRow responsive video={item()} open={() => props.open(item().bvid, item().cid)} />}
    </List>
  </View>;
}

export function MusicDetail(props: {
  id: string; revision?: number; recommendRevision?: number; filterRevision: number;
  hidden: boolean; videos: Signal<boolean>; preview: Preview; open: OpenVideo;
  openCreator: (mid: string) => void; register: (session: CommentSession | null) => void;
}) {
  const { id, revision, videos } = props;
  const info = signal<Music>();
  const discussion = signal<CommentSession | null>(null);
  const loading = signal(false);
  const writing = signal(false);
  const error = signal("");
  const review = signal(false);
  const notice = signal("");
  const wide = signal(false);
  let alive = true;
  cleanup(() => {
    alive = false;
    props.register(null);
    discussion()?.dispose();
  });
  const reload = async () => {
    if (loading() || writing() || discussion()?.writing()) return;
    loading.set(true);
    error.set("");
    notice.set("");
    try {
      const next = await host.call<Music>("vod.query", { action: "musicDetail", id, roleRevision: revision ?? null });
      if (!alive) return;
      if (next.id !== id) throw new Error("音乐标识不匹配，请重试");
      // Refreshing metadata must not discard a draft unless the discussion changed.
      if (next.oid !== info()?.oid) {
        discussion()?.dispose();
        const session = next.oid ? createCommentSession({ music: next.oid }, revision) : null;
        discussion.set(session);
        props.register(session);
      }
      info.set(next);
      review.set(false);
    } catch (e) {
      if (alive) error.set(e instanceof Error ? e.message : "读取音乐详情失败");
    } finally {
      if (alive) loading.set(false);
    }
  };
  const toggle = async () => {
    const current = info();
    if (!current || writing() || loading() || review() || props.hidden) return;
    if (revision === undefined) return notice.set("请先登录");
    writing.set(true);
    notice.set("");
    error.set("");
    try {
      const active = !current.liked;
      const result = await host.call<Wish>("vod.query", { action: "musicWish", id, active, roleRevision: revision });
      if (!alive) return;
      if (result.state === "applied") {
        info.set({ ...current, liked: active,
          likes: current.likes == null ? null : Math.max(0, current.likes + (active ? 1 : -1)) });
      } else if (result.state === "rejected") notice.set(result.message);
      else review.set(true);
    } catch {
      if (alive) review.set(true);
    } finally {
      if (alive) writing.set(false);
    }
  };
  const copy = async (text: string, label: string) => {
    try {
      await Clipboard.writeText(text);
      if (alive) notice.set("已复制" + label);
    } catch {
      if (alive) notice.set("复制失败，请重试");
    }
  };
  const android = platform.os === "android";
  const search = async (item: Music) => {
    if (android) {
      try {
        if (await host.call<boolean>("music.search", {
          title: item.title, artist: item.original, album: item.album,
        })) return;
      } catch {
        // A host without media search can still copy the title.
      }
    }
    if (alive && !props.hidden && !videos() && item === info()) await copy(item.title, "歌名");
  };
  void reload();

  function Header() {
    const item = () => info()!;
    const notes = () => [item().original && "原唱：" + item().original, item().album && "专辑：" + item().album,
      item().source && "出处：" + item().source].filter(Boolean).join("\n");
    return <View style={{ gap: 10 }}>
      <View style={{ padding: 14, gap: 10, backgroundColor: color.surface, borderRadius: 16 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          {item().cover && <Button accessibilityLabel="查看音乐封面" onPress={() => props.preview([item().cover!], 0)}>
            <Image src={item().cover!} style={{ width: 80, height: 80, borderRadius: 10, objectFit: "cover" }} />
          </Button>}
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <View role="button" focusable accessibilityLabel={android ? "搜索歌曲" : "复制歌名"}
              accessibilityHint={android ? "长按复制歌名" : undefined} focusVisibleStyle={{ backgroundColor: color.divider }}
              onPress={() => void search(item())} onLongPress={() => void copy(item().title, "歌名")}>
              <Text style={{ color: color.text, fontSize: 18, fontWeight: "700", lineHeight: 24 }}>{item().title}</Text>
            </View>
            <Each of={item().artists}>{artist => {
              const name = () => artist().name || "未知创作者";
              return <View role="button" focusable disabled={!artist().mid && !artist().name}
                accessibilityLabel={artist().mid ? "进入" + name() + "的空间" : "复制" + name()}
                onPress={() => artist().mid ? props.openCreator(artist().mid!) : void copy(name(), "创作者")}
                style={{ flexDirection: "row", gap: 5, alignItems: "center", minHeight: 32 }}
                focusVisibleStyle={{ backgroundColor: color.divider }}>
                {artist().face && <UserAvatar size={20} src={artist().face} />}
                <Text style={{ color: color.secondary, fontSize: 13, flexShrink: 1 }}>
                  {(artist().identity ? artist().identity + "：" : "") + name()}
                </Text>
              </View>;
            }}</Each>
            {item().published && <Text style={{ color: color.secondary, fontSize: 12 }}>发行日期：{item().published}</Text>}
          </View>
        </View>
        {(item().mv || !!item().badges.length) && <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <Each of={item().badges}>{badge => <Text style={{ fontSize: 12, borderRadius: 5, padding: 5, maxWidth: "100%",
            backgroundColor: color.secondaryContainer, color: color.onSecondaryContainer }}>{badge()}</Text>}</Each>
          {item().mv && <Action label="看MV" run={() => props.open(item().mv!.address, item().mv!.cid)} />}
        </View>}
        {!!notes() && <Text style={{ color: color.text, lineHeight: 20, fontSize: 14 }}>{notes()}</Text>}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-around", flexWrap: "wrap", gap: 8,
          borderTopWidth: 1, borderTopColor: color.divider, paddingTop: 10 }}>
          {(["heat", "plays", "uses"] as const).map((key, i) =>
            <View role={key === "uses" ? "button" : undefined} focusable={key === "uses"}
              accessibilityLabel={key === "uses" ? "查看使用稿件" : undefined}
              onPress={key === "uses" ? () => videos.set(true) : undefined}
              style={{ minHeight: 44, alignItems: "center", justifyContent: "center", gap: 3 }}
              focusVisibleStyle={{ backgroundColor: color.divider }}>
              <Text style={{ color: color.text, fontWeight: "600" }}>{item()[key] == null ? "—" : compactCount(item()[key]!)}</Text>
              <Text style={{ color: key === "uses" ? color.accent : color.secondary, fontSize: 12 }}>
                {["热度", "总播放量", "使用稿件量 ›"][i]}
              </Text>
            </View>)}
        </View>
      </View>
      <Each of={item().trend.length ? [item().trend] : []}>{points => <Trend points={points()} />}</Each>
    </View>;
  }

  return <View style={{ flex: 1, minHeight: 0, width: "100%", maxWidth: 1200, alignSelf: "center" }}
    onLayout={({ bounds }) => { if (bounds.size.width > 0) wide.set(bounds.size.width >= 800); }}>
    {videos() && <Each of={[`${props.recommendRevision}:${props.filterRevision}`]} key={key => key}>
      {() => <MusicVideos id={id} revision={props.recommendRevision} open={props.open} />}
    </Each>}
    {!props.hidden && !videos() && <>
      {!info() && loading() && <Loading label="正在加载音乐详情…" />}
      {!!error() && <View style={{ alignItems: "center", gap: 8, padding: 12 }}>
        <Text style={{ color: color.text }}>{error()}</Text>
        <Action label="重试音乐详情" run={() => void reload()} />
      </View>}
      {info() && <>
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row", justifyContent: "center" }}>
          {(!discussion() || wide()) && <Scroll scrollbar={showScrollbars} style={{ flex: 1, maxWidth: 690 }} contentStyle={{ padding: 14 }}>
            <Header />
          </Scroll>}
          <Each of={discussion() ? [discussion()!] : []}>{session => <View style={{ flex: 1, minWidth: 0, maxWidth: 720 }}>
            {wide() ? <Comments session={session()} preview={props.preview} refreshHeader={reload} />
              : <Comments session={session()} preview={props.preview} header={Header} refreshHeader={reload} />}
          </View>}</Each>
        </View>
        {!discussion()?.thread() && <View style={{ borderTopWidth: 1, borderTopColor: color.divider, paddingHorizontal: 12 }}>
          {review() && <Text style={{ color: color.text }}>点赞结果待确认，请刷新音乐详情后核对</Text>}
          {!!notice() && <Text accessibilityLiveRegion="polite" style={{ color: color.secondary }}>{notice()}</Text>}
          <View style={{ flexDirection: "row", justifyContent: "space-around", alignItems: "center", flexWrap: "wrap" }}>
            <Action quiet label="复制链接" run={() => void copy(musicAddress(id), "音乐链接")} />
            <Action quiet selected={info()!.liked} disabled={writing() || loading() || review()}
              accessibilityLabel={info()!.liked ? "取消音乐点赞" : "音乐点赞"}
              label={writing() ? "处理中" : (info()!.liked ? "已点赞" : "点赞") + (info()!.likes == null ? "" : " " + compactCount(info()!.likes!))}
              run={() => void toggle()} />
            <LibraryTool name="refresh" label="刷新音乐详情" disabled={loading() || writing() || discussion()?.writing()} run={() => void reload()} />
          </View>
        </View>}
      </>}
    </>}
  </View>;
}
