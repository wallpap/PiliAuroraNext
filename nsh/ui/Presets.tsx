import { computed, Text, View, type JSX } from "nsh";
import { Action, color } from "./Controls";

export function Presets(props: {
  title?: string; values: number[]; value: number; suffix?: string; format?: (value: number) => string; disabled?: boolean;
  shortLabel?: boolean; children?: JSX.Element;
  change: (value: number) => void;
}) {
  // Custom values from a Flutter backup stay visible until another preset is selected.
  const values = computed(() => props.values.includes(props.value) ? props.values :
    [...props.values, props.value].sort((a, b) => a - b));
  return <View style={{ paddingHorizontal: props.title ? 12 : 0, paddingVertical: props.title ? 8 : 0, gap: 4 }}>
    {props.title && <Text style={{ color: color.text, fontSize: 15 }}>{props.title}</Text>}
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
      <Each of={values()}>{(item) => {
        const selected = () => props.value === item();
        const label = () => props.format?.(item()) ?? `${item()}${props.suffix ?? ""}`;
        return <View style={{ width: props.format ? "50%" : "25%" }}>
          <Action compact label={label()} selected={selected()} primary={selected()}
            accessibilityLabel={props.shortLabel || !props.title ? label() : `${props.title} ${label()}`}
            disabled={props.disabled} run={() => props.change(item())} />
        </View>;
      }}</Each>
    </View>
    {props.children}
  </View>;
}
