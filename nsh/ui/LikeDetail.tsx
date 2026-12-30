import { cleanup, effect, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color } from "./Controls";
import { messageTime } from "./DirectMessages";
import type { Request } from "./DirectSession";
import { createFilteredList, listViewport } from "./FilteredList";
import { LibraryFooter } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { UserAvatar } from "./UserAvatar";

export type LikeCard = { id: string; count: number; body: string; video?: string };
type Liker = { mid: string; name: string; avatar?: string | null; timestamp?: number };
type Page = { items: Liker[]; business?: string; title?: string; lastMid: string | null };

export function LikeDetail(props: {
  card: LikeCard; request: Request; visible: () => boolean;
  openCreator: (mid: string) => void; openVideo: (video: string) => void;
}) {
  const { card } = props;
  const title = signal(card.body);
  let nextPage = 1;
  // The API requires both the page number and the last raw user ID. Commit
  // them together so a failed page can be replayed with exactly the same pair.
  const list = createFilteredList<Liker, string, Page>({
    first: "0", key: item => item.mid,
    next(result, lastMid) {
      if (lastMid === "0") {
        title.set([result.business, result.title || card.body].filter(Boolean).join(" · "));
      }
      nextPage = lastMid === "0" ? 2 : nextPage + 1;
      return nextPage <= 100 ? result.lastMid : null;
    },
  });
  const read = (lastMid: string) => props.request<Page>({
    kind: "likeDetail", cardId: card.id, lastMid, page: lastMid === "0" ? 1 : nextPage,
  });
  effect(() => {
    const visible = props.visible();
    list.setVisible(visible);
    if (visible && !list.started()) void list.load(read);
  });
  cleanup(list.dispose);
  const viewport = listViewport(list);
  const refresh = () => void list.refresh();
  return <View style={{ flex: 1, flexDirection: "column", gap: 6 }}>
    <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 6 }}>
      <Text style={{ flex: 1, color: color.secondary, fontSize: 14 }}>{card.count + " 人赞了我"}</Text>
      <LibraryTool name="refresh" label="刷新点赞详情" disabled={list.loading()} run={refresh} />
    </View>
    {(!!title() || !!card.video) &&
      <Button accessibilityLabel={card.video ? "查看视频" : title()} disabled={!card.video}
        onPress={() => { if (card.video) props.openVideo(card.video); }}
        style={{ minHeight: 48, flexDirection: "row", alignItems: "center", padding: 12, gap: 8,
          borderRadius: 12, backgroundColor: color.surface }}
        hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
        <Text style={{ flex: 1, minWidth: 0, numberOfLines: 2, fontSize: 15, color: color.text }}>{title()}</Text>
        {!!card.video && <Text style={{ fontSize: 13, color: color.accent }}>查看视频 ›</Text>}
      </Button>}
    {!!list.items().length &&
      <List {...viewport} each={list.items()} keyExtractor={item => item.mid} estimatedItemSize={69}
        style={{ flex: 1 }} onRefresh={refresh} refreshing={list.retaining()}>
        {(user) =>
          <Button accessibilityLabel={"查看 " + user().name + " 的空间"} onPress={() => props.openCreator(user().mid)}
            style={{ minHeight: 68, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 6,
              borderBottomWidth: 1, borderBottomColor: color.divider }}
            hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
            <UserAvatar src={user().avatar} size={44} />
            <View style={{ flex: 1, minWidth: 0, flexDirection: "column", gap: 4 }}>
              <Text style={{ fontSize: 15, color: color.accent, numberOfLines: 1 }}>{user().name}</Text>
              <Text style={{ fontSize: 13, color: color.secondary }}>{messageTime(user().timestamp)}</Text>
            </View>
            <Text style={{ fontSize: 13, color: color.secondary }}>赞了我</Text>
          </Button>}
      </List>}
    <LibraryFooter list={list} centerEmpty refreshEmpty={refresh} empty="暂无点赞记录" />
  </View>;
}
