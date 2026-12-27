import { Canvas, Path2D, Text, View } from "nsh";
import { Action, color } from "./Controls";

// Native canvas rendition of assets/images/error_dark.svg.
function EmptyFolder() {
  return <Canvas accessible={false} style={{ width: 264, maxWidth: "100%", height: 198, flexShrink: 1 }}
    draw={(cx, { width, height }) => {
      const scale = Math.min(width / 320, height / 240);
      if (scale <= 0) return;
      cx.translate((width - 320 * scale) / 2, (height - 240 * scale) / 2);
      cx.scale(scale, scale);
      cx.lineCap = "round";
      cx.strokeStyle = "#8e9eb373";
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
        cx.strokeStyle = "#8397af";
        cx.lineWidth = 2.5;
        cx.stroke(shape);
      };
      panel("M78 86Q78 72 92 72H128L141 85H226Q240 85 240 99V179Q240 192 226 192H92Q78 192 78 178Z", "#344253");
      cx.beginPath();
      cx.roundRect(102, 50, 109, 113, 10);
      cx.fillStyle = "#4d5563";
      cx.fill();
      cx.strokeStyle = "#8a939d";
      cx.lineWidth = 2;
      cx.stroke();
      cx.lineWidth = 4;
      cx.strokeStyle = "#a1adb8";
      cx.stroke(new Path2D("M120 74H171M120 87H189"));
      panel("M76 111Q75 102 88 102H229Q242 102 240 115L227 187Q226 193 217 193H98Q87 193 86 184Z", "#46566a");
      cx.strokeStyle = "#a9bacd";
      cx.lineWidth = 3;
      cx.stroke(new Path2D("M134 145H181"));
      cx.restore();
      cx.beginPath();
      cx.arc(243, 177, 26, 0, Math.PI * 2);
      cx.fillStyle = "#635e58";
      cx.fill();
      cx.strokeStyle = "#b8ac98";
      cx.lineWidth = 2;
      cx.stroke();
      cx.stroke(new Path2D("M56 68V80M50 74H62"));
      cx.strokeStyle = "#e5d2b2";
      cx.lineWidth = 3;
      cx.stroke(new Path2D("M233 177H253"));
      cx.beginPath();
      cx.arc(267, 80, 4, 0, Math.PI * 2);
      cx.fillStyle = "#9dadbe";
      cx.fill();
    }} />;
}

export function EmptyState(props: {
  message: string;
  action?: { label: string; accessibilityLabel?: string; run: () => void };
}) {
  return <View style={{ flex: 1, minHeight: 0, justifyContent: "center", alignItems: "center", gap: 12, padding: 12 }}>
    <EmptyFolder />
    <Text style={{ color: color.text, fontSize: 16, textAlign: "center" }}>{props.message}</Text>
    {props.action && <Action label={props.action.label} accessibilityLabel={props.action.accessibilityLabel}
      run={props.action.run} />}
  </View>;
}
