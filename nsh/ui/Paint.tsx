import { Canvas, signal, type CanvasRenderingContext2D } from "nsh";

export const pureBlack = signal(false);

export const color = {
  get background() { return pureBlack() ? "#000000" : "#101116"; },
  get surface() { return pureBlack() ? "#141419" : "#1c1e26"; },
  divider: "#343642",
  text: "#f5f4fa",
  secondary: "#b3b4c3",
  accent: "#ff99b8",
};

export const likePath = "M3 10 H7 V21 H3 Z M7 11 Q11 8 12 3 Q16 2 15 9 H20 Q22 9 21 13 L19 19 Q18 21 16 21 H7";

const overlay = { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, pointerEvents: "none" } as const;

function blend(cx: CanvasRenderingContext2D, width: number, height: number, from: string, to: string) {
  const gradient = cx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  return gradient;
}

export function ProfileBackdrop() {
  return <Canvas accessible={false} style={overlay} draw={(cx, { width, height }) => {
    if (width < 2 || height < 2) return;
    cx.fillStyle = blend(cx, width, height, "#522e46", "#202438");
    cx.fillRect(0, 0, width, height);
    for (const radius of [42, 76, 110]) {
      cx.beginPath();
      cx.arc(width - 24, 0, radius, 0, Math.PI * 2);
      cx.fillStyle = "#ffb0cb0c";
      cx.fill();
    }
  }} />;
}

// Decorative layers only. The parent owns hit testing, focus, text and semantics.
export function Surface(props: { kind: "primary" | "tonal" | "field" | "selection"; disabled?: boolean }) {
  return <Canvas accessible={false} style={overlay} draw={(cx, { width, height }) => {
    if (width < 2 || height < 2) return;
    const primary = props.kind === "primary";
    const field = props.kind === "field";
    const selected = props.kind === "selection";
    cx.beginPath();
    cx.roundRect(0.5, 0.5, width - 1, height - 1, field || selected ? height / 2 : Math.min(height / 2, 16));
    cx.fillStyle = props.disabled ? color.surface : primary ? blend(cx, width, height, "#ffb3c1", "#ff87ae")
      : selected ? blend(cx, width, height, "#592d43", "#402438")
      : field ? blend(cx, width, height, "#262732", "#20212b") : blend(cx, width, height, "#30303d", "#262733");
    cx.fill();
    cx.lineWidth = 1;
    cx.strokeStyle = props.disabled ? color.divider : primary ? "#ffc3d5" : selected ? "#753c59" : "#ffffff12";
    cx.stroke();
  }} />;
}

export function SwitchArt(props: { checked: boolean; disabled: boolean }) {
  return <Canvas accessible={false} style={{ width: 46, height: 28, pointerEvents: "none", opacity: props.disabled ? 0.45 : 1 }}
    draw={(cx) => {
      const on = props.checked;
      cx.beginPath();
      cx.roundRect(1, 1, 44, 26, 13);
      cx.fillStyle = on ? blend(cx, 46, 28, "#ffb5c7", "#ff83aa") : "#292b35";
      cx.fill();
      if (!on) {
        cx.strokeStyle = "#85889b";
        cx.lineWidth = 1.5;
        cx.stroke();
      }
      cx.beginPath();
      cx.arc(on ? 32 : 14, 14, on ? 10 : 7, 0, 2 * Math.PI);
      cx.fillStyle = on ? "#4e1931" : color.secondary;
      cx.fill();
      if (on) {
        cx.beginPath();
        cx.moveTo(27.5, 14);
        cx.lineTo(31, 17);
        cx.lineTo(36.5, 11);
        cx.strokeStyle = "#ffd5e1";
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
    cx.quadraticCurveTo(13, 0, 24, 4);
    cx.strokeStyle = color.accent;
    cx.lineCap = "round";
    cx.lineWidth = 3;
    cx.stroke();
  }} />;
}

export function BackArrow() {
  return <Canvas accessible={false} style={{ width: 24, height: 24, pointerEvents: "none" }} draw={(cx) => {
    cx.beginPath();
    cx.moveTo(15, 4);
    cx.lineTo(7, 12);
    cx.lineTo(15, 20);
    cx.strokeStyle = color.text;
    cx.lineWidth = 2.2;
    cx.lineJoin = "round";
    cx.lineCap = "round";
    cx.stroke();
  }} />;
}
