import { Image, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color } from "./Controls";

export type Video = {
  bvid: string;
  title: string;
  author: string;
  cover: string | null;
};

export function VideoRow(props: { video: Video; open: () => void; rank?: number }) {
  return (
    <Button
      testID={`vod-card-${props.video.bvid}`}
      accessibilityLabel={props.rank ? `第 ${props.rank} 名 ${props.video.title}` : props.video.title}
      onPress={props.open}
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
        <Text style={{ numberOfLines: 1, color: color.secondary, fontSize: 13 }}>{props.video.author}</Text>
      </View>
    </Button>
  );
}
