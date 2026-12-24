import { Text, View } from "nsh";
import { Action, color } from "./Controls";
import { repeatLabels } from "./PlaybackOrder";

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
