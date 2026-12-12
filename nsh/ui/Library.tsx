import { cleanup, host, List, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, playbackTime } from "./Controls";
import { VideoRow, type Video } from "./VideoRow";

export type LibraryMode = "history" | "favorites";
type Folder = { id: string; title: string; count: number; selected: boolean };
type Entry = { video: Video; cid?: string | null; positionMs?: number };
type Cursor = { max: string; viewed: string };
type HistoryPage = { items: Entry[]; cursor: Cursor | null };
type FavoritePage = { items: Video[]; hasMore: boolean };

const errorText = (error: unknown) => error instanceof Error ? error.message : "读取失败，请重试";

export function Library(props: { mode: LibraryMode; open: (bvid: string, cid?: string, positionMs?: number) => void }) {
  const folders = signal<Folder[]>([]);
  const folder = signal<Folder | null>(null);
  const entries = signal<Entry[]>([]);
  const busy = signal(false);
  const error = signal("");
  const more = signal(false);
  let page = 1;
  let cursor: Cursor = { max: "0", viewed: "0" };
  let revision = 0;
  cleanup(() => { ++revision; });

  const load = async () => {
    if (busy()) return;
    const current = revision;
    const selected = folder();
    busy.set(true);
    error.set("");
    try {
      let items: Entry[];
      if (props.mode === "history") {
        const result = await host.call<HistoryPage>("vod.query", { action: "history", ...cursor });
        if (current !== revision) return;
        items = result.items;
        if (result.cursor) cursor = result.cursor;
        more.set(result.cursor !== null);
      } else if (selected) {
        const result = await host.call<FavoritePage>("vod.query", { action: "folder", id: selected.id, page });
        if (current !== revision) return;
        items = result.items.map((video) => ({ video }));
        more.set(result.hasMore && ++page <= 100);
      } else {
        const result = await host.call<Folder[]>("vod.query", { action: "folders" });
        if (current === revision) folders.set(result);
        return;
      }
      const seen = new Set(entries().map((item) => item.video.bvid));
      entries.set([...entries(), ...items.filter((item) => {
        if (seen.has(item.video.bvid)) return false;
        seen.add(item.video.bvid);
        return true;
      })]);
    } catch (failure) {
      if (current === revision) error.set(errorText(failure));
    } finally {
      if (current === revision) busy.set(false);
    }
  };
  const browse = (next: Folder | null) => {
    ++revision;
    page = 1;
    entries.set([]);
    more.set(false);
    folder.set(next);
    error.set("");
    busy.set(false);
    if (next) void load();
  };
  void load();

  return (
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      {folder() && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          <Action label="收藏夹列表" run={() => browse(null)} />
          <Text style={{ flexShrink: 1, minWidth: 0, color: color.text, fontSize: 18, fontWeight: "600" }}>{folder()?.title}</Text>
        </View>
      )}
      {props.mode === "favorites" && !folder() ? (
        <List each={folders()} estimatedItemSize={68} keyExtractor={(row) => row.id}
          style={{ flex: 1 }} contentStyle={{ gap: 8 }}>
          {(row) => (
            <Button accessibilityLabel={`${row().title}，${row().count} 个视频`} onPress={() => browse(row())}
              style={{
                width: "100%", minHeight: 60, paddingHorizontal: 12, flexDirection: "row", alignItems: "center",
                justifyContent: "space-between", gap: 12, borderRadius: 8, borderWidth: 1, borderColor: color.divider,
              }}
              hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderColor: color.accent }}>
              <Text style={{ flex: 1, minWidth: 0, color: color.text, fontWeight: "600", numberOfLines: 2 }}>{row().title}</Text>
              <Text style={{ color: color.secondary, fontSize: 13 }}>{`${row().count} 个视频`}</Text>
            </Button>
          )}
        </List>
      ) : (
        <List each={entries()} estimatedItemSize={101} keyExtractor={(row) => row.video.bvid} style={{ flex: 1 }}>
          {(row) => {
            const position = () => row().positionMs ?? 0;
            return (
              <VideoRow video={row().video}
                note={position() > 0 ? `上次看到 ${playbackTime(position())}` : undefined}
                open={() => props.open(row().video.bvid, row().cid ?? undefined, row().positionMs)} />
            );
          }}
        </List>
      )}
      {error() ? (
        <>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重试" run={() => void load()} />
        </>
      ) : busy() ? <Text style={{ color: color.secondary }}>正在加载…</Text>
        : more() ? <Action label="加载更多" run={() => void load()} />
        : (folder() || props.mode === "history" ? !entries().length : !folders().length) &&
          <Text style={{ color: color.secondary }}>暂无条目</Text>}
    </View>
  );
}

export function FavoriteEditor(props: {
  aid: string; revision: number; onMembership: (favorite: boolean) => void; onSaving: (busy: boolean) => void;
}) {
  const folders = signal<Folder[]>([]);
  const busy = signal(false);
  const message = signal("");
  const refreshRequired = signal(false);
  let alive = true;
  cleanup(() => { alive = false; props.onSaving(false); });

  const load = async (folder?: Folder) => {
    if (!alive || busy()) return;
    if (folder) props.onSaving(true);
    busy.set(true);
    message.set("");
    try {
      const request = folder ? {
        action: "favorite", aid: props.aid, folder: folder.id, selected: !folder.selected, roleRevision: props.revision,
      } : { action: "folders", aid: props.aid };
      const result = await host.call<Folder[]>("vod.query", request);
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
