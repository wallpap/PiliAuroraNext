import { cleanup, List, Text, View } from "nsh";
import { Action, color, playbackTime } from "./Controls";
import { listViewport } from "./FilteredList";
import type { HistorySession } from "./HistorySession";
import { LibraryFooter, LibrarySearch, WriteActions } from "./LibraryControls";
import { VideoRow } from "./VideoRow";

type Props = {
  session: HistorySession;
  open: (address: string, cid?: string, positionMs?: number) => void;
};

function ConfirmHistory(props: { session: HistorySession }) {
  const { confirmation, items, mutation, cancel, refresh } = props.session;
  const change = confirmation()!;
  const selected = new Set(change.kind === "remove" ? change.keys : []);
  const title = change.kind === "remove" ? `删除 ${selected.size} 条观看记录？`
    : change.kind === "clear" ? "清空全部观看历史？" : change.paused ? "暂停记录观看历史？" : "恢复记录观看历史？";
  return (
    <View style={{ flex: 1, gap: 12 }}>
      <Text style={{ color: color.text, fontWeight: "600", fontSize: 17 }}>{title}</Text>
      {change.kind === "remove" ? (
        <List each={items().filter((item) => selected.has(item.key))} keyExtractor={(item) => item.key}
          estimatedItemSize={60} style={{ flex: 1 }}>
          {(item) => <Text style={{ color: color.text, paddingVertical: 8, numberOfLines: 2 }}>{item().video.title}</Text>}
        </List>
      ) : (
        <Text style={{ color: color.secondary }}>{change.kind === "clear"
          ? "将删除该账号所有类别的观看历史，包括列表未显示的记录。" : "此设置对该账号的其他设备也会生效。"}</Text>
      )}
      <WriteActions saving={mutation.saving()} review={mutation.review()} failure={mutation.failure()}
        label={change.kind === "remove" ? "确认删除" : change.kind === "clear" ? "确认清空" : change.paused ? "确认暂停" : "确认恢复"}
        cancel={cancel} confirm={() => void mutation.submit(change)} refresh={() => refresh(change)} />
    </View>
  );
}

function HistoryTools(props: { session: HistorySession }) {
  const { ready, selection, keyword, cancel, prepare, paused, statusError, readStatus } = props.session;
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Action label="取消" run={cancel} />
        <Text style={{ flex: 1, color: color.text }}>{`已选 ${selection().size} 条`}</Text>
        <Action label="删除所选" primary disabled={!selection().size || !ready()}
          run={() => prepare({ kind: "remove", keys: [...selection()] })} />
      </View>
      {!keyword() && !selection().size && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {statusError() ? <Action label="重试读取暂停状态" run={() => void readStatus()} />
            : paused() === null ? <Text style={{ color: color.secondary }}>正在读取记录状态…</Text>
            : <Action label={paused() ? "恢复记录" : "暂停记录"} disabled={!ready()}
                run={() => prepare({ kind: "pause", paused: !paused() })} />}
          <Action label="清空历史" disabled={!ready()} run={() => prepare({ kind: "clear" })} />
          {!!statusError() && <Text style={{ color: color.secondary }}>{statusError()}</Text>}
        </View>
      )}
    </>
  );
}

function HistoryRows(props: Props) {
  const { active, items, editing, selection, toggle } = props.session;
  const viewport = listViewport(active());
  return (
    <List {...viewport} each={items()} estimatedItemSize={101} keyExtractor={(row) => row.key} style={{ flex: 1 }}>
      {(row) => (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <VideoRow video={row().video} testID={`library-${row().key}`}
            note={row().completed ? "已看完" : row().positionMs ? `上次看到 ${playbackTime(row().positionMs!)}` : undefined}
            open={() => {
              if (!editing()) props.open(row().address, row().cid ?? undefined, row().positionMs);
              else if (row().removable) toggle(row().key);
            }} />
          {editing() && (row().removable ? (
            <Action label={selection().has(row().key) ? "已选" : "选择"} primary={selection().has(row().key)}
              accessibilityLabel={`${selection().has(row().key) ? "取消选择" : "选择"} ${row().video.title}`}
              run={() => toggle(row().key)} />
          ) : <Text style={{ color: color.secondary }}>缺少记录编号</Text>)}
        </View>
      )}
    </List>
  );
}

export function History(props: Props) {
  const { session } = props;
  const { active, input, submit, keyword, reload, ready, editing, manage, confirmation, setVisible } = session;
  setVisible(true);
  cleanup(() => setVisible(false));
  return (
    <View style={{ flex: 1, padding: 12, gap: 10, width: "100%", maxWidth: 940, alignSelf: "center" }}>
      {confirmation() ? <ConfirmHistory session={session} /> : (
        <>
          {editing() ? <HistoryTools session={session} /> : (
            <>
              <LibrarySearch label="搜索观看历史" input={input} submit={submit} loading={active().loading()} reload={reload} />
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, color: color.secondary }}>
                  {keyword() ? `搜索结果 · ${keyword()}` : ""}
                </Text>
                {!!keyword() && <Action label="清除搜索" run={() => submit("")} />}
                <Action label="管理" disabled={!ready()} run={manage} />
              </View>
            </>
          )}
          <Each of={[active().position()]}>{() => <HistoryRows session={session} open={props.open} />}</Each>
          <LibraryFooter list={active()} empty={keyword() ? "没有找到可播放的条目" : "暂无条目"} />
        </>
      )}
    </View>
  );
}
