import { Canvas, Overlay, Path2D, Scroll, Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { color, enterStyle, showScrollbars } from "./Controls";

export function VideoSheet(props: {
  title: string; dismiss: string; close: () => void; locked?: boolean; children: JSX.Element; footer?: JSX.Element;
}) {
  const motion = enterStyle("sheet");
  const close = () => { if (!props.locked) props.close(); };
  return (
    <Overlay onCancel={close} style={{ left: 0, right: 0, top: 0, bottom: 0, alignItems: "center",
      justifyContent: "flex-end", paddingTop: "calc(env(safe-area-inset-top) + 12px)",
      paddingBottom: "env(keyboard-inset-height)", backgroundColor: "#05060a99" }}>
      <Button testID="sheet-backdrop" accessible={false} focusable={false} onPress={close}
        style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />
      <View testID="video-sheet" style={{ ...motion, width: "100%", maxWidth: 480, maxHeight: "100%", minHeight: 0,
        paddingHorizontal: 16, paddingBottom: "calc(env(safe-area-inset-bottom) + 14px)",
        borderTopLeftRadius: 22, borderTopRightRadius: 22, backgroundColor: color.sheet,
        borderWidth: 1, borderColor: color.divider, gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", paddingTop: 5 }}>
          <Text style={{ flex: 1, minWidth: 0, fontSize: 17, fontWeight: "600", color: color.text }}>{props.title}</Text>
          <Button accessibilityLabel={props.dismiss} disabled={props.locked} onPress={close}
            style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}
            hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
            <Canvas accessible={false} style={{ width: 24, height: 24, pointerEvents: "none" }} draw={(cx) => {
              cx.strokeStyle = color.secondary;
              cx.lineWidth = 2;
              cx.lineCap = "round";
              cx.stroke(new Path2D("M6 6 L18 18 M6 18 L18 6"));
            }} />
          </Button>
        </View>
        <Scroll scrollbar={showScrollbars} testID="sheet-content" style={{ flexShrink: 1, minHeight: 0 }}>{props.children}</Scroll>
        {props.footer}
      </View>
    </Overlay>
  );
}

export function SheetChoice(props: {
  label: string; title: string; hint?: string; selected: boolean; disabled?: boolean; folder?: boolean; run: () => void;
}) {
  const ink = () => props.selected ? color.onPrimaryContainer : color.secondary;
  return (
    <Button accessibilityLabel={props.label} selected={props.selected} disabled={props.disabled} onPress={props.run}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, paddingHorizontal: 10,
        paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: "transparent",
        backgroundColor: props.selected ? color.primaryContainer : color.background }}
      hoverStyle={{ borderColor: color.secondary }} focusVisibleStyle={{ borderColor: color.accent }}>
      {props.folder && <Canvas accessible={false} style={{ width: 24, height: 24, pointerEvents: "none" }} draw={(cx) => {
        cx.strokeStyle = ink();
        cx.lineWidth = 1.7;
        cx.lineJoin = "round";
        cx.stroke(new Path2D("M2 6 Q2 4 4 4 H10 L13 7 H20 Q22 7 22 9 V18 Q22 20 20 20 H4 Q2 20 2 18 Z M2 10 H22"));
      }} />}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ numberOfLines: 1, fontSize: 14, color: props.selected ? color.onPrimaryContainer : color.text }}>{props.title}</Text>
        {!!props.hint && <Text style={{ numberOfLines: 1, fontSize: 12, color: ink() }}>{props.hint}</Text>}
      </View>
      <Canvas accessible={false} style={{ width: 24, height: 24, pointerEvents: "none" }} draw={(cx) => {
        cx.strokeStyle = ink();
        cx.lineWidth = 1.7;
        cx.beginPath();
        cx.roundRect(3, 3, 18, 18, props.folder ? 5 : 9);
        cx.stroke();
        if (props.selected) cx.stroke(new Path2D("M7 12 L11 16 L17 9"));
      }} />
    </Button>
  );
}
