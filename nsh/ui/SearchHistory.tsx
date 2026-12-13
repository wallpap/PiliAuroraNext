import { List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";
import type { SearchAssist } from "./SearchAssist";

type Props = { assist: SearchAssist; submit: (keyword: string) => void };

export function SearchHints(props: Props) {
  const { hints, cancel } = props.assist;
  return (
    <>
      {hints().length > 0 && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <List each={hints()} horizontal keyExtractor={(item) => item.word} estimatedItemSize={140}
            style={{ flex: 1, minWidth: 0, height: 44 }} contentStyle={{ gap: 6 }}>
            {(item) => (
              <Button accessibilityLabel={`${item().source}：${item().word}`} onPress={() => props.submit(item().word)}
                style={{ height: 44, maxWidth: 216, paddingHorizontal: 10, borderRadius: 8,
                  backgroundColor: color.surface, flexDirection: "row", alignItems: "center", gap: 6 }}
                hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
                <Text style={{ fontSize: 12, color: item().source === "历史" ? color.secondary : color.accent }}>
                  {item().source}
                </Text>
                <Text style={{ flexShrink: 1, numberOfLines: 1, color: color.text }}>{item().word}</Text>
              </Button>
            )}
          </List>
          <Action label="收起" accessibilityLabel="收起搜索提示" run={cancel} />
        </View>
      )}
    </>
  );
}

export function SearchHistory(props: Props) {
  const { history, busy, error, recording, clear, remove, load } = props.assist;
  const confirming = signal(false);
  load();
  return (
    <View style={{ flex: 1, padding: 16, gap: 10 }}>
      <Text style={{ color: color.secondary }}>
        {recording() ? "本机保留最近 50 条搜索，所有账号共用。可在设置中关闭记录。"
          : "已关闭搜索记录。此前保存的搜索仍可查看或删除。"}
      </Text>
      {!!error() && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重新读取" disabled={busy()} run={load} />
        </View>
      )}
      {confirming() ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: color.text }}>清空本机所有搜索历史？此操作无法撤销。</Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Action label="确认清空" disabled={busy()} run={() => { confirming.set(false); clear(); }} />
            <Action label="取消" run={() => confirming.set(false)} />
          </View>
        </View>
      ) : (!!history()?.length || !!error()) && (
        <View style={{ alignItems: "flex-start" }}>
          <Action label="清空搜索历史" disabled={busy()} run={() => confirming.set(true)} />
        </View>
      )}
      {busy() && <Text style={{ color: color.secondary }}>正在更新搜索历史…</Text>}
      {!busy() && !error() && history()?.length === 0 && (
        <Text style={{ color: color.secondary }}>暂无搜索历史</Text>
      )}
      <List each={history() ?? []} keyExtractor={(word) => word} estimatedItemSize={60} style={{ flex: 1 }}>
        {(word) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6,
            borderBottomWidth: 1, borderBottomColor: color.divider }}>
            <Button accessibilityLabel={`重新搜索：${word()}`} onPress={() => props.submit(word())}
              disabled={confirming() || busy()}
              style={{ flex: 1, minWidth: 0, minHeight: 48, justifyContent: "center", paddingHorizontal: 6 }}
              hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
              <Text style={{ color: color.text, numberOfLines: 2 }}>{word()}</Text>
            </Button>
            <Action label="删除" accessibilityLabel={`删除搜索：${word()}`} disabled={confirming() || busy()}
              run={() => remove(word())} />
          </View>
        )}
      </List>
    </View>
  );
}
