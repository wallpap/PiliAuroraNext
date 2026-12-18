import { Canvas, Text, View } from "nsh";
import { LibraryTool } from "./LibraryRow";
import { Input } from "nsh/base";
import { Action, color } from "./Controls";

export function LibraryEmpty(props: { message: string }) {
  return (
    <View style={{ flex: 1, minHeight: 0, alignItems: "center", justifyContent: "center", gap: 10 }}>
      <Canvas accessible={false} style={{ width: 108, height: 78, flexShrink: 1 }} draw={(cx, { width, height }) => {
        if (height < 78) return;
        cx.fillStyle = "#ff99b812";
        cx.beginPath();
        cx.arc(width / 2, 39, 38, 0, Math.PI * 2);
        cx.fill();
        cx.fillStyle = color.divider;
        cx.beginPath();
        cx.roundRect(16, 22, 76, 48, 9);
        cx.fill();
        cx.fillStyle = "#543249";
        cx.beginPath();
        cx.roundRect(23, 16, 62, 46, 7);
        cx.fill();
        cx.fillStyle = color.accent;
        cx.beginPath();
        cx.moveTo(49, 30);
        cx.lineTo(63, 39);
        cx.lineTo(49, 48);
        cx.closePath();
        cx.fill();
        cx.fillRect(91, 9, 12, 2);
        cx.fillRect(96, 4, 2, 12);
        cx.fillRect(6, 48, 5, 5);
      }} />
      <Text style={{ color: color.secondary, fontSize: 14, textAlign: "center" }}>{props.message}</Text>
    </View>
  );
}

export function LibrarySearch(props: {
  label: string; input: { (): string; set: (value: string) => void };
  submit: (value: string) => void; loading: boolean; reload: () => void;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Input accessibilityLabel={props.label} placeholder={props.label} returnKeyType="search"
        value={props.input()} onChange={({ value }) => props.input.set(value)} onSubmit={({ text }) => props.submit(text)}
        style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 16, borderRadius: 22,
          color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary }} />
      <LibraryTool name="search" label="搜索" run={() => props.submit(props.input())} />
      <LibraryTool name="refresh" label="刷新" disabled={props.loading} run={props.reload} />
    </View>
  );
}

export function LibraryFooter(props: {
  list: { error: () => string; loading: () => boolean; more: () => boolean; items: () => readonly unknown[]; load: () => Promise<void> };
  empty: string; loading?: string; centerEmpty?: boolean;
}) {
  const load = () => void props.list.load();
  return (
    <>
      {props.list.error() ? (
        <>
          <Text style={{ color: color.text }}>{props.list.error()}</Text>
          <Action label="重试" run={load} />
        </>
      ) : props.list.loading() ? <Text style={{ color: color.secondary }}>{props.loading ?? "正在加载…"}</Text>
        : props.list.more() ? <Action label="加载更多" run={load} />
        : !props.list.items().length && (props.centerEmpty ? <LibraryEmpty message={props.empty} />
          : <Text style={{ color: color.secondary }}>{props.empty}</Text>)}
    </>
  );
}

export function WriteActions(props: {
  saving: boolean; review: boolean; failure: string; label: string;
  cancel: () => void; confirm: () => void; refresh: () => void; disabled?: boolean;
}) {
  return (
    <>
      {!!props.failure && <Text style={{ color: color.text }}>{props.failure}</Text>}
      {props.review ? (
        <>
          <Text style={{ color: color.text }}>操作结果待确认，请刷新核对。</Text>
          <Action label="刷新核对" run={props.refresh} />
        </>
      ) : (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Action label="取消" disabled={props.saving} run={props.cancel} />
          <Action label={props.saving ? "提交中…" : props.label} primary disabled={props.saving || props.disabled}
            run={props.confirm} />
        </View>
      )}
    </>
  );
}
