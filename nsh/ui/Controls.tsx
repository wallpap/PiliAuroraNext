import { Hint } from "./Hint";
import { Canvas, createMotion, platform, reduceMotion, Text, View } from "nsh";
import { Button } from "nsh/base";

import { BackArrow, color, Surface, TabMark } from "./Paint";
export { color };

export const showScrollbars = platform.os !== "android";

// NSH applies the system reduce-motion preference to createMotion.
export function enterStyle(kind: "page" | "sheet" | "fade") {
  const shift = kind === "page" ? { translateX: [24, 0] } : kind === "sheet" ? { translateY: [36, 0] } : {};
  return createMotion({ enter: {
    keyframes: { opacity: [0, 1], ...shift }, duration: kind === "fade" ? 140 : 220, easing: "easeOut",
  } }).style;
}

export function Loading(props: { label: string; inset?: number }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center",
      padding: props.inset ?? 4, gap: 9, minHeight: 32 }}>
      <Canvas accessible={false} style={{ width: 18, height: 18, pointerEvents: "none",
        animationName: reduceMotion() ? "none" : "spin", animationDuration: 900,
        animationTimingFunction: "linear", animationIterationCount: "infinite", animationFrameRate: 30 }}
        draw={(cx) => {
          cx.lineWidth = 2.5;
          cx.lineCap = "round";
          cx.beginPath();
          cx.arc(9, 9, 7, 0, Math.PI * 2);
          cx.strokeStyle = color.divider;
          cx.stroke();
          cx.beginPath();
          cx.arc(9, 9, 7, -Math.PI / 2, Math.PI / 2);
          cx.strokeStyle = color.accent;
          cx.stroke();
        }} />
      <Text style={{ flexShrink: 1, fontSize: 14, color: color.secondary }}>{props.label}</Text>
    </View>
  );
}

export function Tab(props: {
  label: string; caption?: string; hint?: string; disabled?: boolean;
  compact?: boolean; width?: number; sharedIndicator?: boolean; selected: boolean; run: () => void;
}) {
  return (
    <Button accessibilityLabel={props.label} accessibilityHint={props.hint} disabled={props.disabled}
      selected={props.selected} onPress={props.run}
      style={{ minHeight: 44, justifyContent: "center", borderRadius: 12,
        ...(props.width === undefined ? { paddingHorizontal: props.compact ? 5 : 8 }
          : { width: props.width, flexShrink: 1, alignItems: "center" as const, paddingHorizontal: 2 }) }}
      hoverStyle={{ backgroundColor: color.onSurface + "14" }} activeStyle={{ backgroundColor: color.onSurface + "1a" }}
      disabledStyle={{ opacity: 0.6 }} focusVisibleStyle={{ backgroundColor: color.onSurface + "1a" }}>
      <Text style={{ color: props.selected ? color.accent : color.secondary, fontSize: props.sharedIndicator ? 13 : 14,
        numberOfLines: props.width === undefined ? undefined : 1, fontWeight: props.selected ? "600" : "400" }}>
        {props.caption ?? props.label}
      </Text>
      {props.selected && !props.sharedIndicator && <TabMark />}
    </Button>
  );
}

export function BackButton(props: { run: () => void; overlay?: boolean }) {
  const foreground = () => props.overlay ? "#ffffff" : color.onSurface;
  return (
    <Button testID="vod-back" accessibilityLabel="返回" tooltip={<Hint label="返回" />} onPress={props.run}
      style={{ width: 44, height: 44, borderRadius: 22, justifyContent: "center", alignItems: "center" }}
      hoverStyle={{ backgroundColor: foreground() + "14" }} activeStyle={{ backgroundColor: foreground() + "1a" }}
      focusVisibleStyle={{ backgroundColor: foreground() + "1a" }}>
      <BackArrow stroke={foreground()} />
    </Button>
  );
}

export function dateLabel(seconds: number) {
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function playbackTime(value: number) {
  const seconds = Math.max(0, Math.floor(value / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const tail = String(seconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${tail}` : `${minutes}:${tail}`;
}

export function Action(props: {
  label: string; run: () => void; testID?: string; primary?: boolean; selected?: boolean;
  compact?: boolean; quiet?: boolean | "accent"; disabled?: boolean; accessibilityLabel?: string;
}) {
  function labelColor() {
    if (props.disabled) return color.onSurface + "61";
    if (props.primary || (props.selected && !props.quiet)) return color.onPrimary;
    if (!props.quiet) return color.onSecondaryContainer;
    return props.selected || props.quiet === "accent" ? color.primary : color.onSurfaceVariant;
  }

  return (
    <Button
      testID={props.testID} accessibilityLabel={props.accessibilityLabel ?? props.label} onPress={props.run}
      disabled={props.disabled} selected={props.selected}
      hoverStyle={{ backgroundColor: color.onSurface + "14" }}
      activeStyle={{ opacity: 0.76, scale: reduceMotion() ? 1 : 0.97 }}
      focusVisibleStyle={{ borderColor: color.accent }}
      style={{
        minHeight: 44, justifyContent: "center", alignItems: "center",
        transitionProperty: "opacity, scale", transitionTimingFunction: "ease-out", transitionDuration: reduceMotion() ? 0 : 110,
        minWidth: props.quiet ? 44 : undefined, paddingHorizontal: props.compact ? 4 : props.quiet ? 8 : 12,
        borderRadius: 22, borderWidth: 2, borderColor: "transparent",
      }}
    >
      {(!props.quiet || props.primary) && <Surface kind={props.primary || props.selected ? "primary" : "tonal"}
        disabled={props.disabled} />}
      <Text style={{ fontWeight: "500", color: labelColor(), fontSize: 14 }}>
        {props.label}
      </Text>
    </Button>
  );
}
