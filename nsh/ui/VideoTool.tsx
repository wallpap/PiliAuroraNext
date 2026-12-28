import { Hint } from "./Hint";
import { Canvas, Path2D, Text, View } from "nsh";
import { color, likePath } from "./Paint";

const paths = {
  like: likePath,
  dislike: "M3 14 H7 V3 H3 Z M7 13 Q11 16 12 21 Q16 22 15 15 H20 Q22 15 21 11 L19 5 Q18 3 16 3 H7",
  coin: "M12 2 C25 2 25 22 12 22 C-1 22 -1 2 12 2 Z M7 8 H17 M12 8 V18 M8 16 V12 H16 V16",
  star: "M12 2 L15 8.5 L22 9.5 L17 14.5 L18 21.5 L12 18 L6 21.5 L7 14.5 L2 9.5 L9 8.5 Z",
  later: "M12 2 C25 2 25 22 12 22 C-1 22 -1 2 12 2 Z M12 6 V12 L16 15",
  share: "M3 18 Q3 7 14 7 V3 L22 11 L14 18 V14 Q7 13 3 20 Z",
  triple: "M2 7 L7 12 L12 4 L17 12 L22 7 L19 18 H5 Z M6 21 H18",
  download: "M12 3 V15 M6 9 L12 15 L18 9 M3 15 V19 Q3 21 5 21 H19 Q21 21 21 19 V15",
  related: "M4 3 H20 Q22 3 22 5 V16 Q22 18 20 18 H4 Q2 18 2 16 V5 Q2 3 4 3 Z M10 7 L15 10.5 L10 14 Z M6 21 H18",
  collection: "M6 3 H18 M4 7 H20 M2 11 H22 V21 H2 Z M10 14 L14 16 L10 18 Z",
};

export function VideoTool(props: {
  hold?: () => void;
  compact?: boolean; icon: keyof typeof paths; label: string; caption: string; selected?: boolean; disabled?: boolean; run: () => void;
}) {
  const accent = () => props.compact ? color.playerAccent : color.accent;
  const ink = () => props.selected ? accent() : props.compact ? "#ffffff" : color.secondary;
  return (
    <View role="button" focusable accessibilityLabel={props.label} accessibilityState={{ selected: props.selected }}
      accessibilityHint={props.hold ? "长按打开三连确认" : undefined}
      tooltip={<Hint label={props.hold ? props.label + " · 右键三连" : props.label} />}
      onLongPress={props.hold} onContextMenu={props.hold}
      disabled={props.disabled} onPress={props.run}
      style={{ flex: 1, minWidth: 44, minHeight: props.compact ? 44 : 56, gap: 5, alignItems: "center", justifyContent: "center",
        borderRadius: 12, borderWidth: 1, borderColor: "transparent" }}
      hoverStyle={{ backgroundColor: props.compact ? "#ffffff18" : color.surface }}
      activeStyle={{ backgroundColor: props.compact ? "#ffffff30" : color.divider }}
      focusVisibleStyle={{ borderColor: accent() }} disabledStyle={{ opacity: props.selected ? 0.85 : 0.5 }}>
      <Canvas accessible={false} style={{ width: 24, height: 24, pointerEvents: "none" }} draw={(cx) => {
        const path = new Path2D(paths[props.icon]);
        if (props.selected && (props.icon === "like" || props.icon === "dislike" || props.icon === "star" || props.icon === "triple")) {
          cx.fillStyle = ink();
          cx.fill(path);
        }
        cx.lineJoin = "round";
        cx.lineCap = "round";
        cx.strokeStyle = ink();
        cx.lineWidth = 1.8;
        cx.stroke(path);
      }} />
      {!props.compact && <Text style={{ color: ink(), fontSize: 12, lineHeight: 16, numberOfLines: 1 }}>{props.caption}</Text>}
    </View>
  );
}
