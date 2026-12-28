import { computed, List, signal, Text, untracked, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, Loading } from "./Controls";
import { listViewport } from "./FilteredList";
import { repeatLabels, type PlaybackOrder } from "./PlaybackOrder";
import { PlaybackSheet } from "./PlaybackSheet";

export function PlaylistPanel(props: { order: PlaybackOrder; side: boolean; close: () => void }) {
  const order = props.order;
  const queue = order.currentQueue()!;
  const active = computed(order.currentIndex);
  const position = { firstVisible: Math.max(0, active() - 1) };
  const loading = signal(false);
  const more = async () => {
    if (loading() || !queue.current() || !queue.hasMore()) return;
    loading.set(true);
    try { await queue.load(); }
    finally { loading.set(false); }
  };
  const viewport = listViewport({
    position: () => position, items: queue.videos,
    prefetch() {
      if (!loading() && queue.current() && queue.hasMore() && !queue.error?.()) untracked(() => void more());
    },
  });
  return <PlaybackSheet name="playlist" title={queue.title} dismiss="关闭播放列表" side={props.side}
    height={70 + queue.videos().length * 62 + (queue.hasMore() ? 48 : 0)} close={props.close}>
    <List {...viewport} each={queue.videos()} keyExtractor={(item) => item.bvid} estimatedItemSize={62}
      style={{ flex: 1, minHeight: 0 }}>
      {(item, index) => {
        const selected = () => active() === index();
        return <Button accessibilityLabel={"播放第 " + (index() + 1) + " 条 " + item().title} selected={selected()}
          onPress={() => { order.choose(queue, item().bvid); props.close(); }}
          style={{ flexDirection: "row", height: 62, alignItems: "center", gap: 8, paddingHorizontal: 8,
            borderRadius: 12, backgroundColor: selected() ? color.primary + "18" : "transparent" }}
          hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
          <Text style={{ color: selected() ? color.accent : color.secondary, fontSize: 13, minWidth: 28 }}>
            {String(index() + 1)}
          </Text>
          <Text style={{ flex: 1, color: selected() ? color.accent : color.text, fontSize: 14, numberOfLines: 2 }}>
            {item().title}
          </Text>
        </Button>;
      }}
    </List>
    {loading() ? <Loading label="加载中…" />
      : queue.hasMore() && !!queue.error?.() && <Action quiet label="加载失败，重试" run={() => void more()} />}
  </PlaybackSheet>;
}

export function PlaybackOrderMenu(props: {
  value: number; disabled?: boolean; queue?: boolean; change: (index: number) => void;
}) {
  return <View style={{ gap: 4 }}>
    <Text style={{ color: color.text, fontSize: 15 }}>播放顺序</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      <Each of={repeatLabels}>
        {(label, index) => <Action label={label()} compact primary={index() === props.value}
          selected={index() === props.value} disabled={props.disabled} run={() => props.change(index())} />}
      </Each>
    </View>
    {props.value === 4 && <Text style={{ color: color.secondary, fontSize: 12 }}>
      {props.queue ? "按当前列表顺序连播，播完最后一条后停止。" : "分集和合集播完后，继续播放相关推荐。番剧和离线视频除外。"}
    </Text>}
  </View>;
}
