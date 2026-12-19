import { Image, List, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";
import type { SearchAssist } from "./SearchAssist";

import { icon } from "./IconSource";
import { Surface } from "./Paint";

const recent = icon("M3 11a9 9 0 1 1 2 7 M3 5V11H9 M12 7V12L16 14", color.secondary);
const suggest = icon("M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 15L21 21", color.accent);

type Props = { assist: SearchAssist; submit: (keyword: string) => void };

export function SearchHints(props: Props) {
  const { hints, cancel } = props.assist;
  return (
    <>
      {hints().length > 0 && (
        <View style={{ flexDirection: "row", alignItems: "flex-start", borderRadius: 16, backgroundColor: color.surface }}>
          <List each={hints()} keyExtractor={(item) => item.word} estimatedItemSize={44}
            style={{ flex: 1, minWidth: 0, height: Math.min(4, hints().length) * 44 }}>
            {(item) => (
              <Button accessibilityLabel={`${item().source}：${item().word}`} onPress={() => props.submit(item().word)}
                style={{ height: 44, paddingHorizontal: 12, borderRadius: 16,
                  flexDirection: "row", alignItems: "center", gap: 10 }}
                hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
                <Image src={item().source === "历史" ? recent : suggest} style={{ width: 20, height: 20 }} />
                <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, color: color.text }}>{item().word}</Text>
              </Button>
            )}
          </List>
          <Action quiet label="收起" accessibilityLabel="收起搜索提示" run={cancel} />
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
    <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, gap: 10 }}>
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
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Each of={history() ?? []}>
          {(word) => (
            <View style={{ flexDirection: "row", maxWidth: "100%", alignItems: "center" }}>
              <Surface kind="field" />
              <Button accessibilityLabel={`重新搜索：${word()}`} onPress={() => props.submit(word())}
                disabled={confirming() || busy()}
                style={{ flexShrink: 1, minWidth: 44, height: 44, justifyContent: "center",
                  paddingLeft: 14, paddingRight: 4, borderRadius: 22 }}
                hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
                <Text style={{ color: color.text, numberOfLines: 1 }}>{word()}</Text>
              </Button>
              <Action quiet label="×" accessibilityLabel={`删除搜索：${word()}`} disabled={confirming() || busy()}
                run={() => remove(word())} />
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}
