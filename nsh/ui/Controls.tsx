import { Text } from "nsh";
import { Button } from "nsh/base";

import { BackArrow, color, Surface } from "./Paint";
export { color };

export function BackButton(props: { run: () => void }) {
  return (
    <Button testID="vod-back" accessibilityLabel="返回" tooltip="返回" onPress={props.run}
      style={{ width: 44, height: 44, borderRadius: 22, justifyContent: "center", alignItems: "center" }}
      hoverStyle={{ backgroundColor: color.surface }} activeStyle={{ backgroundColor: color.divider }}
      focusVisibleStyle={{ backgroundColor: color.divider }}>
      <BackArrow />
    </Button>
  );
}

export function playbackTime(value: number) {
  const seconds = Math.max(0, Math.floor(value / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const tail = String(seconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${tail}` : `${minutes}:${tail}`;
}

export function Action(props: {
  label: string; run: () => void; testID?: string; primary?: boolean; selected?: boolean; compact?: boolean; quiet?: boolean; disabled?: boolean; accessibilityLabel?: string;
}) {
  return (
    <Button
      testID={props.testID} accessibilityLabel={props.accessibilityLabel ?? props.label} onPress={props.run}
      disabled={props.disabled} selected={props.selected}
      hoverStyle={{ backgroundColor: color.divider }}
      activeStyle={{ opacity: 0.72 }}
      focusVisibleStyle={{ borderColor: color.accent }}
      disabledStyle={{ opacity: 0.6 }}
      style={{
        minHeight: 44, justifyContent: "center", alignItems: "center",
        minWidth: props.quiet ? 44 : undefined, paddingHorizontal: props.compact ? 4 : props.quiet ? 8 : 12, borderRadius: 18, borderWidth: 2, borderColor: "transparent",
      }}
    >
      {(!props.quiet || props.primary) && <Surface kind={props.primary ? "primary" : "tonal"} disabled={props.disabled} />}
      <Text style={{ fontWeight: props.primary ? "600" : "500", color: props.disabled ? color.secondary : props.primary ? color.background : props.quiet ? color.secondary : color.text, fontSize: 14 }}>
        {props.label}
      </Text>
    </Button>
  );
}
