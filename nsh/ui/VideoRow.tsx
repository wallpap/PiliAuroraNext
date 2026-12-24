import { Image, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color, playbackTime } from "./Controls";
import { icon } from "./IconSource";

export type Video = {
  bvid: string;
  title: string;
  author: string;
  cover: string | null;
  duration?: number;
  views?: number;
  danmaku?: number;
  badge?: string;
};

export function compactCount(count: number) {
  if (count < 10_000) return String(count);
  const large = count >= 100_000_000;
  const unit = large ? 100_000_000 : 10_000;
  // Leave room for both labels on a 140px card. Screen readers get the exact counts.
  const scale = count >= 100 * unit ? 1 : 10;
  return Math.floor(count / (unit / scale)) / scale + (large ? "亿" : "万");
}

export function description(video: Video) {
  return [video.badge, video.author, video.views !== undefined && `${video.views} 次播放`,
    video.danmaku !== undefined && `${video.danmaku} 条弹幕`,
    video.duration && `时长 ${playbackTime(video.duration * 1000)}`].filter(Boolean).join("，");
}

const medals = ["#ffda80", "#d6e2ef", "#f6b791"];

export function Cover(props: { video: Video; grid?: boolean; narrow?: boolean; compact?: boolean; rank?: number; related?: boolean; progress?: number }) {
  return (
    <View style={{
      width: props.related ? "41%" : props.compact ? 116 : "100%", maxWidth: props.related ? 150 : undefined, aspectRatio: 16 / 9,
      borderRadius: props.compact || props.related ? 9 : 0, overflow: "hidden", backgroundColor: color.divider,
      alignItems: "center", justifyContent: "center",
    }}>
      <Image accessible={false} src={playIcon} style={{ width: 26, height: 26, opacity: 0.6 }} />
      {props.video.cover && <Image src={props.video.cover} style={{ position: "absolute", top: 0, left: 0,
        width: "100%", height: "100%", objectFit: "cover" }} />}
      {props.rank !== undefined && (
        <Text style={{
          position: "absolute", top: 4, left: 4, minWidth: 22, textAlign: "center",
          paddingHorizontal: 5, borderRadius: 5, fontSize: 13, lineHeight: 21, fontWeight: "700",
          backgroundColor: medals[props.rank - 1] ?? "#000000bf",
          color: props.rank <= medals.length ? color.background : "#ffffff",
        }}>{props.rank}</Text>
      )}
      {!!props.progress && (
        <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 3, backgroundColor: "#00000080" }}>
          <View style={{ height: 3, width: `${props.progress}%`, backgroundColor: color.accent }} />
        </View>
      )}
      {props.grid && (props.video.views != null || props.video.danmaku != null) && (
        <View style={{ position: "absolute", bottom: 5, left: 5, right: props.video.duration && !props.narrow ? 68 : 5,
          flexDirection: "row", alignItems: "center", overflow: "hidden" }}>
          <View style={{ flexDirection: "row", gap: 5, paddingHorizontal: 4, paddingVertical: 2,
            borderRadius: 4, backgroundColor: "#000000b3", maxWidth: "100%" }}>
            {props.video.views != null && <Stat overlay src={whitePlay} count={props.video.views} />}
            {props.video.danmaku != null && <Stat overlay src={whiteDanmaku} count={props.video.danmaku} />}
          </View>
        </View>
      )}
      {!!props.video.duration && (
        <Text style={{ position: "absolute", bottom: props.narrow ? undefined : 5, top: props.narrow ? 5 : undefined,
          right: 5, paddingHorizontal: 4, paddingVertical: 2,
          borderRadius: 4, backgroundColor: "#000000b3", color: "#ffffff", fontSize: 12 }}>
          {playbackTime(props.video.duration * 1000)}
        </Text>
      )}
    </View>
  );
}

const playPath = "M3 4H21V20H3Z M10 9L15 12 10 15Z";
const danmakuPath = "M3 4H21V20H3Z M7 9H11 M15 9H17 M10 15H17";
const playIcon = icon(playPath, color.secondary);
const danmakuIcon = icon(danmakuPath, color.secondary);
const whitePlay = icon(playPath, "#ffffff");
const whiteDanmaku = icon(danmakuPath, "#ffffff");

function Stat(props: { src: string; count: number; overlay?: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
      <Image src={props.src} style={{ width: 13, height: 13 }} />
      <Text style={{ color: props.overlay ? "#ffffff" : color.secondary, fontSize: props.overlay ? 11 : 12, lineHeight: 15, numberOfLines: 1 }}>
        {compactCount(props.count)}
      </Text>
    </View>
  );
}

export function VideoStats(props: { views?: number | null; danmaku?: number | null }) {
  return (
    <View style={{ flexDirection: "row", gap: 5 }}>
      {props.views != null && <Stat src={playIcon} count={props.views} />}
      {props.danmaku != null && <Stat src={danmakuIcon} count={props.danmaku} />}
    </View>
  );
}

function Byline(props: { video: Video; more?: boolean; grid?: boolean }) {
  return (
    <>
      {!props.grid && (props.video.views !== undefined || props.video.danmaku !== undefined) && (
        <VideoStats views={props.video.views} danmaku={props.video.danmaku} />
      )}
      {(!!props.video.author || !!props.video.badge) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingRight: props.more ? 28 : 0 }}>
          {!!props.video.badge && <Text style={{ maxWidth: props.video.author ? "45%" : "100%",
            color: color.accent, backgroundColor: color.divider, paddingHorizontal: 3, borderRadius: 3,
            fontSize: 10, lineHeight: 15, numberOfLines: 1 }}>{props.video.badge}</Text>}
          {!!props.video.author && <Text style={{ flex: 1, minWidth: 0, color: color.secondary, fontSize: 12,
            lineHeight: 15, numberOfLines: 1 }}>{props.video.author}</Text>}
        </View>
      )}
    </>
  );
}

// Includes the card border, but not the responsive 16:9 cover.
export const cardDetailsHeight = 76;

function CardDetails(props: { video: Video }) {
  return (
    <View style={{ minHeight: cardDetailsHeight - 2, paddingHorizontal: 8, paddingVertical: 7, gap: 5 }}>
      <Text style={{ minHeight: 40, numberOfLines: 2, lineHeight: 20, fontSize: 15, fontWeight: "500", color: color.text }}>
        {props.video.title}
      </Text>
      <Byline video={props.video} more grid />
    </View>
  );
}

const dots = icon("M12 5v.5 M12 11.75v.5 M12 18.5v.5", color.secondary);

function MoreButton(props: { video: Video; run: () => void }) {
  return <Button accessibilityLabel={`更多操作 · ${props.video.title}`} tooltip="更多操作" onPress={props.run}
    style={{ position: "absolute", right: 0, bottom: 0, width: 44, height: 44, borderRadius: 12,
      alignItems: "flex-end", justifyContent: "flex-end", paddingRight: 4, paddingBottom: 3 }}
    hoverStyle={{ backgroundColor: "#ffffff12" }} focusVisibleStyle={{ backgroundColor: color.divider }}>
    <Image accessible={false} src={dots} style={{ width: 22, height: 22 }} />
  </Button>;
}

export function VideoCard(props: { video: Video; narrow?: boolean; open: () => void; more: () => void }) {
  return <View style={{ width: "100%", minWidth: 0 }}>
    <View role="button" focusable testID={`vod-card-${props.video.bvid}`} accessibilityLabel={props.video.title}
      accessibilityDescription={description(props.video)} onPress={props.open}
      onLongPress={props.more} onContextMenu={props.more}
      style={{ width: "100%", minWidth: 0, borderRadius: 8, overflow: "hidden",
        backgroundColor: color.surface, borderWidth: 1, borderColor: "transparent" }}
      hoverStyle={{ borderColor: color.secondary }} activeStyle={{ backgroundColor: color.divider }}
      focusVisibleStyle={{ borderColor: color.accent }}>
      <Cover video={props.video} grid narrow={props.narrow} />
      <CardDetails video={props.video} />
    </View>
    <MoreButton video={props.video} run={props.more} />
  </View>;
}

export const rowTitle = { numberOfLines: 2, color: color.text, fontSize: 15, lineHeight: 20, fontWeight: "500" } as const;

export function VideoRow(props: {
  video: Video; open: () => void; more?: () => void; rank?: number; responsive?: boolean; note?: string; testID?: string;
}) {
  return <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0 }}>
    <View role="button" focusable testID={props.testID ?? `vod-card-${props.video.bvid}`}
      accessibilityLabel={[props.rank ? `第 ${props.rank} 名 ${props.video.title}` : props.video.title, props.note].filter(Boolean).join("，")}
      accessibilityDescription={description(props.video)} onPress={props.open}
      onLongPress={props.more} onContextMenu={props.more}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}
      activeStyle={{ opacity: 0.75 }}
      style={{ minWidth: 0, height: 101, flexDirection: "row", alignItems: "center", gap: 10,
        borderBottomColor: color.divider, borderBottomWidth: 1 }}>
      <Cover video={props.video} compact related={props.responsive} rank={props.rank} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={rowTitle}>{props.video.title}</Text>
        <Byline video={props.video} more={!!props.more} />
        {!!props.note && <Text style={{ numberOfLines: 1, color: color.accent, fontSize: 12 }}>{props.note}</Text>}
      </View>
    </View>
    {props.more && <MoreButton video={props.video} run={props.more} />}
  </View>;
}
