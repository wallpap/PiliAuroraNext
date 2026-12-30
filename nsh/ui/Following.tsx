import { cleanup, host, List, type ListRef, reduceMotion, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { ConfirmBlock, type ChangeBlock } from "./Blacklist";
import { Action, BackButton, color } from "./Controls";
import { CreatorVideos, type WatchedUpload } from "./CreatorArchive";
import { CreatorHeader, type CreatorCard, type SpaceActions } from "./CreatorHeader";
import { createRouteList, listViewport } from "./FilteredList";
import { createFollowGroups, FollowGroups } from "./FollowGroups";
import { LibraryFooter, LibrarySearch } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { UserAvatar } from "./UserAvatar";
import { compactCount } from "./VideoRow";

type Followed = { mid: string; name: string; avatar?: string | null; signature: string };
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : "请求失败，请重试";

export type SharedFollowing = "same" | "followed";
export function createFollowingSession<Mode extends "following" | "fans" | SharedFollowing>(
  mode: Mode, roleRevision?: number, mid?: string,
) {
  const input = signal("");
  const keyword = signal("");
  const searchable = mode === "following" && !mid;
  const groups = searchable && roleRevision !== undefined ? createFollowGroups(roleRevision, () => {
    input.set("");
    feed.reload();
  }) : undefined;
  const feed = createRouteList<Followed>((item) => item.mid, (page) => {
    if (mode === "same" || mode === "followed") {
      return host.call("vod.query", { action: "sharedFollowing", kind: mode, page, mid, roleRevision });
    }
    const tagId = groups?.selected();
    if (tagId != null) return host.call("vod.query", { action: "followGroup", page, tagId, roleRevision });
    return host.call("vod.query", {
      action: mode, page, roleRevision: roleRevision ?? null, ...(mid ? { mid } : {}),
      ...(searchable ? { keyword: keyword() } : {}),
    });
  });
  const submit = (text: string) => {
    groups?.selected.set(null);
    input.set(text.trim());
    keyword.set(text.trim());
    feed.reload();
  };
  return {
    mode, list: feed.list, input, keyword, submit, searchable, groups,
    setVisible(visible: boolean) {
      feed.setVisible(visible);
      if (visible) groups?.start();
    },
    reload() { feed.reload(); void groups?.reload(); },
    dispose() { feed.dispose(); groups?.dispose(); },
  };
}

type FollowingProps = { session: ReturnType<typeof createFollowingSession>; open: (mid: string) => void };

export function Following(props: FollowingProps & { showSame?: () => void }) {
  const { list, reload, setVisible, input, keyword, submit, groups } = props.session;
  const mode = props.session.mode;
  const refresh = { fans: "刷新粉丝列表", following: "刷新关注列表", same: "刷新共同关注", followed: "刷新也关注了TA的人" };
  const empty = () => mode === "same" ? "你们还没有共同关注" : mode === "followed" ? "你关注的人中还没有人关注TA"
    : mode === "fans" ? "暂无粉丝" : keyword() ? "没有找到匹配的关注用户"
    : groups?.selected() != null ? "该分组暂无关注" : "暂无关注";
  let rows: ListRef | undefined;
  setVisible(true);
  cleanup(() => setVisible(false));
  return (
    <View style={{ flex: 1, width: "100%", maxWidth: 760, alignSelf: "center", padding: 16, gap: 10 }}>
      {!props.session.searchable ?
        <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center" }}>
          {props.showSame && <View style={{ flex: 1, alignItems: "flex-start" }}>
            <Action label="我们的共同关注" quiet="accent" run={props.showSame} />
          </View>}
          <LibraryTool name="refresh" label={refresh[mode]} disabled={list.loading()} run={reload} />
        </View> :
        <LibrarySearch label="搜索关注的用户" input={input} submit={submit} loading={list.loading()} reload={reload} />}
      {groups && !keyword() && (!!groups.items().length || !!groups.error()) && (
        <FollowGroups groups={groups} scrollToTop={() => rows?.scrollToOffset({ offset: 0, animated: !reduceMotion() })} />
      )}
      {!!keyword() && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ flex: 1, color: color.secondary, numberOfLines: 1 }}>{`关注搜索 · ${keyword()}`}</Text>
          <Action label="全部关注" run={() => submit("")} />
        </View>
      )}
      <Each of={list.items().length ? [list.position()] : []}>{() => (
        <FollowingRows session={props.session} open={props.open} register={(node) => { rows = node; }} />
      )}</Each>
      <LibraryFooter centerEmpty refreshEmpty={reload} list={list} empty={empty()} />
    </View>
  );
}

function FollowingRows(props: FollowingProps & { register: (node?: ListRef) => void }) {
  const { list } = props.session;
  cleanup(() => props.register(undefined));
  const columns = signal(1);
  const viewport = listViewport(list, columns);
  return (
    <List {...viewport} ref={(node) => props.register(node)} onRefresh={() => { if (!list.loading()) props.session.reload(); }}
      onLayout={({ bounds }) => columns.set(bounds.size.width >= 640 ? 2 : 1)} numColumns={columns()}
      contentStyle={{ columnGap: 16 }}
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
  shared?: (kind: SharedFollowing) => void;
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
        {!card() && props.space?.goBack && <BackButton run={props.space.goBack} />}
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
              {card() && props.shared && <>
                <Action label="共同关注" quiet="accent" run={() => props.shared?.("same")} />
                <Action label="也关注了TA" quiet="accent" run={() => props.shared?.("followed")} />
              </>}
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

export function InlineCreator(props: CreatorIdentity & {
  owner: InlineOwner; open: (address: string) => void; currentVideo?: WatchedUpload;
}) {
  return (
    <View style={{ width: "100%", maxWidth: 760, gap: 10 }}>
      <CreatorProfile {...props} />
      {props.owner.expanded && <CreatorVideos mid={props.mid} revision={props.revision} open={props.open} currentVideo={props.currentVideo} />}
    </View>
  );
}
