import { cleanup, effect, host, List, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { ConfirmBlock, type ChangeBlock } from "./Blacklist";
import { Action, color, dateLabel, Tab } from "./Controls";
import { CreatorHeader, type CreatorCard, type SpaceActions } from "./CreatorHeader";
import type { SpaceVideo } from "./CreatorOverview";
import { createFilteredList, createRouteList, listViewport } from "./FilteredList";
import { LibraryFooter, LibrarySearch } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { listQueue, type OpenQueue } from "./PlaybackOrder";
import { UserAvatar } from "./UserAvatar";
import { compactCount, VideoRow, type Video } from "./VideoRow";

type Followed = { mid: string; name: string; avatar?: string | null; signature: string };
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : "请求失败，请重试";

export function createFollowingSession(mode: "following" | "fans", roleRevision?: number, mid?: string) {
  const input = signal("");
  const keyword = signal("");
  const searchable = mode === "following" && !mid;
  const feed = createRouteList<Followed>((item) => item.mid, (page) => host.call("vod.query", {
    action: mode, page, roleRevision: roleRevision ?? null, ...(mid ? { mid } : {}),
    ...(searchable ? { keyword: keyword() } : {}),
  }));
  const submit = (text: string) => {
    input.set(text.trim());
    keyword.set(text.trim());
    feed.reload();
  };
  return { mode, ...feed, input, keyword, submit, searchable };
}

type FollowingProps = { session: ReturnType<typeof createFollowingSession>; open: (mid: string) => void };

export function Following(props: FollowingProps) {
  const { list, reload, setVisible, input, keyword, submit } = props.session;
  setVisible(true);
  cleanup(() => setVisible(false));
  return (
    <View style={{ flex: 1, width: "100%", maxWidth: 760, alignSelf: "center", padding: 16, gap: 10 }}>
      {!props.session.searchable ?
        <View style={{ alignItems: "flex-end" }}>
          <LibraryTool name="refresh" label={props.session.mode === "fans" ? "刷新粉丝列表" : "刷新关注列表"}
            disabled={list.loading()} run={reload} />
        </View> :
        <LibrarySearch label="搜索关注的用户" input={input} submit={submit} loading={list.loading()} reload={reload} />}
      {!!keyword() && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ flex: 1, color: color.secondary, numberOfLines: 1 }}>{`关注搜索 · ${keyword()}`}</Text>
          <Action label="全部关注" run={() => submit("")} />
        </View>
      )}
      <Each of={[list.position()]}>{() => <FollowingRows session={props.session} open={props.open} />}</Each>
      <LibraryFooter list={list} empty={props.session.mode === "fans" ? "暂无粉丝" : keyword() ? "没有找到匹配的关注用户" : "暂无关注"} />
    </View>
  );
}

function FollowingRows(props: FollowingProps) {
  const { list } = props.session;
  const columns = signal(1);
  const viewport = listViewport(list, columns);
  return (
    <List {...viewport} onRefresh={() => { if (!list.loading()) props.session.reload(); }}
      onLayout={({ bounds }) => columns.set(bounds.size.width >= 640 ? 2 : 1)} numColumns={columns()}
      contentStyle={{ columnGap: 16 }}
      refreshing={list.loading() && !list.items().length}
      each={list.items()} keyExtractor={(item) => item.mid} estimatedItemSize={72} style={{ flex: 1 }}>
      {(item) => (
        <Button accessibilityLabel={`查看 ${item().name} 的投稿`} onPress={() => props.open(item().mid)}
          hoverStyle={{ backgroundColor: color.surface }} activeStyle={{ opacity: 0.7 }}
          focusVisibleStyle={{ backgroundColor: color.divider }}
          style={{ flex: 1, minWidth: 0, minHeight: 72, flexDirection: "row", alignItems: "center", gap: 12,
            borderBottomWidth: 1, borderBottomColor: color.divider }}>
          <UserAvatar src={item().avatar} size={48} />
          <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
            <Text style={{ color: color.text, fontSize: 16, fontWeight: "600", numberOfLines: 1 }}>{item().name}</Text>
            <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1 }}>
              {item().signature.trim() || `UID ${item().mid}`}
            </Text>
          </View>
          <Text style={{ color: color.secondary, fontSize: 20 }}>›</Text>
        </Button>
      )}
    </List>
  );
}

type CreatorIdentity = { mid: string; revision?: number; changeBlock: ChangeBlock; followingChanged?: () => void };

type InlineOwner = { name: string; avatar?: string | null; expanded: boolean; toggle: () => void };

export function CreatorProfile(props: CreatorIdentity & {
  onCard?: (card: CreatorCard) => void; owner?: InlineOwner; space?: SpaceActions;
}) {
  const card = signal<CreatorCard | null>(null);
  const busy = signal(false);
  const confirming = signal(false);
  const needsRefresh = signal(false);
  const message = signal("");
  let alive = true;
  cleanup(() => { alive = false; });
  const load = async () => {
    if (busy()) return;
    busy.set(true);
    message.set("");
    try {
      const result = await host.call<CreatorCard>("vod.query", {
        action: "creator", mid: props.mid, roleRevision: props.revision ?? null,
      });
      if (alive) {
        card.set(result);
        props.onCard?.(result);
        const missing = result.blocked == null && result.following != null;
        needsRefresh.set(missing);
        if (missing) message.set("暂时无法核对黑名单状态");
      }
    } catch (failure) {
      if (alive) message.set(errorText(failure));
    } finally {
      if (alive) busy.set(false);
    }
  };
  const toggle = async () => {
    const current = card();
    const roleRevision = props.revision;
    const changed = props.followingChanged;
    if (!current || current.following === null || current.blocked !== false || roleRevision === undefined ||
        busy() || needsRefresh() || confirming()) return;
    busy.set(true);
    message.set("");
    try {
      const following = await host.call<boolean>("vod.query", {
        action: "setFollowing", mid: props.mid, selected: !current.following, roleRevision,
      });
      if (alive) card.set({ ...current, following });
    } catch (failure) {
      if (alive) {
        needsRefresh.set(true);
        message.set(errorText(failure));
      }
    } finally {
      // The server may have applied the change even if its reply was lost.
      changed?.();
      if (alive) busy.set(false);
    }
  };
  const confirmBlock = async () => {
    const current = card();
    const revision = props.revision;
    if (!alive || !confirming() || current?.blocked == null || revision === undefined || busy() || needsRefresh()) return;
    confirming.set(false);
    busy.set(true);
    message.set("");
    const result = await props.changeBlock(props.mid, !current.blocked, revision);
    if (!alive) return;
    busy.set(false);
    if (result.state === "saved") {
      card.set({ ...current, following: false, blocked: !current.blocked });
    } else if (result.state === "rejected") {
      message.set(result.message);
    } else {
      needsRefresh.set(true);
      message.set("操作结果待确认，请刷新名片核对");
    }
  };
  void load();

  const name = () => card()?.name || props.owner?.name || "作者空间";
  const face = () => card()?.avatar || props.owner?.avatar;
  const canFollow = () => props.revision !== undefined && card()?.following != null && !card()?.blocked;
  function FollowButton() {
    return <Action label={card()?.following ? "取消关注" : "关注"} primary={!card()?.following}
      disabled={busy() || needsRefresh() || confirming()} run={() => void toggle()} />;
  }

  return (
    <>
      {props.owner && (
        <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
          <Button accessibilityLabel={props.owner.expanded ? "收起作者空间" : name()}
            accessibilityHint="作者空间" expanded={props.owner.expanded}
            onPress={props.owner.toggle} focusVisibleStyle={{ backgroundColor: color.divider }}
            activeStyle={{ opacity: 0.7 }} hoverStyle={{ backgroundColor: color.surface }}
            style={{ flex: 1, minWidth: 0, minHeight: 46, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 12 }}>
            <UserAvatar src={face()} size={40} />
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Text style={{ color: color.text, fontSize: 15, fontWeight: "600", numberOfLines: 1 }}>{name()}</Text>
              <Text style={{ color: color.secondary, fontSize: 12, numberOfLines: 1 }}>
                {card()?.fans != null ? `${compactCount(card()!.fans!)} 粉丝` : `UID ${props.mid}`}
              </Text>
            </View>
          </Button>
          {canFollow() && <FollowButton />}
        </View>
      )}
      {(!props.owner || props.owner.expanded) && <>
        {card() && props.space && <CreatorHeader mid={props.mid} card={card()!} {...props.space} />}
        {card() && props.owner && (
          <View style={{ gap: 10 }}>
            <Text style={{ color: color.secondary }}>{`UID ${props.mid}`}</Text>
            {!!card()?.signature && <Text style={{ color: color.secondary, fontSize: 14 }}>{card()?.signature}</Text>}
          </View>
        )}
        <View style={{ alignItems: "flex-start", gap: 8 }}>
          {props.revision !== undefined && (confirming() ? (
            <ConfirmBlock mid={props.mid} name={card()!.name} blocked={card()!.blocked!}
              confirm={() => void confirmBlock()} cancel={() => confirming.set(false)} />
          ) : (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {!props.owner && canFollow() && <FollowButton />}
              {card()?.blocked != null && <Action label={card()?.blocked ? "解除拉黑" : "拉黑"}
                disabled={busy() || needsRefresh()} run={() => { message.set(""); confirming.set(true); }} />}
            </View>
          ))}
        </View>
      </>}
      {!!message() && (!props.owner || props.owner.expanded || needsRefresh()) && (
        <View style={{ alignItems: "flex-start", gap: 8 }}>
          <Text style={{ color: color.text }}>{message()}</Text>
          <Action label="刷新名片" disabled={busy()} run={() => void load()} />
        </View>
      )}
    </>
  );
}

type ArchiveTarget = { mid: string; revision?: number; open: (bvid: string) => void; currentVideo?: string };

export function InlineCreator(props: CreatorIdentity & ArchiveTarget & { owner: InlineOwner }) {
  return (
    <View style={{ width: "100%", maxWidth: 760, gap: 10 }}>
      <CreatorProfile {...props} />
      {props.owner.expanded && <CreatorVideos mid={props.mid} revision={props.revision} open={props.open} currentVideo={props.currentVideo} />}
    </View>
  );
}

const archiveOrders = [
  { id: "pubdate", label: "最新发布" },
  { id: "click", label: "最多播放" },
  { id: "stow", label: "最多收藏" },
];

type ArchivePage = {
  items: (Video | SpaceVideo)[]; hasMore: boolean; cursor?: string | null; count?: number | null; playAll?: boolean;
};
const address = (item: Video | SpaceVideo) => "address" in item ? item.address : item.bvid;

function archiveRow(item: Video | SpaceVideo): Video {
  if (!("address" in item)) return item;
  return {
    bvid: item.address, title: item.title, cover: item.cover, author: item.published ? dateLabel(item.published) : "",
    views: item.views ?? undefined, danmaku: item.danmaku ?? undefined, duration: item.duration ?? undefined,
    badge: item.badge ?? undefined,
  };
}

export function createArchive(mid: string, revision?: number, currentVideo?: string) {
  const order = signal("pubdate");
  const input = signal("");
  const submitted = signal("");
  const count = signal<number | null>(null);
  const playAll = signal(false);
  let index = 1;
  const page = createFilteredList<Video | SpaceVideo, string | number, ArchivePage>({
    first: 1, key: address,
    next(result) {
      if (index === 1) {
        count.set(result.count ?? null);
        playAll.set(!!result.playAll);
      }
      if (!result.hasMore || index >= 100 || result.cursor === null) return null;
      ++index;
      return result.cursor ?? index;
    },
  });
  const previous = signal<(Video | SpaceVideo)[]>([]);
  const visibleItems = () => page.items().length ? page.items() : previous();
  cleanup(page.dispose);
  const search = (text: string, refresh = false) => {
    const keyword = text.trim();
    const sort = order();
    const useCursor = !keyword && sort !== "stow";
    previous.set(refresh ? visibleItems() : []);
    index = 1;
    count.set(null);
    playAll.set(false);
    submitted.set(keyword);
    void page.load(async (cursor) => {
      const result = await host.call<ArchivePage>("vod.query", {
        action: "creatorVideos", mid, roleRevision: revision ?? null, page: index, keyword,
        ...(sort === "pubdate" ? {} : { order: sort }),
        ...(useCursor ? { cursor: typeof cursor === "string" ? cursor : "" } : {}),
      });
      return { ...result, items: result.items.filter((item) => address(item) !== currentVideo) };
    });
  };
  effect(() => {
    if (!page.loading() && !page.error()) previous.set([]);
  });
  const refresh = () => { if (!page.loading()) search(submitted(), true); };
  return { page, input, submitted, order, search, refresh, visibleItems, count, playAll };
}

export function CreatorVideos(props: ArchiveTarget & {
  archive?: ReturnType<typeof createArchive>;
  name?: string; width?: number;
  openQueue?: OpenQueue;
  searchPublic?: (keyword: string, mid: string) => void;
}) {
  const { page, input, submitted, order, search, visibleItems, count, playAll } =
    props.archive ?? createArchive(props.mid, props.revision, props.currentVideo);
  const publicKeyword = () => submitted() || props.name?.trim() || "";
  const columns = () => (props.width ?? 0) >= 660 ? 2 : 1;
  const videos = () => page.items().filter((item) => address(item).startsWith("BV")).map(archiveRow);
  const play = () => {
    const first = videos()[0];
    if (first) props.openQueue?.(first.bvid, listQueue((props.name || "作者") + "的投稿", page, videos, true));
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
      {props.openQueue && (count() != null || playAll()) && !!page.items().length &&
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {count() != null && <Text style={{ color: color.secondary, fontSize: 13 }}>{"共" + count() + "个视频"}</Text>}
          {playAll() && <Action quiet label="播放全部" disabled={!videos().length} run={play} />}
        </View>}
      <Each of={[page.position()]}>{() => {
        const viewport = listViewport(page, columns);
        return <List each={visibleItems()} keyExtractor={address}
          onViewableItemsChange={viewport.onViewableItemsChange}
          numColumns={columns()} contentStyle={{ columnGap: 16 }} estimatedItemSize={101} viewport="parent">
          {(item) => <VideoRow responsive video={archiveRow(item())} open={() => props.open(address(item()))} />}
        </List>;
      }}</Each>
      <LibraryFooter list={page} empty={submitted() ? "没有找到匹配的投稿" : "暂无投稿"} />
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
