import { cleanup, host, signal, Text, View } from "nsh";
import { Action, color } from "./Controls";
import { VideoRow, type Video } from "./VideoRow";

export function RelatedVideos(props: { bvid: string; open: (bvid: string) => void }) {
  const items = signal<Video[]>([]);
  const busy = signal(false);
  const error = signal("");
  const visible = signal(6);
  let alive = true;
  cleanup(() => { alive = false; });

  const load = async () => {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const result = await host.call<Video[]>("vod.query", { action: "related", bvid: props.bvid });
      if (alive) items.set(result);
    } catch (failure) {
      if (alive) error.set(failure instanceof Error ? failure.message : "读取相关推荐失败");
    } finally {
      if (alive) busy.set(false);
    }
  };
  void load();

  return (
    <View style={{ width: "100%", gap: 8 }}>
      <Each of={items().slice(0, visible())}>
        {(item) => <VideoRow video={item()} open={() => props.open(item().bvid)} />}
      </Each>
      {!!error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {error() ? <Action label="重试" run={() => void load()} />
        : busy() ? <Text style={{ color: color.secondary }}>正在加载相关推荐…</Text>
        : !items().length ? <Text style={{ color: color.secondary }}>暂无相关推荐</Text>
        : visible() < items().length && <Action label="查看更多推荐" run={() => visible.set(visible() + 6)} />}
    </View>
  );
}
