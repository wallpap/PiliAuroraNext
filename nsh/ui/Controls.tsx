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

export function Action(props: {
  label: string; run: () => void; testID?: string; primary?: boolean; disabled?: boolean; accessibilityLabel?: string;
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
        paddingHorizontal: 12, borderRadius: 8, borderWidth: 2, borderColor: "transparent",
        backgroundColor: props.primary ? color.accent : color.surface,
      }}
    >
      <Text style={{ color: props.disabled ? color.secondary : props.primary ? color.background : color.text, fontSize: 14 }}>
        {props.label}
      </Text>
    </Button>
  );
}
