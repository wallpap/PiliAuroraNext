import { cleanup, host, List, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color, playbackTime } from "./Controls";
import { listViewport } from "./FilteredList";
import { orders, type Folder, type LibrarySession } from "./LibrarySession";
import { VideoRow } from "./VideoRow";

const errorText = (error: unknown) => error instanceof Error ? error.message : "读取失败，请重试";

export function Library(props: {
  session: LibrarySession;
  open: (address: string, cid?: string, positionMs?: number) => void;
}) {
  const { favorites, directory, folder, browse, input, keyword, submit, order, sort,
    loading, more, error, empty, loadMore, reload, active, setVisible } = props.session;
  setVisible(true);
  cleanup(() => setVisible(false));
  const placeholder = favorites ? "搜索当前收藏夹" : "搜索观看历史";
  return (
    <View style={{ flex: 1, padding: 12, gap: 10, width: "100%", maxWidth: 940, alignSelf: "center" }}>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        {directory() ? (
          <Text style={{ flex: 1, color: color.text, fontWeight: "600" }}>我的收藏夹</Text>
        ) : (
          <>
            <Input accessibilityLabel={placeholder} placeholder={placeholder} returnKeyType="search"
              value={input()} onChange={({ value }) => input.set(value)} onSubmit={({ text }) => submit(text)}
              style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 10, borderRadius: 8,
                color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary }} />
            <Action label="搜索" primary run={() => submit(input())} />
          </>
        )}
        <Action label="刷新" disabled={loading()} run={reload} />
      </View>
      {folder() && (
        <>
          <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
            <Action label="收藏夹列表" run={() => browse(null)} />
            <Text style={{ flex: 1, minWidth: 0, numberOfLines: 2, color: color.text, fontWeight: "600" }}>{folder()?.title}</Text>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {orders.map(([value, label]) => <Action label={label} primary={order() === value} run={() => sort(value)} />)}
          </View>
        </>
      )}
      {!!keyword() && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, color: color.secondary }}>{`搜索结果 · ${keyword()}`}</Text>
          <Action label="清除搜索" run={() => submit("")} />
        </View>
      )}
      <Each of={[active().position()]}>{() => <LibraryRows session={props.session} open={props.open} />}</Each>
      {error() ? (
        <>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重试" run={loadMore} />
        </>
      ) : loading() ? <Text style={{ color: color.secondary }}>正在加载…</Text>
        : more() ? <Action label="加载更多" run={loadMore} />
        : empty() && <Text style={{ color: color.secondary }}>{keyword() ? "没有找到可播放的条目" : "暂无条目"}</Text>}
    </View>
  );
}

function LibraryRows(props: Parameters<typeof Library>[0]) {
  const { active, directory, folders, browse, items } = props.session;
  const viewport = listViewport(active());
  if (directory()) return (
    <List {...viewport} each={folders()} estimatedItemSize={68} keyExtractor={(row) => row.id}
      style={{ flex: 1 }} contentStyle={{ gap: 8 }}>
      {(row) => (
        <Button accessibilityLabel={`${row().title}，${row().count} 项`} onPress={() => browse(row())}
          style={{
            width: "100%", minHeight: 60, paddingHorizontal: 12, flexDirection: "row", alignItems: "center",
            justifyContent: "space-between", gap: 12, borderRadius: 8, borderWidth: 1, borderColor: color.divider,
          }}
          hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderColor: color.accent }}>
          <Text style={{ flex: 1, minWidth: 0, color: color.text, fontWeight: "600", numberOfLines: 2 }}>{row().title}</Text>
          <Text style={{ color: color.secondary, fontSize: 13 }}>{`${row().count} 项`}</Text>
        </Button>
      )}
    </List>
  );
  return (
    <List {...viewport} each={items()} estimatedItemSize={101} keyExtractor={(row) => row.key} style={{ flex: 1 }}>
      {(row) => <VideoRow video={row().video} testID={`library-${row().key}`}
        note={row().completed ? "已看完" : row().positionMs ? `上次看到 ${playbackTime(row().positionMs!)}` : undefined}
        open={() => props.open(row().address, row().cid ?? undefined, row().positionMs)} />}
    </List>
  );
}

export function FavoriteEditor(props: {
  aid: string; revision: number; onMembership: (favorite: boolean) => void; onSaving: (busy: boolean) => void;
  onChanged?: () => void;
}) {
  const folders = signal<Folder[]>([]);
  const busy = signal(false);
  const message = signal("");
  const refreshRequired = signal(false);
  let alive = true;
  cleanup(() => { alive = false; props.onSaving(false); });

  const load = async (folder?: Folder) => {
    if (!alive || busy()) return;
    const changed = folder ? props.onChanged : undefined;
    if (folder) props.onSaving(true);
    busy.set(true);
    message.set("");
    try {
      const request = folder ? {
        action: "favorite", aid: props.aid, folder: folder.id, selected: !folder.selected, roleRevision: props.revision,
      } : { action: "folders", aid: props.aid };
      const result = await host.call<Folder[]>("vod.query", request);
      changed?.();
      if (!alive) return;
      folders.set(result);
      props.onMembership(result.some((item) => item.selected));
      refreshRequired.set(false);
      if (folder) message.set(folder.selected ? "已移出收藏夹" : "已添加到收藏夹");
    } catch (error) {
      if (!alive) return;
      message.set(errorText(error));
      refreshRequired.set(true);
    } finally {
      if (alive) {
        busy.set(false);
        if (folder) props.onSaving(false);
      }
    }
  };
  void load();
  return (
    <View style={{ width: "100%", maxWidth: 520, padding: 12, gap: 8, backgroundColor: color.surface }}>
      {!!message() && <Text style={{ color: color.text }}>{message()}</Text>}
      {refreshRequired() && <Action label="刷新收藏状态" disabled={busy()} run={() => void load()} />}
      {busy() && <Text style={{ color: color.secondary }}>正在处理…</Text>}
      {!busy() && !refreshRequired() && !folders().length && <Text style={{ color: color.secondary }}>没有收藏夹</Text>}
      {!!folders().length && (
        <Scroll style={{ maxHeight: 208 }}>
          <Each of={folders()}>
            {(item) => (
              <Action
                label={`${item().selected ? "移出" : "添加到"} ${item().title}`}
                disabled={busy() || refreshRequired()}
                run={() => void load(item())}
              />
            )}
          </Each>
        </Scroll>
      )}
    </View>
  );
}
