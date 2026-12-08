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
      style={{
        minHeight: 42, justifyContent: "center", alignItems: "center",
        paddingHorizontal: 12, borderRadius: 6,
        backgroundColor: props.primary ? color.accent : color.surface,
      }}
    >
      <Text style={{ color: props.primary ? color.background : color.text, fontSize: 14 }}>
        {props.label}
      </Text>
    </Button>
  );
}
