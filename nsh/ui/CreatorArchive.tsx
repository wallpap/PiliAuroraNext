import { cleanup, computed, effect, host, List, signal, Text, View, type ListRef } from "nsh";
import { Input } from "nsh/base";
import { Action, color, dateLabel, Tab } from "./Controls";
import type { SpaceVideo } from "./CreatorOverview";
import { createFilteredList, listViewport } from "./FilteredList";
import { LibraryFooter } from "./LibraryControls";
import { listQueue, type OpenQueue } from "./PlaybackOrder";
import { VideoRow, type Video } from "./VideoRow";

export const archiveOrders = [
  { id: "pubdate", label: "最新发布" },
  { id: "click", label: "最多播放" },
  { id: "stow", label: "最多收藏" },
];

export type WatchedUpload = { aid: string; bvid: string };
type Resume = { aid: string; order: string | null };
type Upload = Video & { aid?: string; history?: { progress: number; duration: number } };
type UploadCard = Upload | (SpaceVideo & Pick<Upload, "aid" | "history">);
type ArchivePage<Item = Upload> = {
  items: Item[]; hasMore: boolean; cursor?: string | null; previous?: string | null;
  count?: number | null; playAll?: boolean; resume?: Resume | null;
};
type Cursor = string | { anchor: string } | { before: string };
const key = (item: Upload) => item.bvid;
const playable = (item: Upload) => item.bvid.startsWith("BV") || item.bvid.startsWith("av");
const matches = (item: Upload, target: { aid: string; bvid?: string }) =>
  item.bvid === target.bvid || item.aid === target.aid || item.bvid === "av" + target.aid;

function archiveRow(item: UploadCard): Upload {
  if (!("address" in item)) return item;
  return {
    bvid: item.address, aid: item.aid, history: item.history, title: item.title, cover: item.cover,
    author: item.published ? dateLabel(item.published) : "", views: item.views ?? undefined,
    danmaku: item.danmaku ?? undefined, duration: item.duration ?? undefined, badge: item.badge ?? undefined,
  };
}

export function createArchive(mid: string, revision?: number, current?: WatchedUpload) {
  const order = signal("pubdate");
  const input = signal("");
  const submitted = signal("");
  const count = signal<number | null>(null);
  const playAll = signal(false);
  const resume = signal<Resume | null>(null);
  const watched = signal<WatchedUpload | undefined>(current);
  const before = signal<string | null>(null);
  const earlier = signal<Upload[]>([]);
  const retained = signal<Upload[]>([]);
  const pending = signal(false);
  const message = signal("");
  const visited = new Set<string>();
  let generation = 0;
  let index = 1;
  let visible = true;

  const read = async (page: number, keyword: string, sort: string, cursor?: Cursor): Promise<ArchivePage> => {
    const result = await host.call<ArchivePage<UploadCard>>("vod.query", {
      action: "creatorVideos", mid, roleRevision: revision ?? null, page, keyword,
      ...(sort === "pubdate" ? {} : { order: sort }),
      ...(cursor === undefined ? {} : { cursor }),
    });
    return { ...result, items: result.items.map(archiveRow) };
  };
  const page = createFilteredList<Upload, string | number, ArchivePage>({
    first: 1, key,
    next(result) {
      if (index === 1) {
        count.set(result.count ?? null);
        playAll.set(!!result.playAll);
        resume.set(result.resume ?? null);
        before.set(result.previous ?? null);
      }
      if (!result.hasMore || index >= 100 || result.cursor === null) return null;
      ++index;
      return result.cursor ?? index;
    },
  });
  const items = computed(() => earlier().length ? earlier().concat(page.items()) : page.items());
  const visibleItems = () => items().length ? items() : retained();
  const videos = computed(() => items().filter(playable));
  const cancel = () => {
    ++generation;
    pending.set(false);
    message.set("");
  };
  const setVisible = (value: boolean) => {
    visible = value;
    page.setVisible(value);
    if (!value) cancel();
  };
  cleanup(() => { setVisible(false); page.dispose(); });

  const replace = (keyword: string, sort: string, refresh: boolean, seed?: ArchivePage) => {
    retained.set(refresh ? visibleItems() : []);
    index = 1;
    visited.clear();
    earlier.set([]);
    before.set(null);
    count.set(null);
    playAll.set(false);
    resume.set(null);
    submitted.set(keyword);
    order.set(sort);
    const useCursor = !keyword && sort !== "stow";
    const start = current ? { anchor: current.aid } : "";
    return page.load(async (token) => {
      if (index === 1 && seed) return seed;
      const cursor = typeof token === "string" ? token : start;
      const result = await read(index, keyword, sort, useCursor ? cursor : undefined);
      if (earlier().length) {
        const seen = new Set(earlier().map(key));
        result.items = result.items.filter((item) => !seen.has(key(item)));
      }
      return result;
    });
  };
  const search = (text: string, refresh = false) => {
    cancel();
    void replace(text.trim(), order(), refresh);
  };
  effect(() => {
    if (!page.loading() && !page.error()) retained.set([]);
  });
  const refresh = () => { if (!page.loading()) search(submitted(), true); };

  // Fetch the exact upload before replacing the current list. A missing or
  // withdrawn upload must not start the first item of an unrelated page.
  const locate = async (target: WatchedUpload | Resume, sort: string) => {
    if (!visible || pending() || page.loading()) return;
    message.set("");
    const local = sort === order() && items().find((item) => matches(item, target) && playable(item));
    if (local) return local;
    const owner = ++generation;
    pending.set(true);
    try {
      const result = await read(1, "", sort, { anchor: target.aid });
      if (owner !== generation) return;
      const found = result.items.find((item) => matches(item, target) && playable(item));
      if (!found) {
        message.set("未找到上次观看的投稿，请刷新后重试");
        return;
      }
      await replace("", sort, false, result);
      if (owner === generation) return found;
    } catch (failure) {
      if (owner === generation) message.set(failure instanceof Error ? failure.message : "定位投稿失败，请重试");
    } finally {
      if (owner === generation) pending.set(false);
    }
  };

  // The previous page and the tail use independent cursors. The server
  // returns both in display order, including occasional overlapping entries.
  const previous = async () => {
    const cursor = before();
    if (!visible || !cursor || pending() || page.loading()) return;
    const owner = ++generation;
    pending.set(true);
    message.set("");
    try {
      const result = await read(visited.size + 2, "", order(), { before: cursor });
      if (owner !== generation) return;
      const first = items()[0];
      const seen = new Set(items().map(key));
      const added = result.items.filter((item) => {
        if (seen.has(key(item))) return false;
        seen.add(key(item));
        return true;
      });
      visited.add(cursor);
      const next = result.previous;
      before.set(next && !visited.has(next) && visited.size < 99 ? next : null);
      if (added.length) {
        earlier.set(added.concat(earlier()));
        return first;
      }
    } catch (failure) {
      if (owner === generation) message.set(failure instanceof Error ? failure.message : "读取上一页失败，请重试");
    } finally {
      if (owner === generation) pending.set(false);
    }
  };
  return { page, input, submitted, order, search, refresh, setVisible, visibleItems, videos, count, playAll,
    watched, resume, locate, previous, before, pending, message };
}

export function CreatorVideos(props: {
  mid: string; revision?: number; currentVideo?: WatchedUpload;
  archive?: ReturnType<typeof createArchive>;
  name?: string; width?: number;
  open: (address: string) => void; openQueue?: OpenQueue;
  searchPublic?: (keyword: string, mid: string) => void;
}) {
  const archive = props.archive ?? createArchive(props.mid, props.revision, props.currentVideo);
  const { page, input, submitted, order, search, visibleItems, videos, count, playAll, resume, watched, pending } = archive;
  const publicKeyword = () => submitted() || props.name?.trim() || "";
  const columns = () => (props.width ?? 0) >= 660 ? 2 : 1;
  const busy = () => pending() || page.loading();
  const canLocate = () => !!props.archive && !!watched() && !submitted() && order() !== "stow";
  let rows: ListRef | undefined;
  let alive = true;
  cleanup(() => { alive = false; });
  const show = async (target?: Upload) => {
    if (!target || !rows || !alive) return;
    const node = rows;
    if (!await node.measure() || rows !== node || !alive) return;
    const index = visibleItems().indexOf(target);
    if (index < 0) return;
    // Restoring the previous row is not a user scroll towards the tail.
    page.position().firstVisible = index;
    node.scrollToIndex({ index, animated: false });
  };
  const play = async () => {
    const target = resume();
    const first = target ? await archive.locate(target, target.order ?? order()) : videos()[0];
    if (alive && first) props.openQueue?.(first.bvid, listQueue((props.name || "作者") + "的投稿", page, videos, true));
  };
  if (!page.started()) search("");

  return (
    <>
      {!props.archive && <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 6 }}>
        <View style={{ width: 4, height: 16, borderRadius: 2, backgroundColor: color.accent }} />
        <Text style={{ color: color.text, fontSize: 16, fontWeight: "600" }}>投稿</Text>
      </View>}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Input accessibilityLabel="作者投稿关键词" placeholder="搜索这位作者的投稿" returnKeyType="search"
          value={input()} onChange={({ value }) => input.set(value)} onSubmit={({ text }) => search(text)}
          style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 16, borderRadius: 22,
            color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary }} />
        <Action label="搜投稿" run={() => search(input())} />
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        <Each of={archiveOrders}>{(item) =>
          <Tab label={item().label} selected={order() === item().id} run={() => {
            if (order() === item().id) return;
            order.set(item().id);
            search(submitted());
          }} />}
        </Each>
      </View>
      {!!submitted() && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ flex: 1, color: color.secondary, numberOfLines: 1 }}>{`投稿搜索 · ${submitted()}`}</Text>
          <Action label="全部投稿" run={() => { input.set(""); search(""); }} />
        </View>
      )}
      {(count() != null || canLocate() || (props.openQueue && (playAll() || resume()))) &&
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          {count() != null && <Text style={{ color: color.secondary, fontSize: 13 }}>{"共" + count() + "个视频"}</Text>}
          {props.openQueue && (playAll() || resume()) &&
            <Action quiet label={resume() ? "继续播放" : "播放全部"} disabled={busy() || (!resume() && !videos().length)}
              run={() => void play()} />}
          {canLocate() && <Action quiet label="定位至上次观看" disabled={busy()}
            run={() => void archive.locate(watched()!, order()).then(show)} />}
        </View>}
      {!!archive.message() && <Text style={{ color: color.secondary }}>{archive.message()}</Text>}
      {archive.before() && <Action label="加载上一页" quiet disabled={busy()} run={() => void archive.previous().then(show)} />}
      <Each of={[page.position()]}>{() => {
        const viewport = listViewport({
          position: page.position, items: visibleItems, prefetch: () => { if (!pending()) page.prefetch(); },
        }, columns);
        return <List ref={(node) => { rows = node; }} each={visibleItems()} keyExtractor={key}
          onViewableItemsChange={viewport.onViewableItemsChange}
          numColumns={columns()} contentStyle={{ columnGap: 16 }} estimatedItemSize={101} viewport="parent">
          {(item) => {
            const selected = () => !!watched() && matches(item(), watched()!);
            return <VideoRow responsive video={item()} history={item().history}
              marker={selected() ? (props.currentVideo ? "正在播放" : "上次观看") : undefined}
              open={() => { if (!props.currentVideo || !selected()) props.open(item().bvid); }} />;
          }}
        </List>;
      }}</Each>
      <LibraryFooter list={{ ...page, items: visibleItems, loading: busy }} empty={submitted() ? "没有找到匹配的投稿" : "暂无投稿"} />
      {!!page.error() && !!props.searchPublic && !!publicKeyword() && (
        <View style={{ alignItems: "flex-start", gap: 8 }}>
          <Text style={{ color: color.secondary, fontSize: 14 }}>
            {`也可以用推荐账号搜索「${publicKeyword()}」，仅显示 UID ${props.mid} 的公开视频。搜索结果不代表完整投稿列表。`}
          </Text>
          <Action label="转到视频搜索" run={() => props.searchPublic?.(publicKeyword(), props.mid)} />
        </View>
      )}
    </>
  );
}
