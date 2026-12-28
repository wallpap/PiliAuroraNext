import { Canvas } from "nsh";
import { color } from "./Theme";
export { applyTheme, color, hasDynamicColors } from "./Theme";

export const likePath = "M3 10 H7 V21 H3 Z M7 11 Q11 8 12 3 Q16 2 15 9 H20 Q22 9 21 13 L19 19 Q18 21 16 21 H7";

const overlay = { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, pointerEvents: "none" } as const;

// Decorative layers only. The parent owns hit testing, focus, text and semantics.
export function Surface(props: { kind: "primary" | "tonal" | "field" | "selection"; disabled?: boolean }) {
  return <Canvas accessible={false} style={overlay} draw={(cx, { width, height }) => {
    if (width < 2 || height < 2) return;
    cx.beginPath();
    cx.roundRect(0, 0, width, height, Math.min(width, height) / 2);
    if (props.disabled) cx.fillStyle = color.onSurface + "1f";
    else if (props.kind === "primary") cx.fillStyle = color.primary;
    else if (props.kind === "field") cx.fillStyle = color.surfaceContainerHigh;
    else cx.fillStyle = color.secondaryContainer;
    cx.fill();
  }} />;
}

export function SwitchArt(props: { checked: boolean; disabled: boolean }) {
  return <Canvas accessible={false} style={{ width: 52, height: 32, flexShrink: 0, pointerEvents: "none" }}
    draw={(cx) => {
      const on = props.checked;
      cx.beginPath();
      cx.roundRect(0, 0, 52, 32, 16);
      cx.fillStyle = on ? (props.disabled ? color.onSurface + "1f" : color.primary)
        : color.surfaceContainerHighest + (props.disabled ? "1f" : "");
      cx.fill();
      if (!on) {
        cx.beginPath();
        cx.roundRect(1, 1, 50, 30, 15);
        cx.strokeStyle = props.disabled ? color.onSurface + "1f" : color.outline;
        cx.lineWidth = 2;
        cx.stroke();
      }
      cx.beginPath();
      cx.arc(on ? 36 : 16, 16, on ? 12 : 8, 0, 2 * Math.PI);
      cx.fillStyle = on ? (props.disabled ? color.background : color.onPrimary)
        : props.disabled ? color.onSurface + "61" : color.outline;
      cx.fill();
      if (on) {
        cx.beginPath();
        cx.moveTo(30, 16);
        cx.lineTo(34, 20);
        cx.lineTo(42, 12);
        cx.strokeStyle = props.disabled ? color.onSurface + "61" : color.primary;
        cx.lineWidth = 1.8;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.stroke();
      }
    }} />;
}

export function TabMark() {
  return <Canvas accessible={false} style={{ width: 26, height: 6, position: "absolute", bottom: 2,
    alignSelf: "center", pointerEvents: "none" }} draw={(cx) => {
    cx.beginPath();
    cx.moveTo(2, 4);
    cx.lineTo(24, 4);
    cx.strokeStyle = color.accent;
    cx.lineCap = "round";
    cx.lineWidth = 3;
    cx.stroke();
  }} />;
}

export function BackArrow(props: { stroke?: string }) {
  return <Canvas accessible={false} style={{ width: 24, height: 24, pointerEvents: "none" }} draw={(cx) => {
    cx.beginPath();
    cx.moveTo(20, 12);
    cx.lineTo(5, 12);
    cx.moveTo(12, 5);
    cx.lineTo(5, 12);
    cx.lineTo(12, 19);
    cx.strokeStyle = props.stroke ?? color.text;
    cx.lineWidth = 2;
    cx.lineJoin = "round";
    cx.lineCap = "round";
    cx.stroke();
  }} />;
}
