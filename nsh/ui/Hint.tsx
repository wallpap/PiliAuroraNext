import { Text } from "nsh";
import { Tooltip } from "nsh/base";
import { color } from "./Paint";

export function Hint(props: { label: string }) {
  return <Tooltip offset={6} style={{ maxWidth: 280, paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: 8, backgroundColor: color.text }}>
    <Text style={{ fontSize: 13, lineHeight: 18, color: color.background }}>{props.label}</Text>
  </Tooltip>;
}
