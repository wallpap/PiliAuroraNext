import { Image, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color, playbackTime } from "./Controls";

export type Video = {
  bvid: string;
  title: string;
  author: string;
  cover: string | null;
  duration?: number;
  views?: number;
  danmaku?: number;
};

function compactCount(count: number) {
  if (count < 10_000) return String(count);
  const large = count >= 100_000_000;
  const unit = large ? 100_000_000 : 10_000;
  // Leave room for both labels on a 140px card. Screen readers get the exact counts.
  const scale = count >= 100 * unit ? 1 : 10;
  return Math.floor(count / (unit / scale)) / scale + (large ? "亿" : "万");
}

function description(video: Video) {
  return [video.author, video.views !== undefined && `${video.views} 次播放`,
    video.danmaku !== undefined && `${video.danmaku} 条弹幕`,
    video.duration && `时长 ${playbackTime(video.duration * 1000)}`].filter(Boolean).join("，");
}

const medals = ["#ffda80", "#d6e2ef", "#f6b791"];

function Cover(props: { video: Video; compact?: boolean; rank?: number }) {
  return (
    <View style={{
      width: props.compact ? 116 : "100%", aspectRatio: 16 / 9,
      borderRadius: props.compact ? 6 : 0, overflow: "hidden", backgroundColor: color.surface,
    }}>
      {props.video.cover && <Image src={props.video.cover} style={{ width: "100%", height: "100%" }} />}
      {props.rank !== undefined && (
        <Text style={{
          position: "absolute", top: 4, left: 4, minWidth: 22, textAlign: "center",
          paddingHorizontal: 5, borderRadius: 5, fontSize: 13, lineHeight: 21, fontWeight: "700",
          backgroundColor: medals[props.rank - 1] ?? "#000000bf",
          color: props.rank <= medals.length ? color.background : "#ffffff",
        }}>{props.rank}</Text>
      )}
      {!!props.video.duration && (
        <Text style={{ position: "absolute", bottom: 5, right: 5, paddingHorizontal: 4, paddingVertical: 2,
          borderRadius: 4, backgroundColor: "#000000b3", color: "#ffffff", fontSize: 12 }}>
          {playbackTime(props.video.duration * 1000)}
        </Text>
      )}
    </View>
  );
}

function Byline(props: { video: Video }) {
  return (
    <>
      {(props.video.views !== undefined || props.video.danmaku !== undefined) && (
        <View style={{ flexDirection: "row", gap: 4 }}>
          {props.video.views !== undefined && <Text style={{ color: color.secondary, fontSize: 11, lineHeight: 15, numberOfLines: 1 }}>
            {`${compactCount(props.video.views)} 播放`}
          </Text>}
          {props.video.danmaku !== undefined && <Text style={{ color: color.secondary, fontSize: 11, lineHeight: 15, numberOfLines: 1 }}>
            {`${compactCount(props.video.danmaku)} 弹幕`}
          </Text>}
        </View>
      )}
      {!!props.video.author && <Text style={{ color: color.secondary, fontSize: 12, lineHeight: 15, numberOfLines: 1 }}>
        {props.video.author}
      </Text>}
    </>
  );
}

// Includes the card border, but not the responsive 16:9 cover.
export const cardDetailsHeight = 86;

function CardDetails(props: { video: Video }) {
  return (
    <View style={{ minHeight: cardDetailsHeight - 2, paddingHorizontal: 7, paddingVertical: 6, gap: 2 }}>
      <Text style={{ minHeight: 38, numberOfLines: 2, lineHeight: 19, fontSize: 14, fontWeight: "500", color: color.text }}>
        {props.video.title}
      </Text>
      <Byline video={props.video} />
    </View>
  );
}

export function VideoCard(props: { video: Video; open: () => void }) {
  return (
    <Button
      testID={`vod-card-${props.video.bvid}`} accessibilityLabel={props.video.title}
      accessibilityDescription={description(props.video)} onPress={props.open}
      style={{
        width: "100%", minWidth: 0, alignItems: "stretch", borderRadius: 12, overflow: "hidden",
        backgroundColor: color.surface,
        borderWidth: 1, borderColor: "transparent",
      }}
      hoverStyle={{ borderColor: color.secondary }} activeStyle={{ backgroundColor: color.divider }}
      focusVisibleStyle={{ borderColor: color.accent }}
    >
      <Cover video={props.video} />
      <CardDetails video={props.video} />
    </Button>
  );
}

export function VideoRow(props: { video: Video; open: () => void; rank?: number; note?: string; testID?: string }) {
  return (
    <Button
      testID={props.testID ?? `vod-card-${props.video.bvid}`}
      accessibilityLabel={[props.rank ? `第 ${props.rank} 名 ${props.video.title}` : props.video.title, props.note].filter(Boolean).join("，")}
      accessibilityDescription={description(props.video)} onPress={props.open}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}
      style={{
        flexGrow: 1, flexShrink: 1, minWidth: 0, height: 101, flexDirection: "row", justifyContent: "flex-start",
        alignItems: "center", gap: 12, borderBottomColor: color.divider, borderBottomWidth: 1,
      }}
    >
      <Cover video={props.video} compact rank={props.rank} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ numberOfLines: 2, color: color.text, fontSize: 16, fontWeight: "600" }}>{props.video.title}</Text>
        <Byline video={props.video} />
        {!!props.note && <Text style={{ numberOfLines: 1, color: color.accent, fontSize: 12 }}>{props.note}</Text>}
      </View>
    </Button>
  );
}
