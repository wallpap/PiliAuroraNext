import { type JSX, Overlay, Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, enterStyle, showScrollbars } from "./Controls";

export function ConfirmDialog(props: {
  title: string; message?: string; children?: JSX.Element; confirmLabel: string; cancelLabel?: string | null;
  confirm: () => void; cancel: () => void; disabled?: boolean;
}) {
  const motion = enterStyle("fade");
  return (
    <Overlay onCancel={props.cancel} style={{ left: 0, right: 0, top: 0, bottom: 0, alignItems: "center",
      justifyContent: "center", paddingHorizontal: 20, paddingTop: "calc(env(safe-area-inset-top) + 12px)",
      paddingBottom: "calc(env(keyboard-inset-height) + 12px)",
      backgroundColor: "#05060aaa" }}>
      <Button testID="dialog-backdrop" accessible={false} focusable={false} onPress={props.cancel}
        style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />
      <View testID="confirm-dialog" style={{ ...motion, width: "100%", maxWidth: 420, maxHeight: "100%", minHeight: 0,
        flexDirection: "column", backgroundColor: color.surface, borderWidth: 1, borderColor: color.divider,
        borderRadius: 24, padding: 18, gap: 14 }}>
        <Scroll scrollbar={showScrollbars} style={{ flexShrink: 1, minHeight: 0 }} contentStyle={{ gap: 10 }}>
          <Text style={{ color: color.text, fontSize: 19, fontWeight: "600" }}>{props.title}</Text>
          {props.message && <Text style={{ color: color.secondary, fontSize: 15, lineHeight: 22 }}>{props.message}</Text>}
          {props.children}
        </Scroll>
        <View style={{ flexDirection: "row", flexWrap: "wrap", flexShrink: 0, justifyContent: "flex-end", gap: 8 }}>
          {props.cancelLabel !== null && <Action quiet label={props.cancelLabel ?? "取消"} run={props.cancel} />}
          <Action quiet="accent" label={props.confirmLabel} disabled={props.disabled} run={props.confirm} />
        </View>
      </View>
    </Overlay>
  );
}
