import { List, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color, Surface } from "./Paint";

const categories = [
  { id: 0, title: "全站" }, { id: 1005, title: "动画" }, { id: 1003, title: "音乐" },
  { id: 1004, title: "舞蹈" }, { id: 1008, title: "游戏" }, { id: 1010, title: "知识" },
  { id: 1012, title: "科技" }, { id: 1018, title: "运动" }, { id: 1013, title: "汽车" },
  { id: 1020, title: "美食" }, { id: 1024, title: "动物" }, { id: 1007, title: "鬼畜" },
  { id: 1014, title: "时尚" }, { id: 1002, title: "娱乐" }, { id: 1001, title: "影视" },
];

export const rankingRailWidth = 76;

export function RankingTabs(props: { rail: boolean; selected: number; select: (id: number) => void }) {
  // Restore the selected category when returning from a video or changing orientation.
  const start = Math.max(0, categories.findIndex((item) => item.id === props.selected) - 2);
  return (
    <List each={categories} horizontal={!props.rail} keyExtractor={(item) => String(item.id)}
      initialScrollIndex={start} estimatedItemSize={props.rail ? 48 : 56}
      style={props.rail ? { width: rankingRailWidth, backgroundColor: color.surface } : { height: 48 }}
      contentStyle={{ paddingHorizontal: 6, paddingVertical: 2 }}>
      {(item) => (
        <Button accessibilityLabel={item().title} selected={props.selected === item().id}
          onPress={() => props.select(item().id)}
          style={{ height: props.rail ? 48 : 44, width: props.rail ? 64 : 56, justifyContent: "center",
            borderRadius: 16, borderWidth: 2, borderColor: "transparent" }}
          hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ borderColor: color.accent }}>
          <View style={{ height: 34, alignItems: "center", justifyContent: "center" }}>
            {props.selected === item().id && <Surface kind="selection" />}
            <Text style={{ fontSize: 14, fontWeight: props.selected === item().id ? "600" : "400",
              color: props.selected === item().id ? color.accent : color.secondary }}>{item().title}</Text>
          </View>
        </Button>
      )}
    </List>
  );
}
