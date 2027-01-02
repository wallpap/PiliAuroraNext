import { cancelTabSwipe, tabSlide } from "./TabSwipe";
import { TabMark } from "./Paint";
import { PlayerButton } from "./PlayerControls";
import type { DanmakuActions } from "./Player";
import { Canvas, cleanup, host, List, Path2D, reduceMotion, signal, Text, View, type ListRef } from "nsh";
import { Button } from "nsh/base";
import { Action, color, dateLabel, Tab, showScrollbars } from "./Controls";
import { partKey, partTitle, type Part } from "./PlaybackSession";
import { compactCount, VideoStats } from "./VideoRow";

export type Intro = {
  avatar: string | null; views: number | null; danmaku: number | null;
  likes?: number | null; coins?: number | null; favorites?: number | null; shares?: number | null;
  replies: number | null; published: number | null;
};

export function VideoTabs(props: {
  related?: boolean; showReply: boolean; comments: boolean; count?: number | null; select: (comments: boolean) => void;
  progress: number; dragging: boolean;
  danmaku?: { enabled: boolean; actions?: DanmakuActions };
}) {
  const topHint = "再次点按回到顶部";
  const commentHint = () => [props.count == null ? "" : `${props.count} 条评论`, props.comments && topHint]
    .filter(Boolean).join("，") || undefined;
  return (
    <View style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: color.divider }}>
      <View style={{ flexDirection: "row", width: props.showReply ? 192 : 96, flexShrink: 1 }}>
        <Tab sharedIndicator width={96} label={props.related ? "相关视频" : "简介"} selected={!props.comments}
          hint={props.comments ? undefined : topHint} run={() => props.select(false)} />
        {props.showReply && <Tab sharedIndicator width={96} label="评论" selected={props.comments} run={() => props.select(true)}
          caption={props.count == null ? "评论" : `评论 ${compactCount(props.count)}`} hint={commentHint()} />}
        {props.showReply && <View style={{ position: "absolute", left: 0, bottom: 0, width: "50%", height: 8, pointerEvents: "none",
          ...tabSlide(props.progress, props.dragging) }}>
          <TabMark />
        </View>}
      </View>
      {props.danmaku && <>
        <View style={{ flex: 1 }} />
        <PlayerButton label="在播放页发弹幕" text="发弹幕" disabled={!props.danmaku.actions}
          run={() => props.danmaku?.actions?.compose()} />
        <PlayerButton label={props.danmaku.enabled ? "在播放页关闭弹幕" : "在播放页开启弹幕"} icon="danmaku"
          selected={props.danmaku.enabled} disabled={!props.danmaku.actions} run={() => props.danmaku?.actions?.toggle()} />
      </>}
    </View>
  );
}

function MusicTags(props: { bvid: string; cid: string; revision?: number; open: (id: string) => void }) {
  type Tag = { id: string; name: string };
  const tags = signal<Tag[]>([]);
  const failed = signal(false);
  let alive = true;
  cleanup(() => { alive = false; });
  const load = async () => {
    failed.set(false);
    try {
      const rows = await host.call<Tag[]>("vod.query", {
        action: "musicTags", bvid: props.bvid, cid: props.cid, roleRevision: props.revision ?? null,
      });
      if (alive) tags.set(rows);
    } catch {
      if (alive) failed.set(true);
    }
  };
  void load();
  return <>
    {failed() && <Action quiet label="重新获取音乐标签" run={() => void load()} />}
    {!!tags().length && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      <Each of={tags()}>{tag => <Button accessibilityLabel={"查看音乐 " + tag().name} onPress={() => props.open(tag().id)}
        style={{ maxWidth: "100%", minHeight: 40, paddingHorizontal: 10, justifyContent: "center",
          backgroundColor: color.secondaryContainer, borderRadius: 12 }}>
        <Text style={{ numberOfLines: 2, color: color.onSecondaryContainer, fontSize: 13 }}>
          {"♫ BGM：" + tag().name.replace(/^发现/, "")}
        </Text>
      </Button>}</Each>
    </View>}
  </>;
}

export function VideoTitle(props: { title: string; description: string; online?: string; intro?: Intro; bvid: string;
  cid?: string; revision?: number; openMusic: (id: string) => void }) {
  const expanded = signal(false);
  const views = () => props.intro?.views;
  const danmaku = () => props.intro?.danmaku;
  const published = () => props.intro?.published ? dateLabel(props.intro.published) : "";
  const stats = () => [views() != null && `${views()} 次播放`, danmaku() != null && `${danmaku()} 条弹幕`,
    props.online && `${props.online}人正在看`, published()]
    .filter(Boolean).join("，");
  return (
    <View style={{ gap: 6 }}>
      <Button accessibilityLabel={expanded() ? "收起视频简介" : "展开视频简介"} accessibilityHint={props.title}
        onPress={() => expanded.set(!expanded())} expanded={expanded()}
        style={{ flexDirection: "row", alignItems: "center", minHeight: 44, gap: 6, borderRadius: 6 }}
        focusVisibleStyle={{ backgroundColor: color.divider }} activeStyle={{ opacity: 0.7 }}>
        <Text style={{ flex: 1, minWidth: 0, color: color.text, fontSize: 17, fontWeight: "600", lineHeight: 23,
          numberOfLines: expanded() ? undefined : 2 }}>{props.title}</Text>
        <Canvas accessible={false} style={{ width: 20, height: 20, pointerEvents: "none",
          rotate: expanded() ? "180deg" : "0deg", transitionProperty: "rotate", transitionDuration: reduceMotion() ? 0 : 180 }} draw={(cx) => {
          cx.strokeStyle = color.secondary;
          cx.lineWidth = 2;
          cx.lineJoin = "round";
          cx.lineCap = "round";
          cx.stroke(new Path2D("M4 7 L10 13 L16 7"));
        }} />
      </Button>
      {!!stats() && <View accessible accessibilityLabel={stats()}
        style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <VideoStats views={views()} danmaku={danmaku()} />
        {!!props.online && <Text style={{ color: color.secondary, fontSize: 12 }}>{props.online}人正在看</Text>}
        {!!published() && <Text style={{ color: color.secondary, fontSize: 12 }}>{published()}</Text>}
      </View>}
      {expanded() && <>
        <Text style={{ color: color.secondary, fontSize: 13 }}>{props.bvid}</Text>
        {!!props.description && <Text style={{ color: color.secondary, fontSize: 14, lineHeight: 21 }}>{props.description}</Text>}
        <Each of={props.cid ? [`${props.bvid}:${props.cid}:${props.revision}`] : []} key={key => key}>
          {() => <MusicTags bvid={props.bvid} cid={props.cid!} revision={props.revision} open={props.openMusic} />}
        </Each>
      </>}
    </View>
  );
}

export function PartArt(props: { current: boolean }) {
  return <Canvas accessible={false} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0,
    pointerEvents: "none" }} draw={(cx, { width, height }) => {
    if (width < 2 || height < 2) return;
    cx.beginPath();
    cx.roundRect(0.5, 0.5, width - 1, height - 1, 7);
    cx.fillStyle = props.current ? color.primaryContainer : color.surface;
    cx.fill();
    if (!props.current) return;
    cx.strokeStyle = color.primary;
    cx.lineWidth = 1;
    cx.stroke();
    cx.fillStyle = color.onPrimaryContainer;
    for (const [i, h] of [8, 16, 11].entries()) cx.fillRect(9 + 4 * i, (height - h) / 2, 2.5, h);
  }} />;
}

export function VideoParts(props: {
  parts: Part[]; current?: Part; all: boolean; toggle: () => void; select: (part: Part) => void;
}) {
  const currentIndex = props.current ? Math.max(0, props.parts.indexOf(props.current)) : 0;
  const start = props.all ? Math.max(0, currentIndex - 1) : currentIndex;
  // A nested horizontal list may still be clamped to zero before its first native layout.
  let strip: ListRef | undefined;
  let pending = !props.all && start > 0;
  return (
    <View style={props.all ? { flex: 1, minHeight: 0, paddingHorizontal: 16, paddingBottom: 8 } : {}}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ fontSize: 15, color: color.text, fontWeight: "600" }}>视频选集</Text>
        <Text style={{ flex: 1, minWidth: 0, color: color.secondary, fontSize: 12, numberOfLines: 1 }}>
          {props.current ? `正在播放：${partTitle(props.current)}` : ""}
        </Text>
        {props.all ? <Action label="收起选集" quiet run={props.toggle} /> : (
          <Button accessibilityLabel={`查看全部 ${props.parts.length} 集`} onPress={props.toggle}
            style={{ minHeight: 44, minWidth: 44, flexDirection: "row", gap: 4, alignItems: "center", borderRadius: 8 }}
            focusVisibleStyle={{ backgroundColor: color.surface }} activeStyle={{ opacity: 0.7 }}>
            <Text style={{ color: color.secondary, fontSize: 12 }}>{`共${props.parts.length}集`}</Text>
            <Canvas accessible={false} style={{ width: 12, height: 16, pointerEvents: "none" }} draw={(cx) => {
              cx.strokeStyle = color.secondary;
              cx.lineJoin = "round";
              cx.lineWidth = 1.6;
              cx.stroke(new Path2D("M3 3 L8 8 L3 13"));
            }} />
          </Button>
        )}
      </View>
      <List scrollbar={showScrollbars} onTouchStartCapture={cancelTabSwipe} testID={props.all ? "vod-all-parts" : "vod-parts"} each={props.parts} horizontal={!props.all}
        estimatedItemSize={props.all ? 48 : 142} initialScrollIndex={props.all ? start : undefined} keyExtractor={partKey}
        ref={(node) => { strip = node; }} onLayout={({ bounds }) => {
          if (pending && strip && bounds.size.width > 0) {
            pending = false;
            strip.scrollToIndex({ index: start, animated: false });
          }
        }}
        style={props.all ? { flex: 1 } : { height: 52 }} contentStyle={{ gap: props.all ? 6 : 8, paddingVertical: 2 }}>
        {(part) => {
          const selected = () => !!props.current && partKey(part()) === partKey(props.current);
          return (
            <Button testID={`vod-part-${part().number}`} accessibilityLabel={partTitle(part())} selected={selected()}
              onPress={() => props.select(part())}
              style={{ width: props.all ? "100%" : 142, height: 48, borderRadius: 9, justifyContent: "center", paddingRight: 8,
                paddingLeft: selected() ? 26 : 8, borderWidth: 2, borderColor: "transparent" }}
              focusVisibleStyle={{ borderColor: color.accent }} activeStyle={{ opacity: 0.7 }} hoverStyle={{ opacity: 0.85 }}>
              <PartArt current={selected()} />
              <Text style={{ numberOfLines: 2, fontSize: 13, lineHeight: 17, color: selected() ? color.onPrimaryContainer : color.text }}>
                {partTitle(part())}
              </Text>
            </Button>
          );
        }}
      </List>
    </View>
  );
}
