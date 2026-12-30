import { type JSX, keyboardFrame, Overlay, safeArea, signal, View, windowSize } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color } from "./Controls";
import { LineIcon } from "./HomeIcon";
import { LibraryTool } from "./LibraryRow";

const available = () => Math.max(0, windowSize().height - safeArea().top - Math.max(safeArea().bottom, keyboardFrame().height));
export const compactPicker = () => available() < 340;

export function DynamicPicker(props: {
  kind: "mention" | "topic"; expanded: boolean; input: () => string;
  search: (value: string, debounce?: boolean) => void; cancel: () => void;
  action?: JSX.Element; children: JSX.Element;
}) {
  const { input, search } = props;
  const compact = compactPicker;
  const expanded = signal(props.expanded);
  const full = () => expanded() || available() < 480 || keyboardFrame().height > 0;
  const height = () => full() ? available() : Math.round(available() * 0.65);
  const drag = signal(0);
  let start = 0;
  const release = () => {
    if (drag() > 64 && !expanded()) props.cancel();
    else if (Math.abs(drag()) > 32) expanded.set(drag() < 0);
    drag.set(0);
  };
  return (
    <Overlay onCancel={props.cancel} style={{ left: 0, right: 0, top: 0, bottom: 0, alignItems: "center",
      justifyContent: "flex-end", paddingBottom: Math.max(safeArea().bottom, keyboardFrame().height), backgroundColor: "#05060a99" }}>
      <Button accessible={false} focusable={false} onPress={props.cancel}
        style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />
      <View testID={props.kind + "-sheet"} style={{ width: "100%", maxWidth: 600,
        height: Math.min(available(), Math.max(120, height() - drag())), backgroundColor: color.background,
        borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 12, paddingBottom: compact() ? 0 : 12 }}>
        {!compact() && <View testID={props.kind + "-handle"} style={{ height: 35, alignItems: "center", justifyContent: "center" }}
          onTouchStartCapture={event => { start = event.pageY; }}
          onTouchMoveCapture={event => drag.set(event.pageY - start)} onTouchEndCapture={release}
          onTouchCancelCapture={() => drag.set(0)}>
          <View style={{ height: 3, width: 32, borderRadius: 2, backgroundColor: color.secondary }} />
        </View>}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 }}>
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", backgroundColor: color.surface, borderRadius: 24 }}>
            <LibraryTool name="search" label="搜索" run={() => search(input())} />
            <Input accessibilityLabel={props.kind === "topic" ? "搜索话题" : "搜索提及用户"}
              placeholder={props.kind === "topic" ? "搜索话题" : "输入你想@的人"} returnKeyType="search"
              value={input()} onChange={({ value }) => search(value, true)} onSubmit={({ text }) => search(text)}
              style={{ flex: 1, minWidth: 0, minHeight: 44, fontSize: 14,
                color: color.text, backgroundColor: "transparent", placeholderColor: color.secondary }} />
            {!!input() && <Button accessibilityLabel="清空搜索" onPress={() => search("")}
              style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <LineIcon path="M6 6L18 18 M6 18L18 6" stroke={color.secondary} size={18} />
            </Button>}
          </View>
          <Action quiet label="取消" run={props.cancel} />
          {props.action}
        </View>
        {props.children}
      </View>
    </Overlay>
  );
}
