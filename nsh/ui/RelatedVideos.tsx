import { cleanup, host, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, Loading } from "./Controls";
import { PendingAuthors } from "./Discovery";
import { createDiscoveryList, type AuthorChecks, type DiscoveryVideo } from "./DiscoveryList";
import { Cover, description as videoDescription, VideoStats } from "./VideoRow";

function RelatedCard(props: { video: DiscoveryVideo; open: () => void }) {
  return (
    <Button testID={`vod-card-${props.video.bvid}`} accessibilityLabel={props.video.title}
      accessibilityDescription={videoDescription(props.video)} onPress={props.open}
      style={{ minWidth: 0, height: 101, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 10 }}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
      activeStyle={{ opacity: 0.75 }}>
      <Cover video={props.video} related />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={{ color: color.text, numberOfLines: 2, fontSize: 14, lineHeight: 19, fontWeight: "600" }}>
          {props.video.title}
        </Text>
        {!!props.video.author && <View style={{ flexDirection: "row", gap: 5, alignItems: "center" }}>
          <Text style={{ color: color.secondary, borderWidth: 1, borderColor: color.secondary,
            borderRadius: 3, paddingHorizontal: 2, fontSize: 10, lineHeight: 12 }}>UP</Text>
          <Text style={{ flex: 1, minWidth: 0, color: color.secondary, numberOfLines: 1, fontSize: 12 }}>
            {props.video.author}
          </Text>
        </View>}
        <VideoStats views={props.video.views} danmaku={props.video.danmaku} />
      </View>
    </Button>
  );
}

export const relatedVideos = (bvid: string) =>
  host.call<DiscoveryVideo[]>("vod.query", { action: "related", bvid });

export function RelatedVideos(props: { bvid: string; checks: AuthorChecks; open: (bvid: string) => void }) {
  const { items, error, loading, load, dispose } = createDiscoveryList(props.checks);
  const visible = signal(6);
  cleanup(dispose);
  void load(async () => ({
    items: await relatedVideos(props.bvid),
    hasMore: false,
  }));

  return (
    <View style={{ width: "100%", gap: 8 }}>
      <Text style={{ color: color.text, fontSize: 15, fontWeight: "600" }}>相关推荐</Text>
      <Each of={items().slice(0, visible())} key={(item) => item.bvid}>
        {(item) => <>{item().checkAuthors !== undefined ? <PendingAuthors height={101} />
          : <RelatedCard video={item()} open={() => props.open(item().bvid)} />}</>}
      </Each>
      {!!error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {error() ? <Action label="重试" run={() => void load()} />
        : loading() ? <Loading label="正在加载相关推荐…" />
        : !items().length ? <Text style={{ color: color.secondary }}>暂无相关推荐</Text>
        : visible() < items().length && <Action label="查看更多推荐" run={() => visible.set(visible() + 6)} />}
    </View>
  );
}
