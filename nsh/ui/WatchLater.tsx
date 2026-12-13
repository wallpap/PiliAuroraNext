import { cleanup, List, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color, playbackTime } from "./Controls";
import { listViewport } from "./FilteredList";
import { VideoRow } from "./VideoRow";
import { clearLabels, saveLater, type LaterEntry, type WatchLaterSession } from "./WatchLaterSession";

type Props = { session: WatchLaterSession; open: (bvid: string) => void };

function ConfirmRemoval(props: { session: WatchLaterSession }) {
  const { confirmation, list, saving, review, failure, cancel, confirm, reload } = props.session;
  const change = confirmation()!;
  const clear = change.kind === "clear";
  const selected = new Set(clear ? [] : change.aids);
  const entries = clear ? [] : list.items().filter((entry) => selected.has(entry.aid));
  return (
    <View style={{ flex: 1, gap: 12 }}>
      <Text style={{ color: color.text, fontWeight: "600", fontSize: 17 }}>
        {clear ? `${clearLabels[change.scope]}？` : `从稍后再看移除 ${entries.length} 个视频？`}
      </Text>
      {clear ? (
        <Text style={{ color: color.secondary }}>此操作对主账号的整个稍后再看列表生效，包含尚未加载的视频。</Text>
      ) : (
        <List each={entries} keyExtractor={(item) => item.aid} estimatedItemSize={60} style={{ flex: 1 }}>
          {(entry) => <Text style={{ color: color.text, paddingVertical: 8, numberOfLines: 2 }}>{entry().video.title}</Text>}
        </List>
      )}
      {!!failure() && <Text style={{ color: color.text }}>{failure()}</Text>}
      {review() ? (
        <>
          <Text style={{ color: color.text }}>操作结果待确认，请刷新列表核对。</Text>
          <Action label="刷新核对" run={() => reload()} />
        </>
      ) : (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Action label="取消" disabled={saving()} run={cancel} />
          <Action label={saving() ? "提交中…" : clear ? "确认清空" : "确认移除"} primary disabled={saving()}
            run={() => void confirm()} />
        </View>
      )}
    </View>
  );
}

function LaterRows(props: Props) {
  const { list, canManage, editing, selection, toggle, prepare } = props.session;
  const viewport = listViewport(list);
  const selected = (entry: LaterEntry) => selection().has(entry.aid);
  return (
    <List {...viewport} each={list.items()} keyExtractor={(entry) => entry.aid} estimatedItemSize={101} style={{ flex: 1 }}>
      {(entry) => (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <VideoRow video={entry().video} testID={`later-${entry().aid}`}
            note={entry().completed ? "已看完" : entry().positionMs ? `上次看到 ${playbackTime(entry().positionMs!)}` : undefined}
            open={() => editing() === "select" ? toggle(entry()) : props.open(entry().video.bvid)} />
          {editing() === "select" ? (
            <Action label={selected(entry()) ? "已选" : "选择"} primary={selected(entry())}
              accessibilityLabel={`${selected(entry()) ? "取消选择" : "选择"} ${entry().video.title}`}
              run={() => toggle(entry())} />
          ) : (
            <Action label="移除" accessibilityLabel={`移除 ${entry().video.title}`} disabled={!canManage()}
              run={() => prepare({ kind: "remove", aids: [entry().aid] })} />
          )}
        </View>
      )}
    </List>
  );
}

export function WatchLater(props: Props) {
  const { session } = props;
  const { input, filters, list, count, editing, selection, confirmation, setVisible,
    submit, reload, canManage, canClear, prepare, cancel } = session;
  setVisible(true);
  cleanup(() => setVisible(false));
  return (
    <View style={{ flex: 1, width: "100%", maxWidth: 940, alignSelf: "center", padding: 12, gap: 10 }}>
      {confirmation() ? <ConfirmRemoval session={session} /> : editing() === "clear" ? (
        <Scroll style={{ flex: 1 }} contentStyle={{ gap: 10 }}>
          <Text style={{ color: color.text }}>选择清空范围</Text>
          {(["invalid", "completed", "all"] as const).map((scope) => (
            <Action label={clearLabels[scope]} run={() => prepare({ kind: "clear", scope })} />
          ))}
          <Action label="取消" run={cancel} />
        </Scroll>
      ) : (
        <>
          {editing() === "select" ? (
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              <Action label="取消" run={cancel} />
              <Text style={{ flex: 1, color: color.text }}>{`已选 ${selection().size} 项`}</Text>
              <Action label="移除所选" primary disabled={!selection().size || !canManage()}
                run={() => prepare({ kind: "remove", aids: [...selection()] })} />
            </View>
          ) : (
            <>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Input accessibilityLabel="搜索稍后再看" placeholder="搜索稍后再看" returnKeyType="search"
                  value={input()} onChange={({ value }) => input.set(value)} onSubmit={({ text }) => submit(text)}
                  style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 10, borderRadius: 8,
                    color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary }} />
                <Action label="搜索" primary run={() => submit(input())} />
                <Action label="刷新" disabled={list.loading()} run={() => reload()} />
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <Action label="全部" primary={!filters().viewed} run={() => reload({ viewed: 0 })} />
                <Action label="未看完" primary={!!filters().viewed} run={() => reload({ viewed: 2 })} />
                <Action label={filters().ascending ? "添加时间升序" : "添加时间降序"}
                  run={() => reload({ ascending: !filters().ascending })} />
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, color: color.secondary }}>
                  {[filters().keyword && `搜索结果 · ${filters().keyword}`, count() !== null && `${count()} 项`].filter(Boolean).join(" · ")}
                </Text>
                {!!filters().keyword && <Action label="清除搜索" run={() => submit("")} />}
                <Action label="多选" disabled={!canManage() || !list.items().length} run={() => editing.set("select")} />
                {canClear() && <Action label="清空" disabled={!canManage()} run={() => editing.set("clear")} />}
              </View>
            </>
          )}
          <Each of={[list.position()]}>{() => <LaterRows session={session} open={props.open} />}</Each>
          {list.error() ? (
            <>
              <Text style={{ color: color.text }}>{list.error()}</Text>
              <Action label="重试" run={() => void list.load()} />
            </>
          ) : list.loading() ? <Text style={{ color: color.secondary }}>正在加载…</Text>
            : list.more() ? <Action label="加载更多" run={() => void list.load()} />
            : !list.items().length && <Text style={{ color: color.secondary }}>暂无可播放的视频</Text>}
        </>
      )}
    </View>
  );
}

export function AddWatchLater(props: { aid: string; revision: number; onAdded?: () => void }) {
  const { aid, revision, onAdded } = props;
  const busy = signal(false);
  const added = signal(false);
  const review = signal(false);
  const message = signal("");
  let alive = true;
  cleanup(() => { alive = false; });
  const add = async () => {
    if (!alive || busy() || added() || review()) return;
    busy.set(true);
    message.set("");
    try {
      const receipt = await saveLater(revision, { kind: "add", aid });
      if (receipt?.state === "saved") {
        onAdded?.();
        if (alive) added.set(true);
      } else if (alive) {
        review.set(true);
        message.set("操作结果待确认，请到稍后再看刷新核对。");
      }
    } catch (failure) {
      if (alive) message.set(failure instanceof Error ? failure.message : "操作失败，请重试");
    } finally {
      if (alive) busy.set(false);
    }
  };
  return (
    <View style={{ alignItems: "flex-start", gap: 6 }}>
      <Action label={added() ? "已加入稍后再看" : "加入稍后再看"} disabled={busy() || added() || review()} run={() => void add()} />
      {!!message() && <Text style={{ color: color.text }}>{message()}</Text>}
    </View>
  );
}
