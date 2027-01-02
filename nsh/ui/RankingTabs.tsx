import { Image, List, type ListRef, reduceMotion, Text, View } from "nsh";
import { Button } from "nsh/base";
import { rankKey, type RankCategory, type RankedSeason } from "./DiscoverySession";
import { color, showScrollbars } from "./Controls";
import { RankBadge, VideoStats, videoRowHeight } from "./VideoRow";
import type { Preview } from "./Gallery";

const categories: { id: RankCategory; title: string }[] = [
  { id: 0, title: "全站" }, { id: { seasonType: 1 }, title: "番剧" }, { id: { seasonType: 4 }, title: "国创" },
  { id: 1005, title: "动画" }, { id: 1003, title: "音乐" },
  { id: 1004, title: "舞蹈" }, { id: 1008, title: "游戏" }, { id: 1010, title: "知识" },
  { id: 1012, title: "科技" }, { id: 1018, title: "运动" }, { id: 1013, title: "汽车" },
  { id: 1020, title: "美食" }, { id: 1024, title: "动物" }, { id: 1007, title: "鬼畜" },
  { id: 1014, title: "时尚" }, { id: 1002, title: "娱乐" }, { id: 1001, title: "影视" },
  { id: { seasonType: 3 }, title: "记录" }, { id: { seasonType: 2 }, title: "电影" },
  { id: { seasonType: 5 }, title: "剧集" }, { id: { seasonType: 7 }, title: "综艺" },
];

export const rankingRailWidth = 76;

export function RankingTabs(props: { selected: RankCategory; select: (id: RankCategory) => void }) {
  let list: ListRef | undefined;
  const selected = (id: RankCategory) => rankKey(id) === rankKey(props.selected);
  const center = (animated: boolean) => {
    const index = categories.findIndex(item => selected(item.id));
    if (index >= 0) list?.scrollToIndex({ index, viewPosition: 0.5, animated });
  };
  return (
    <List scrollbar={showScrollbars} testID="ranking-tabs" ref={ref => { list = ref; }} each={categories} keyExtractor={item => item.title}
      onLayout={() => center(false)} estimatedItemSize={48}
      style={{ width: rankingRailWidth }} contentStyle={{ paddingBottom: 105 }}>
      {(item) => (
        <Button accessibilityLabel={item().title === "番剧" || item().title === "影视" ? item().title + "榜" : item().title}
          selected={selected(item().id)} onPress={() => { props.select(item().id); center(!reduceMotion()); }}
          style={{ height: 48, width: rankingRailWidth, justifyContent: "center" }}
          hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
          <View style={{ alignItems: "center", justifyContent: "center" }}>
            <Text style={{ fontSize: 14, fontWeight: selected(item().id) ? "600" : "400",
              color: selected(item().id) ? color.accent : color.secondary }}>{item().title}</Text>
          </View>
          {selected(item().id) && <View style={{ position: "absolute", right: 0, top: 0,
            width: 3, height: 48, backgroundColor: color.accent }} />}
        </Button>
      )}
    </List>
  );
}

export function SeasonRankRow(props: {
  item: RankedSeason; width: number; open: (address: string) => void; preview: Preview;
}) {
  const preview = () => {
    const cover = props.item.cover;
    if (cover) props.preview([cover], 0);
  };
  const description = () => [props.item.status,
    props.item.views != null && props.item.views + " 次播放",
    props.item.follow != null && props.item.follow + " 人关注"].filter(Boolean).join("，");
  return <View role="button" focusable testID={"rank-season-" + props.item.id}
    accessibilityLabel={"第 " + props.item.position + " 名 " + props.item.title} accessibilityDescription={description()}
    onPress={() => props.open(props.item.id)} onLongPress={preview} onContextMenu={preview}
    hoverStyle={{ backgroundColor: color.surface }} activeStyle={{ opacity: 0.75 }}
    focusVisibleStyle={{ backgroundColor: color.divider }}
    style={{ height: videoRowHeight, paddingVertical: 5, minWidth: 0, flexDirection: "row", gap: 10 }}>
    <View style={{ width: 75, height: 100, borderRadius: 6, overflow: "hidden", backgroundColor: color.divider }}>
      {props.item.cover && <Image src={props.item.cover} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
      <RankBadge rank={props.item.position} />
    </View>
    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
      <Text style={{ flex: 1, color: color.text, fontSize: 14, lineHeight: 20, numberOfLines: 3 }}>{props.item.title}</Text>
      {!!props.item.status && <Text style={{ color: color.outline, fontSize: 12, lineHeight: 14, numberOfLines: 1 }}>
        {props.item.status}
      </Text>}
      <VideoStats views={props.item.views} follow={props.item.follow} small={props.width < 225} />
    </View>
  </View>;
}
