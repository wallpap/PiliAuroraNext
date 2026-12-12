import { cleanup, host, List, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color } from "./Controls";
import { VideoRow, type Video } from "./VideoRow";

type Entry = { aid: string; video: Video };
type Page = { items: Entry[]; hasMore: boolean };
const errorText = (error: unknown) => error instanceof Error ? error.message : "操作失败，请重试";
const save = (aid: string, selected: boolean, roleRevision: number) =>
  host.call("vod.query", { action: "saveWatchLater", aid, selected, roleRevision });

export function WatchLater(props: { revision: number; open: (bvid: string) => void }) {
  const entries = signal<Entry[]>([]);
  const input = signal("");
  const viewed = signal(0);
  const ascending = signal(false);
  const loading = signal(false);
  const saving = signal(false);
  const more = signal(false);
  const error = signal("");
  const mutationError = signal("");
  let keyword = "";
  let page = 1;
  let generation = 0;
  cleanup(() => { ++generation; });

  const load = async (reset = false) => {
    if (saving() || (loading() && !reset)) return;
    if (reset) {
      ++generation;
      page = 1;
      entries.set([]);
      more.set(false);
      mutationError.set("");
    }
    const current = generation;
    loading.set(true);
    error.set("");
    try {
      const result = await host.call<Page>("vod.query", {
        action: "watchLater", page, keyword, viewed: viewed(), ascending: ascending(),
      });
      if (current !== generation) return;
      const entriesById = new Map(entries().map((entry) => [entry.aid, entry]));
      for (const entry of result.items) entriesById.set(entry.aid, entry);
      entries.set([...entriesById.values()]);
      more.set(result.hasMore && page < 100);
      ++page;
    } catch (failure) {
      if (current === generation) error.set(errorText(failure));
    } finally {
      if (current === generation) loading.set(false);
    }
  };
  const search = () => {
    keyword = input().trim();
    void load(true);
  };
  const remove = async (entry: Entry) => {
    if (loading() || saving() || mutationError()) return;
    const current = generation;
    saving.set(true);
    try {
      await save(entry.aid, false, props.revision);
      if (current !== generation) return;
      saving.set(false);
      void load(true);
    } catch (failure) {
      if (current === generation) {
        mutationError.set(errorText(failure));
        saving.set(false);
      }
    }
  };
  void load();

  return (
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Input
          accessibilityLabel="搜索稍后再看" placeholder="搜索稍后再看" returnKeyType="search"
          value={input()} onChange={({ value }) => input.set(value)} onSubmit={() => { if (!saving()) search(); }}
          style={{ flex: 1, minHeight: 42, paddingHorizontal: 12, color: color.text, backgroundColor: color.surface }}
        />
        <Action label="搜索" disabled={saving()} run={search} />
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Action label="全部" primary={viewed() === 0} disabled={saving()} run={() => { viewed.set(0); void load(true); }} />
        <Action label="未看完" primary={viewed() === 2} disabled={saving()} run={() => { viewed.set(2); void load(true); }} />
        <Action label={ascending() ? "添加时间升序" : "添加时间降序"} disabled={saving()} run={() => {
          ascending.set(!ascending());
          void load(true);
        }} />
        <Action label="刷新" disabled={saving()} run={() => void load(true)} />
      </View>
      <List each={entries()} keyExtractor={(entry) => entry.aid} estimatedItemSize={101} style={{ flex: 1 }}>
        {(entry) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <VideoRow video={entry().video} open={() => props.open(entry().video.bvid)} />
            <Action label="移除" disabled={loading() || saving() || !!mutationError()} run={() => void remove(entry())} />
          </View>
        )}
      </List>
      {!!mutationError() && <Text style={{ color: color.text }}>{mutationError()}</Text>}
      {error() ? (
        <>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重试" run={() => void load()} />
        </>
      ) : loading() || saving() ? <Text style={{ color: color.secondary }}>{saving() ? "正在移除…" : "正在加载…"}</Text>
        : more() ? <Action label="加载更多" run={() => void load()} />
        : !entries().length && <Text style={{ color: color.secondary }}>暂无稍后再看视频</Text>}
    </View>
  );
}

export function AddWatchLater(props: { aid: string; revision: number }) {
  const busy = signal(false);
  const added = signal(false);
  const message = signal("");
  let alive = true;
  cleanup(() => { alive = false; });
  const add = async () => {
    if (busy() || added()) return;
    busy.set(true);
    message.set("");
    try {
      await save(props.aid, true, props.revision);
      if (alive) added.set(true);
    } catch (failure) {
      if (alive) message.set(errorText(failure));
    } finally {
      if (alive) busy.set(false);
    }
  };
  return (
    <View style={{ alignItems: "flex-start", gap: 6 }}>
      <Action label={added() ? "已加入稍后再看" : "加入稍后再看"} disabled={busy() || added()} run={() => void add()} />
      {!!message() && <Text style={{ color: color.text }}>{message()}</Text>}
    </View>
  );
}
