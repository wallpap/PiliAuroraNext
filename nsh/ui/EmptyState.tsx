import { Canvas, Path2D, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color } from "./Controls";

// Shared geometry and light/dark fills from assets/images/error.svg and error_dark.svg.
function EmptyFolder(props: { height: number }) {
  return <Canvas accessible={false} style={{ width: props.height * 4 / 3, maxWidth: "100%", height: props.height, flexShrink: 1 }}
    draw={(cx, { width, height }) => {
      const scale = Math.min(width / 320, height / 240);
      if (scale <= 0) return;
      cx.translate((width - 320 * scale) / 2, (height - 240 * scale) / 2);
      cx.scale(scale, scale);
      const dark = color.isDark;
      cx.save();
      cx.translate(164, 211);
      cx.scale(77, 6);
      cx.beginPath();
      cx.arc(0, 0, 1, 0, Math.PI * 2);
      cx.fillStyle = dark ? "#0000001f" : "#8e92981f";
      cx.fill();
      cx.restore();
      cx.strokeStyle = dark ? "#8e9eb373" : "#a7acb473";
      cx.lineWidth = 1.5;
      cx.setLineDash([3, 8]);
      cx.stroke(new Path2D("M55 167C35 111 79 44 163 39C231 35 284 86 265 147"));
      cx.setLineDash([]);
      cx.save();
      cx.translate(157, 132);
      cx.rotate(-7 * Math.PI / 180);
      cx.translate(-157, -132);
      const panel = (path: string, fill: string) => {
        const shape = new Path2D(path);
        cx.fillStyle = fill;
        cx.fill(shape);
        cx.strokeStyle = dark ? "#8397af" : "#8c96a3";
        cx.lineWidth = 2.5;
        cx.stroke(shape);
      };
      panel("M78 86Q78 72 92 72H128L141 85H226Q240 85 240 99V179Q240 192 226 192H92Q78 192 78 178Z", dark ? "#344253" : "#cdd4dc");
      cx.beginPath();
      cx.roundRect(102, 50, 109, 113, 10);
      cx.fillStyle = dark ? "#4d5563" : "#eceae6";
      cx.fill();
      cx.strokeStyle = dark ? "#8a939d" : "#aca9a3";
      cx.lineWidth = 2;
      cx.stroke();
      cx.lineCap = "round";
      cx.lineWidth = 4;
      cx.strokeStyle = dark ? "#a1adb8" : "#c4c0ba";
      cx.stroke(new Path2D("M120 74H171M120 87H189"));
      panel("M76 111Q75 102 88 102H229Q242 102 240 115L227 187Q226 193 217 193H98Q87 193 86 184Z", dark ? "#46566a" : "#dce1e7");
      cx.strokeStyle = dark ? "#a9bacd" : "#9aa4b0";
      cx.lineWidth = 3;
      cx.stroke(new Path2D("M134 145H181"));
      cx.restore();
      cx.beginPath();
      cx.arc(243, 177, 26, 0, Math.PI * 2);
      cx.fillStyle = dark ? "#635e58" : "#e9ddcb";
      cx.fill();
      cx.strokeStyle = dark ? "#b8ac98" : "#b5a58e";
      cx.lineWidth = 2;
      cx.stroke();
      cx.lineCap = "round";
      cx.stroke(new Path2D("M56 68V80M50 74H62"));
      cx.strokeStyle = dark ? "#e5d2b2" : "#a08e73";
      cx.lineWidth = 3;
      cx.stroke(new Path2D("M233 177H253"));
      cx.beginPath();
      cx.arc(267, 80, 4, 0, Math.PI * 2);
      cx.fillStyle = dark ? "#9dadbe" : "#b9c3ce";
      cx.fill();
    }} />;
}

export function EmptyState(props: {
  message: string;
  action?: { label: string; accessibilityLabel?: string; run: () => void };
  scrollHeight?: number;
}) {
  const compact = () => props.scrollHeight !== undefined && props.scrollHeight < 350;
  return <View style={{ alignItems: "center", justifyContent: "center",
    ...(props.scrollHeight === undefined ? { flex: 1, minHeight: 0, paddingVertical: 8 }
      : { paddingTop: compact() ? 8 : 40, paddingBottom: 40 }) }}>
    <EmptyFolder height={compact() ? Math.min(200, Math.max(60, props.scrollHeight! - 110)) : 200} />
    <Text style={{ color: color.onSurface, fontSize: 14, lineHeight: 20, fontWeight: "500", textAlign: "center",
      paddingHorizontal: 16, paddingVertical: 5, marginTop: compact() ? 8 : 30 }}>{props.message}</Text>
    {props.action && <Button accessibilityLabel={props.action.accessibilityLabel ?? props.action.label}
      onPress={props.action.run} style={{ minHeight: 48, justifyContent: "center", borderRadius: 24 }}
      hoverStyle={{ backgroundColor: color.primary + "14" }} focusVisibleStyle={{ backgroundColor: color.primary + "1a" }}>
      <View style={{ minHeight: 40, minWidth: props.scrollHeight === undefined ? 64 : 104, alignItems: "center",
        justifyContent: "center", paddingHorizontal: 24, borderRadius: 20, backgroundColor: color.primary + "14" }}>
        <Text style={{ color: color.primary, fontSize: 14, fontWeight: "500" }}>{props.action.label}</Text>
      </View>
    </Button>}
  </View>;
}
