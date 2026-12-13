import { Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color } from "./Controls";

export function LibrarySearch(props: {
  label: string; input: { (): string; set: (value: string) => void };
  submit: (value: string) => void; loading: boolean; reload: () => void;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Input accessibilityLabel={props.label} placeholder={props.label} returnKeyType="search"
        value={props.input()} onChange={({ value }) => props.input.set(value)} onSubmit={({ text }) => props.submit(text)}
        style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 10, borderRadius: 8,
          color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary }} />
      <Action label="搜索" primary run={() => props.submit(props.input())} />
      <Action label="刷新" disabled={props.loading} run={props.reload} />
    </View>
  );
}

export function LibraryFooter(props: {
  list: { error: () => string; loading: () => boolean; more: () => boolean; items: () => readonly unknown[]; load: () => Promise<void> };
  empty: string; loading?: string;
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
        : !props.list.items().length && <Text style={{ color: color.secondary }}>{props.empty}</Text>}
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
