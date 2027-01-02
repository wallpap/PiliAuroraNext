import { List, Scroll, signal, Text, View } from "nsh";
import { Button, Switch } from "nsh/base";
import { Action, color, showScrollbars } from "./Controls";
import { ConfirmDialog } from "./ConfirmDialog";
import type { SearchAssist } from "./SearchAssist";
import { SymbolIcon } from "./HomeIcon";
import { icon } from "./IconSource";
import { Surface, SwitchArt } from "./Paint";

const recent = icon("M3 11a9 9 0 1 1 2 7 M3 5V11H9 M12 7V12L16 14", "secondary");
const suggest = icon("M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 15L21 21", "secondary");

type Props = { assist: SearchAssist; submit: (keyword: string) => void };

export function SearchHints(props: Props & { landing?: boolean }) {
  const { hints, cancel } = props.assist;
  return (
    <>
      {hints().length > 0 && (
        <View style={{ flexDirection: "row", flex: props.landing ? 1 : undefined, minHeight: 0,
          marginHorizontal: props.landing ? 4 : 0, borderRadius: 16,
          backgroundColor: props.landing ? "transparent" : color.surface }}>
          <List scrollbar={showScrollbars} testID="search-hints" each={hints()} keyExtractor={(item) => item.word} estimatedItemSize={48}
            style={{ flex: 1, minWidth: 0, height: props.landing ? undefined : Math.min(4, hints().length) * 48 }}>
            {(item) => (
              <Button accessibilityLabel={`${item().source}：${item().word}`} onPress={() => props.submit(item().word)}
                style={{ height: 48, paddingHorizontal: 12, borderRadius: 12,
                  flexDirection: "row", alignItems: "center", gap: 12 }}
                hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
                <SymbolIcon source={item().source === "历史" ? recent : suggest} size={20} />
                <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 16, color: color.text }}>{item().word}</Text>
              </Button>
            )}
          </List>
          {!props.landing && <View><Action quiet label="收起" accessibilityLabel="收起搜索提示" run={cancel} /></View>}
        </View>
      )}
    </>
  );
}

export function HistoryChips(props: Props & { preview?: boolean; disabled?: boolean }) {
  const { history, busy, remove } = props.assist;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <Each of={history() ?? []}>
        {(word) => (
          <View style={{ flexDirection: "row", maxWidth: "100%", alignItems: "center" }}>
            <Surface kind="field" />
            <View role="button" accessibilityLabel={`重新搜索：${word()}`} accessibilityHint="长按删除"
              onPress={() => props.submit(word())}
              onLongPress={() => remove(word())}
              disabled={props.disabled || busy()}
              style={{ flexShrink: 1, minWidth: 0, height: props.preview ? 30 : 44, justifyContent: "center",
                paddingLeft: props.preview ? 11 : 14, paddingRight: props.preview ? 11 : 4, borderRadius: 22 }}
              hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
              <Text style={{ color: color.text, fontSize: 14, numberOfLines: 1 }}>{word()}</Text>
            </View>
            {!props.preview && <Action quiet label="×" accessibilityLabel={`删除搜索：${word()}`} disabled={props.disabled || busy()}
              run={() => remove(word())} />}
          </View>
        )}
      </Each>
    </View>
  );
}

export type RecordingProps = {
  setRecording: (value: boolean) => void; recordingDisabled: boolean; recordingError: string;
};

export function SearchHistory(props: Props & RecordingProps) {
  const { history, busy, error, recording, clear, load } = props.assist;
  const confirming = signal(false);
  const disabled = () => props.recordingDisabled || confirming() || props.assist.incognito();
  load();
  return (
    <Scroll scrollbar={showScrollbars} style={{ flex: 1 }} contentStyle={{ padding: 16, gap: 10 }}>
      <Switch accessibilityLabel="记录本机搜索历史" checked={recording()} disabled={disabled()}
        onChange={({ checked }) => props.setRecording(checked)} trackStyle={{ display: "none" }}
        style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 16 }}
        hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
        <Text style={{ flex: 1, minWidth: 0, color: color.text }}>记录本机搜索历史</Text>
        <SwitchArt checked={recording()} disabled={disabled()} />
      </Switch>
      {!!props.recordingError && <Text style={{ color: color.text }}>{props.recordingError}</Text>}
      <Text style={{ color: color.secondary }}>
        {props.assist.incognito() ? "无痕模式下暂停记录。此前保存的搜索仍可查看或删除。"
          : recording() ? "本机保留最近 50 条搜索，所有账号共用。"
          : "已关闭搜索记录。此前保存的搜索仍可查看或删除。"}
      </Text>
      {!!error() && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重新读取" disabled={busy()} run={load} />
        </View>
      )}
      {(!!history()?.length || !!error()) && (
        <View style={{ alignItems: "flex-start" }}>
          <Action label="清空搜索历史" disabled={busy() || confirming()} run={() => confirming.set(true)} />
        </View>
      )}
      {confirming() && (
        <ConfirmDialog title="清空搜索历史" message="清空本机所有搜索历史？此操作无法撤销。"
          confirmLabel="确认清空" disabled={busy()} cancel={() => confirming.set(false)}
          confirm={() => { confirming.set(false); clear(); }} />
      )}
      {busy() && <Text style={{ color: color.secondary }}>正在更新搜索历史…</Text>}
      {!busy() && !error() && history()?.length === 0 && (
        <Text style={{ color: color.secondary }}>暂无搜索历史</Text>
      )}
      <HistoryChips assist={props.assist} submit={props.submit} disabled={confirming()} />
    </Scroll>
  );
}
