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
};

function viewCount(views: number) {
  if (views >= 100_000_000) return `${Math.floor(views / 10_000_000) / 10}亿`;
  if (views >= 10_000) return `${Math.floor(views / 1_000) / 10}万`;
  return String(views);
}

function description(video: Video) {
  return [video.author, video.views !== undefined && `${video.views} 次播放`,
    video.duration && `时长 ${playbackTime(video.duration * 1000)}`].filter(Boolean).join("，");
}

function Cover(props: { video: Video; compact?: boolean }) {
  return (
    <View style={{
      width: props.compact ? 116 : "100%", aspectRatio: 16 / 9,
      borderRadius: props.compact ? 6 : 8, overflow: "hidden", backgroundColor: color.surface,
    }}>
      {props.video.cover && <Image src={props.video.cover} style={{ width: "100%", height: "100%" }} />}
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
      {(!!props.video.author || props.video.views !== undefined) && (
        <View style={{ flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "space-between" }}>
          {!!props.video.author && <Text style={{ flexShrink: 1, numberOfLines: 1, color: color.secondary, fontSize: 12 }}>
            {props.video.author}
          </Text>}
          {props.video.views !== undefined && <Text style={{ numberOfLines: 1, color: color.secondary, fontSize: 12 }}>
            {`${viewCount(props.video.views)} 播放`}
          </Text>}
        </View>
      )}
    </>
  );
}

export function VideoCard(props: { video: Video; open: () => void }) {
  return (
    <Button
      testID={`vod-card-${props.video.bvid}`} accessibilityLabel={props.video.title}
      accessibilityDescription={description(props.video)} onPress={props.open}
      style={{
        width: "100%", minWidth: 0, alignItems: "stretch", borderRadius: 10,
        borderWidth: 1, borderColor: "transparent",
      }}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderColor: color.accent }}
    >
      <Cover video={props.video} />
      <View style={{ minHeight: 72, paddingHorizontal: 6, paddingTop: 6, paddingBottom: 8, gap: 4 }}>
        <Text style={{ minHeight: 38, numberOfLines: 2, lineHeight: 19, fontSize: 15, fontWeight: "600", color: color.text }}>
          {props.video.title}
        </Text>
        <Byline video={props.video} />
      </View>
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
      {props.rank !== undefined && <Text style={{ width: 24, color: color.accent, fontWeight: "700" }}>{props.rank}</Text>}
      <Cover video={props.video} compact />
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <Text style={{ numberOfLines: 2, color: color.text, fontSize: 16, fontWeight: "600" }}>{props.video.title}</Text>
        <Byline video={props.video} />
        {!!props.note && <Text style={{ numberOfLines: 1, color: color.accent, fontSize: 12 }}>{props.note}</Text>}
      </View>
    </Button>
  );
}
