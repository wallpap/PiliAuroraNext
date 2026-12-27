import { cleanup, host, List, signal, Text, View, type ListRef } from "nsh";
import { Button } from "nsh/base";
import { color, Tab } from "./Controls";
import { createFilteredList, listViewport } from "./FilteredList";
import { PictureGrid, type Preview } from "./Gallery";
import { LibraryFooter } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { UserAvatar } from "./UserAvatar";
import { compactCount } from "./VideoRow";

type Kind = "likes" | "reposts";
export type ActivityTab = Kind | "comments";
type Entry = {
  mid: string | null; author: string; avatar: string | null; level: number | null; senior: boolean;
  sign: string; published: string; id?: string | null; text?: string; pictures?: string[];
};
type Page = { items: Entry[]; total: number; offset: string | null };

function createReader(id: string, kind: Kind, revision?: number) {
  let page = 1;
  const total = signal<number>();
  // A user can repost the same dynamic more than once. Unidentified reposts
  // remain readable, but cannot be opened as a different user's post.
  const key = (row: Entry) => (kind === "likes" ? row.mid : row.id) ?? JSON.stringify(row);
  const list = createFilteredList<Entry, string | null, Page>({
    first: null, key,
    next(result) {
      total.set(result.total);
      if (page >= 100) return null;
      ++page;
      return result.offset;
    },
  });
  list.setVisible(false);
  cleanup(list.dispose);
  const reload = () => {
    page = 1;
    void list.load((offset) => host.call<Page>("vod.query", {
      action: "dynamicActivity", id, kind, page, offset, roleRevision: revision ?? null,
    }));
  };
  const refreshing = () => list.loading() && !list.items().length;
  return {
    ...list, key, total, refreshing,
    refresh() { if (!refreshing()) reload(); },
    show(visible: boolean) {
      list.setVisible(visible);
      if (visible && !list.started()) reload();
    },
    invalidate() {
      total.set(undefined);
      if (list.started()) reload();
    },
  };
}

export function createDynamicActivity(id: string, revision?: number) {
  const likes = createReader(id, "likes", revision);
  const reposts = createReader(id, "reposts", revision);
  let rows: ListRef | undefined;
  return {
    likes, reposts,
    show(tab: ActivityTab | null) {
      likes.show(tab === "likes");
      reposts.show(tab === "reposts");
    },
    register(node: ListRef) { rows = node; },
    scrollToTop() { rows?.scrollToIndex({ index: 0, animated: true }); },
  };
}

type Activity = ReturnType<typeof createDynamicActivity>;

export function ActivityTabs(props: {
  activity: Activity; selected: ActivityTab | null; select: (tab: ActivityTab) => void;
  comments: boolean; commentCount?: number | null; likeCount?: number | null; repostCount?: number;
  disabled: boolean;
}) {
  const likes = () => props.activity.likes.total() ?? props.likeCount;
  const reposts = () => props.activity.reposts.total() ?? props.repostCount;
  const active = () => props.selected === "likes" ? props.activity.likes : props.activity.reposts;
  const select = (tab: ActivityTab) => {
    if (props.selected !== tab) props.select(tab);
    else if (tab !== "comments" && active().items().length) props.activity.scrollToTop();
  };
  return <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
    <Tab compact label="查看转发列表" caption={reposts() == null ? "转发列表" : compactCount(reposts()!) + " 转发"}
      hint={reposts() == null ? undefined : reposts() + " 次转发"}
      selected={props.selected === "reposts"} disabled={props.disabled} run={() => select("reposts")} />
    {props.comments && <Tab compact label="评论" caption={props.commentCount == null ? "评论" : compactCount(props.commentCount) + " 评论"}
      hint={props.commentCount == null ? undefined : props.commentCount + " 条评论"}
      selected={props.selected === "comments"} disabled={props.disabled} run={() => select("comments")} />}
    <Tab compact label="查看点赞列表" caption={likes() == null ? "点赞列表" : compactCount(likes()!) + " 赞"}
      hint={likes() == null ? undefined : likes() + " 人点赞"}
      selected={props.selected === "likes"} disabled={props.disabled} run={() => select("likes")} />
    {props.selected && props.selected !== "comments" && <>
      <View style={{ flex: 1 }} />
      <LibraryTool name="refresh" label="刷新互动列表" disabled={active().refreshing()} run={() => active().refresh()} />
    </>}
  </View>;
}

type Links = {
  preview: Preview; openCreator: (mid: string) => void; openRepost: (id: string) => void;
};

function ActivityRow(props: Links & { row: Entry; repost: boolean }) {
  const subtitle = () => props.repost ? props.row.published : props.row.sign;
  const message = () => props.row.text || "转发动态";
  return <View style={{ paddingVertical: 12, gap: 8, borderBottomWidth: 1, borderBottomColor: color.divider }}>
    <Button accessibilityLabel={props.row.mid ? "进入" + props.row.author + "的空间" : props.row.author}
      disabled={!props.row.mid} onPress={() => props.openCreator(props.row.mid!)}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}
      hoverStyle={{ backgroundColor: color.surface }} activeStyle={{ opacity: 0.7 }}>
      <UserAvatar src={props.row.avatar} size={42} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ flexShrink: 1, color: color.text, fontSize: 15, fontWeight: "600", numberOfLines: 1 }}>
            {props.row.author}
          </Text>
          {props.row.level != null && <Text style={{ color: color.accent, fontSize: 12, fontWeight: "600" }}>
            {"Lv." + props.row.level + (props.row.senior ? "+" : "")}
          </Text>}
        </View>
        {!!subtitle() && <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1 }}>{subtitle()}</Text>}
      </View>
    </Button>
    {props.repost && <View style={{ gap: 8, paddingLeft: 54 }}>
      {props.row.id ? <Button accessibilityLabel={props.row.author + "的转发，" + message().slice(0, 60)}
        onPress={() => props.openRepost(props.row.id!)} style={{ minHeight: 36, justifyContent: "center" }}
        hoverStyle={{ backgroundColor: color.surface }} activeStyle={{ opacity: 0.7 }}>
        <Text style={{ color: color.text, fontSize: 15, lineHeight: 22 }}>{message()}</Text>
      </Button> : <Text style={{ color: color.text, fontSize: 15, lineHeight: 22 }}>{message()}</Text>}
      {!!props.row.pictures?.length && <PictureGrid preview={props.preview} pictures={props.row.pictures!}
        id={"repost-" + props.row.id} label={props.row.author + "的转发"} />}
    </View>}
  </View>;
}

export function ActivityRows(props: Links & { activity: Activity; kind: Kind }) {
  const reader = props.activity[props.kind];
  const repost = props.kind === "reposts";
  return <>
    <Each of={[reader.position()]}>{() => {
      const viewport = listViewport(reader);
      return <List ref={props.activity.register} testID="dynamic-activity-list" each={reader.items()}
        keyExtractor={reader.key} estimatedItemSize={repost ? 114 : 68} style={{ flex: 1 }}
        {...viewport} initialScrollIndex={viewport.initialScrollIndex || undefined}
        onRefresh={reader.refresh} refreshing={reader.refreshing()}>
        {(entry) => <ActivityRow row={entry()} repost={repost} preview={props.preview}
          openCreator={props.openCreator} openRepost={props.openRepost} />}
      </List>;
    }}</Each>
    <LibraryFooter list={reader} empty={repost ? "暂无转发" : "暂无点赞"} centerEmpty />
  </>;
}
