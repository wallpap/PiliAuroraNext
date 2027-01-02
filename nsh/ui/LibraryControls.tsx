import { Scroll, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color, Loading, showScrollbars } from "./Controls";
import { EmptyState } from "./EmptyState";
import { LibraryTool } from "./LibraryRow";

export function LibraryEmpty(props: { message: string; refresh?: () => void }) {
  if (!props.refresh) return <EmptyState message={props.message} />;
  return <Scroll scrollbar={showScrollbars} style={{ flex: 1 }} contentStyle={{ height: "100%" }} onRefresh={props.refresh}>
    <EmptyState message={props.message} />
  </Scroll>;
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
  empty: string; loading?: string; centerEmpty?: boolean; refreshEmpty?: () => void;
}) {
  const load = () => void props.list.load();
  return (
    <>
      {props.list.error() ? (
        <>
          <Text style={{ color: color.text }}>{props.list.error()}</Text>
          <Action label="重试" run={load} />
        </>
      ) : props.list.loading() ? <Loading label={props.loading ?? "正在加载…"} />
        : !props.list.items().length && (props.centerEmpty ? <LibraryEmpty message={props.empty} refresh={props.refreshEmpty} />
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
