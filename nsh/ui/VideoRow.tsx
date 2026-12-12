import { Image, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color } from "./Controls";

export type Video = {
  bvid: string;
  title: string;
  author: string;
  cover: string | null;
};

export function VideoCard(props: { video: Video; open: () => void }) {
  const coverStyle = { width: "100%", aspectRatio: 16 / 9, borderRadius: 8, backgroundColor: color.surface } as const;
  return (
    <Button
      testID={`vod-card-${props.video.bvid}`} accessibilityLabel={props.video.title} onPress={props.open}
      style={{
        width: "100%", minWidth: 0, alignItems: "stretch", borderRadius: 10,
        borderWidth: 1, borderColor: "transparent",
      }}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderColor: color.accent }}
    >
      {props.video.cover
        ? <Image src={props.video.cover} style={coverStyle} />
        : <View style={coverStyle} />}
      <View style={{ minHeight: 72, paddingHorizontal: 6, paddingTop: 6, paddingBottom: 8, gap: 4 }}>
        <Text style={{ minHeight: 38, numberOfLines: 2, lineHeight: 19, fontSize: 15, fontWeight: "600", color: color.text }}>
          {props.video.title}
        </Text>
        {!!props.video.author && <Text style={{ numberOfLines: 1, color: color.secondary, fontSize: 12 }}>{props.video.author}</Text>}
      </View>
    </Button>
  );
}

export function VideoRow(props: { video: Video; open: () => void; rank?: number; note?: string; testID?: string }) {
  return (
    <Button
      testID={props.testID ?? `vod-card-${props.video.bvid}`}
      accessibilityLabel={[props.rank ? `第 ${props.rank} 名 ${props.video.title}` : props.video.title, props.note].filter(Boolean).join("，")}
      onPress={props.open}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}
      style={{
        flexGrow: 1, flexShrink: 1, minWidth: 0, height: 101, flexDirection: "row", justifyContent: "flex-start",
        alignItems: "center", gap: 12, borderBottomColor: color.divider, borderBottomWidth: 1,
      }}
    >
      {props.rank !== undefined && <Text style={{ width: 24, color: color.accent, fontWeight: "700" }}>{props.rank}</Text>}
      <View style={{ width: 116, height: 65, borderRadius: 6, overflow: "hidden", backgroundColor: color.surface }}>
        {props.video.cover && <Image src={props.video.cover} style={{ width: "100%", height: "100%" }} />}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <Text style={{ numberOfLines: 2, color: color.text, fontSize: 16, fontWeight: "600" }}>{props.video.title}</Text>
        {!!props.video.author && <Text style={{ numberOfLines: 1, color: color.secondary, fontSize: 13 }}>{props.video.author}</Text>}
        {!!props.note && <Text style={{ numberOfLines: 1, color: color.accent, fontSize: 12 }}>{props.note}</Text>}
      </View>
    </Button>
  );
}
