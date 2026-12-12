import { cleanup, host, signal, Text, View } from "nsh";
import { Action, color } from "./Controls";
import { PendingAuthors } from "./Discovery";
import { createDiscoveryList, type AuthorChecks, type DiscoveryVideo } from "./DiscoveryList";
import { VideoRow } from "./VideoRow";

export function RelatedVideos(props: { bvid: string; checks: AuthorChecks; open: (bvid: string) => void }) {
  const { items, error, loading, load, dispose } = createDiscoveryList(props.checks);
  const visible = signal(6);
  cleanup(dispose);
  void load(async () => ({
    items: await host.call<DiscoveryVideo[]>("vod.query", { action: "related", bvid: props.bvid }),
    hasMore: false,
  }));

  return (
    <View style={{ width: "100%", gap: 8 }}>
      <Each of={items().slice(0, visible())} key={(item) => item.bvid}>
        {(item) => <>{item().checkAuthors !== undefined ? <PendingAuthors height={101} />
          : <VideoRow video={item()} open={() => props.open(item().bvid)} />}</>}
      </Each>
      {!!error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {error() ? <Action label="重试" run={() => void load()} />
        : loading() ? <Text style={{ color: color.secondary }}>正在加载相关推荐…</Text>
        : !items().length ? <Text style={{ color: color.secondary }}>暂无相关推荐</Text>
        : visible() < items().length && <Action label="查看更多推荐" run={() => visible.set(visible() + 6)} />}
    </View>
  );
}
