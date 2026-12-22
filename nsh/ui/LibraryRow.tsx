import { Image, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color, playbackTime } from "./Controls";
import { icon } from "./IconSource";
import { Cover, description, type Video } from "./VideoRow";

const tools = {
  edit: icon("M4 16L16 4 20 8 8 20H4Z M13 7L17 11", color.secondary),
  unsubscribe: icon("M5 3H19V21L12 16L5 21Z M9 9H15", color.secondary),
  remove: icon("M4 6H20 M9 3H15 M6 6L7 21H17L18 6 M10 10V17 M14 10V17", color.secondary),
  select: icon("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0", color.secondary),
  checked: icon("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M8 12L11 15 16 9", color.accent),
  refresh: icon("M20 10A8 8 0 1 0 19 17 M20 4V10H14", color.secondary),
  search: icon("M17 10a7 7 0 1 0-14 0a7 7 0 1 0 14 0 M15 15L21 21", color.accent),
};

export function LibraryTool(props: { name: keyof typeof tools; label: string; run: () => void; disabled?: boolean }) {
  return (
    <Button accessibilityLabel={props.label} tooltip={props.label} disabled={props.disabled} onPress={props.run}
      selected={props.name === "checked"} disabledStyle={{ opacity: 0.45 }}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}>
      <Image src={tools[props.name]} style={{ width: 21, height: 21 }} />
    </Button>
  );
}

export function LibraryVideo(props: {
  video: Video; open: () => void; testID: string; positionMs?: number; completed?: boolean; time?: string;
}) {
  const note = () => props.completed ? "已看完" : props.positionMs ? `上次看到 ${playbackTime(props.positionMs)}` : "";
  const progress = () => props.completed ? 100 : props.video.duration && props.positionMs
    ? Math.min(100, props.positionMs / (props.video.duration * 1000) * 100) : 0;
  return (
    <Button testID={props.testID} accessibilityLabel={[props.video.title, note(), props.time].filter(Boolean).join("，")}
      accessibilityDescription={description(props.video)} onPress={props.open}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
      style={{ flex: 1, minWidth: 0, height: 101, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 10 }}>
      <Cover video={props.video} related progress={progress()} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={{ numberOfLines: 2, fontSize: 15, lineHeight: 20, fontWeight: "500", color: color.text }}>{props.video.title}</Text>
        {!!props.video.author && <Text style={{ numberOfLines: 1, fontSize: 12, color: color.secondary }}>{props.video.author}</Text>}
        {(!!note() || !!props.time) && <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {!!props.time && <Text style={{ fontSize: 12, color: color.secondary }}>{props.time}</Text>}
          {!!note() && <Text style={{ flexShrink: 1, numberOfLines: 1, fontSize: 12, color: color.accent }}>{note()}</Text>}
        </View>}
      </View>
    </Button>
  );
}
