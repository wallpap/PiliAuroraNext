import { Hint } from "./Hint";
import { Canvas, Path2D, signal, Text, View } from "nsh";
import { Button, Slider } from "nsh/base";
import { color, playbackTime } from "./Controls";
import { chapterAt, type Chapter } from "./PlaybackMetadata";

// 24×24 paths, shared by the inline and fullscreen toolbars.
const paths = {
  play: "M6 4 Q6 2 8 3 L21 11 Q22.5 12 21 13 L8 21 Q6 22 6 20 Z",
  pause: "M5 4 H10 V20 H5 Z M14 4 H19 V20 H14 Z",
  expand: "M4 9 V4 H9 M15 4 H20 V9 M20 15 V20 H15 M9 20 H4 V15",
  collapse: "M4 9 H9 V4 M15 4 V9 H20 M20 15 H15 V20 M9 20 V15 H4",
  lock: "M7 10 V7 A5 5 0 0 1 17 7 V10 M6 10 H18 Q20 10 20 12 V19 Q20 21 18 21 H6 Q4 21 4 19 V12 Q4 10 6 10 Z M12 14 V17",
  unlock: "M7 10 V7 A5 5 0 0 1 17 7 M6 10 H18 Q20 10 20 12 V19 Q20 21 18 21 H6 Q4 21 4 19 V12 Q4 10 6 10 Z M12 14 V17",
  volume: "M3 9 H7 L12 5 V19 L7 15 H3 Z M15 9 Q18 12 15 15 M18 6 Q24 12 18 18",
  mute: "M3 9 H7 L12 5 V19 L7 15 H3 Z M16 10 L21 15 M21 10 L16 15",
  danmaku: "M5 4 H19 Q22 4 22 7 V16 Q22 19 19 19 H13 L9 22 V19 H5 Q2 19 2 16 V7 Q2 4 5 4 Z M6 9 H13 M17 9 H18 M10 14 H18 M6 14 H6.5",
  captions: "M5 5 H19 Q22 5 22 8 V16 Q22 19 19 19 H5 Q2 19 2 16 V8 Q2 5 5 5 Z M6 11 H10 M14 11 H18 M6 15 H13 M17 15 H18",
  pip: "M21 10 V5 H3 V19 H9 M12 12 H21 V19 H12 Z",
  detach: "M11 5 H4 V20 H19 V13 M12 12 L21 3 M14 3 H21 V10",
  more: "M5 12 H5.1 M12 12 H12.1 M19 12 H19.1",
  info: "M12 3 A9 9 0 1 1 11.99 3 M12 11 V17 M12 7.5 V7.7",
  copy: "M9 8 H20 V21 H9 Z M15 5 V3 H4 V16 H6",
  close: "M6 6 L18 18 M6 18 L18 6",
  timer: "M12 3 A9 9 0 1 1 11.99 3 M12 7 V12 L16 14",
  order: "M4 6 H20 M4 12 H14 M4 18 H10 M17 13 L22 16.5 L17 20 Z",
  fit: "M4 5 H20 Q22 5 22 7 V17 Q22 19 20 19 H4 Q2 19 2 17 V7 Q2 5 4 5 Z M6 12 V9 H10 M14 15 H18 V12",
  tune: "M3 6 H8 M12 6 H21 M3 12 H14 M18 12 H21 M3 18 H6 M10 18 H21 M10 4 V8 M16 10 V14 M8 16 V20",
};

export function PlayerButton(props: {
  overlay?: boolean;
  label: string; icon?: keyof typeof paths; text?: string; disabled?: boolean; selected?: boolean; run: () => void;
}) {
  const accent = () => props.overlay ? color.playerAccent : color.accent;
  const foreground = () => props.overlay ? "#ffffff" : color.text;
  const ink = () => props.selected ? accent() : foreground();
  return <Button accessibilityLabel={props.label} tooltip={<Hint label={props.label} />} selected={props.selected}
    disabled={props.disabled} onPress={props.run}
    style={{ minWidth: 44, height: 44, paddingHorizontal: 6, borderRadius: 16,
      justifyContent: "center", alignItems: "center", borderWidth: 1, borderColor: "transparent" }}
    hoverStyle={{ backgroundColor: foreground() + "18" }} activeStyle={{ backgroundColor: foreground() + "30" }}
    focusVisibleStyle={{ borderColor: accent() }} disabledStyle={{ opacity: 0.45 }}>
    {props.icon ? <Canvas accessible={false} style={{ width: 24, height: 24, pointerEvents: "none" }} draw={(cx) => {
      const name = props.icon;
      if (!name) return;
      const path = new Path2D(paths[name]);
      if (name === "play" || name === "pause") {
        cx.fillStyle = ink();
        cx.fill(path);
      } else {
        cx.strokeStyle = ink();
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.lineWidth = name === "more" ? 3.6 : name === "expand" || name === "collapse" ? 2.2 : 1.8;
        cx.stroke(path);
      }
    }} /> : <Text style={{ color: ink(), fontSize: 14, fontWeight: "600" }}>{props.text}</Text>}
  </Button>;
}

export function ControlShade(props: { top?: boolean }) {
  return <Canvas accessible={false} style={{ position: "absolute", left: 0, right: 0, top: props.top ? 0 : -24, bottom: props.top ? -20 : 0,
    pointerEvents: "none" }} draw={(cx, { width, height }) => {
    const shade = cx.createLinearGradient(0, props.top ? height : 0, 0, props.top ? 0 : height);
    shade.addColorStop(0, "#00000000");
    shade.addColorStop(0.52, "#00000070");
    shade.addColorStop(1, "#000000b8");
    cx.fillStyle = shade;
    cx.fillRect(0, 0, width, height);
  }} />;
}

// Isolate static marks from the changing playhead. Dense chapters share a
// boundary at phone widths so they cannot obscure the underlying progress.
function ChapterMarks(props: { chapters: Chapter[]; duration: number; compact?: boolean }) {
  const inset = props.compact ? 0 : 7;
  return <Canvas testID="chapter-marks" accessible={false}
    style={{ position: "absolute", left: inset, right: inset, bottom: props.compact ? 0 : 16,
      height: props.compact ? 2 : 4, pointerEvents: "none" }}
    draw={(cx, { width, height }) => {
      if (!width || !props.duration) return;
      cx.fillStyle = "#000000df";
      let last = 0;
      for (const item of props.chapters) {
        for (const ms of [item.startMs, item.endMs]) {
          const x = Math.round(width * ms / props.duration);
          if (x - last < 5 || x >= width - 3) continue;
          cx.fillRect(x - 1, 0, 2, height);
          last = x;
        }
      }
    }} />;
}

export function CompactProgress(props: { position: number; duration: number; buffered?: number; chapters?: Chapter[] }) {
  return <><Canvas testID="player-compact-progress" accessible={false}
    style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 2, pointerEvents: "none" }}
    draw={(cx, { width, height }) => {
      if (props.duration <= 0) return;
      const paint = (ms: number, ink: string) => {
        cx.fillStyle = ink;
        cx.fillRect(0, 0, width * Math.min(1, Math.max(0, ms / props.duration)), height);
      };
      paint(props.duration, "#ffffff40");
      paint(props.buffered ?? 0, "#ffffff55");
      paint(props.position, color.playerAccent);
    }} />
    {!!props.chapters?.length && <ChapterMarks compact chapters={props.chapters!} duration={props.duration} />}
  </>;
}

export function MediaSlider(props: {
  overlay?: boolean;
  label: string; value: number; min?: number; max: number; step?: number; buffered?: number; disabled?: boolean;
  format?: (value: number) => string; commit: (value: number) => void; chapters?: Chapter[];
}) {
  // Preview belongs to this gesture, never to the media clock or persisted volume.
  const preview = signal<number | null>(null);
  const accent = () => props.overlay ? color.playerAccent : color.accent;
  const value = () => preview() ?? props.value;
  const previewText = () => {
    const ms = value();
    const time = (props.format ?? playbackTime)(ms);
    const chapter = props.chapters?.[chapterAt(props.chapters, ms)];
    return chapter ? time + " · " + chapter.title : time;
  };
  return <View style={{ position: "relative", height: 36, justifyContent: "center" }}>
    <Canvas accessible={false} style={{ position: "absolute", left: 7, right: 7, top: 0, bottom: 0,
      pointerEvents: "none" }} draw={(cx, { width, height }) => {
      const min = props.min ?? 0;
      if (width <= 0 || props.max <= min) return;
      const rail = (end: number, ink: string) => {
        if (!(end > min)) return;
        cx.beginPath();
        cx.moveTo(0, height / 2);
        cx.lineTo(Math.min(1, (end - min) / (props.max - min)) * width, height / 2);
        cx.lineCap = "round";
        cx.lineWidth = 3.5;
        cx.strokeStyle = ink;
        cx.stroke();
      };
      rail(props.max, props.overlay ? "#ffffff33" : color.secondaryContainer);
      rail(props.buffered ?? 0, accent() + "66");
      rail(value(), accent());
    }} />
    {!!props.chapters?.length && <ChapterMarks chapters={props.chapters!} duration={props.max} />}
    <Slider accessibilityLabel={props.label} value={value()} min={props.min ?? 0} max={props.max} step={props.step} disabled={props.disabled}
      style={{ width: "100%" }} trackStyle={{ height: 36, paddingHorizontal: 7, justifyContent: "center" }}
      indicatorStyle={{ height: 4 }} thumbStyle={{ width: 28, height: 28, borderRadius: 14 }}
      thumbClass="focus-visible:bg-white/30 hover:bg-white/20 data-dragging:bg-white/20"
      renderThumb={() => <Canvas style={{ width: 28, height: 28 }} draw={(cx) => {
        cx.beginPath();
        cx.arc(14, 14, 7, 0, 2 * Math.PI);
        cx.fillStyle = accent();
        cx.fill();
      }} />}
      onChange={({ value }) => { if (typeof value === "number") preview.set(value); }}
      onChangeEnd={({ value }) => {
        preview.set(null);
        if (typeof value === "number") props.commit(value);
      }} />
    {preview() !== null && <Text style={{ position: "absolute", bottom: 32, alignSelf: "center", maxWidth: "95%", numberOfLines: 1,
      backgroundColor: "#000000cc", color: "#ffffff", fontSize: 14, fontVariant: ["tabular-nums"],
      paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, pointerEvents: "none" }}>
      {previewText()}
    </Text>}
  </View>;
}
