import { Text } from "nsh";
import { Button } from "nsh/base";

export const color = {
  background: "#121b25",
  surface: "#202f3e",
  divider: "#344658",
  text: "#eef3f8",
  secondary: "#abbfd1",
  accent: "#a5ddf1",
};

export function playbackTime(value: number) {
  const seconds = Math.max(0, Math.floor(value / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const tail = String(seconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${tail}` : `${minutes}:${tail}`;
}

export function Action(props: {
  label: string; run: () => void; testID?: string; primary?: boolean; quiet?: boolean; disabled?: boolean; accessibilityLabel?: string;
}) {
  return (
    <Button
      testID={props.testID} accessibilityLabel={props.accessibilityLabel ?? props.label} onPress={props.run}
      disabled={props.disabled}
      hoverStyle={{ borderColor: props.primary ? color.text : color.secondary }}
      activeStyle={{ borderColor: color.accent }}
      focusVisibleStyle={{ borderColor: props.primary ? color.background : color.accent }}
      disabledStyle={{ backgroundColor: color.background, borderColor: color.divider }}
      style={{
        minHeight: 44, justifyContent: "center", alignItems: "center",
        minWidth: props.quiet ? 44 : undefined, paddingHorizontal: props.quiet ? 8 : 12, borderRadius: 8, borderWidth: 2, borderColor: "transparent",
        backgroundColor: props.primary ? color.accent : props.quiet ? "transparent" : color.surface,
      }}
    >
      <Text style={{ color: props.disabled ? color.secondary : props.primary ? color.background : props.quiet ? color.secondary : color.text, fontSize: 14 }}>
        {props.label}
      </Text>
    </Button>
  );
}
