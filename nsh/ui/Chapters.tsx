import { Canvas, computed, Image, List, Overlay, Text, View } from "nsh";
import { Button, Switch } from "nsh/base";
import { color, playbackTime } from "./Controls";
import { SwitchArt } from "./Paint";
import { chapterAt, type Chapter } from "./PlaybackMetadata";
import { PlayerButton } from "./PlayerControls";

export function ChapterButton(props: { open: () => void; visible: boolean; toggle: () => void; compact: boolean }) {
  return <View role="button" focusable accessibilityLabel="分段信息" accessibilityState={{ selected: props.visible }}
    accessibilityHint="长按切换进度条分段标记" tooltip="分段信息 · 右键切换标记"
    onPress={props.open} onLongPress={props.toggle} onContextMenu={props.toggle}
    style={{ minWidth: 44, height: 44, borderRadius: 16, alignItems: "center", justifyContent: "center",
      borderWidth: 1, borderColor: "transparent", paddingHorizontal: 6 }}
    activeStyle={{ backgroundColor: "#ffffff30" }} hoverStyle={{ backgroundColor: "#ffffff18" }}
    focusVisibleStyle={{ borderColor: color.accent }}>
    {props.compact ? <Text style={{ fontSize: 14, fontWeight: "600", color: props.visible ? color.text : color.secondary }}>
      分段信息
    </Text> : <Canvas accessible={false} style={{ width: 24, height: 24, pointerEvents: "none" }} draw={(cx) => {
      cx.strokeStyle = props.visible ? color.text : color.secondary;
      cx.lineWidth = 1.8;
      cx.beginPath();
      cx.roundRect(2, 5, 20, 14, 2);
      for (const x of [8, 16]) {
        cx.moveTo(x, 5);
        cx.lineTo(x, 19);
      }
      if (!props.visible) {
        cx.moveTo(3, 2);
        cx.lineTo(21, 22);
      }
      cx.stroke();
    }} />}
  </View>;
}

export function ChapterPanel(props: {
  chapters: Chapter[]; position: number; visible: boolean; side: boolean;
  toggle: () => void; seek: (time: number) => void; close: () => void;
}) {
  const active = computed(() => chapterAt(props.chapters, props.position));
  const initial = Math.max(0, active() - 1);
  return <Overlay onCancel={props.close} style={{ left: 0, right: 0, top: 0, bottom: 0,
    alignItems: props.side ? "flex-end" : "center", justifyContent: props.side ? "center" : "flex-end",
    paddingTop: "calc(env(safe-area-inset-top) + 10px)", paddingRight: "env(safe-area-inset-right)",
    paddingLeft: "env(safe-area-inset-left)", backgroundColor: "#05060a77" }}>
    <Button testID="chapter-backdrop" accessible={false} focusable={false} onPress={props.close}
      style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />
    <View testID="chapter-panel" style={{ width: "100%", maxWidth: props.side ? 360 : 480,
      height: Math.min(560, 66 + props.chapters.length * 82), maxHeight: props.side ? "100%" : "72%",
      minHeight: 0, backgroundColor: color.surface, paddingHorizontal: 10,
      paddingBottom: "calc(env(safe-area-inset-bottom) + 8px)", borderTopLeftRadius: 20,
      borderTopRightRadius: props.side ? 0 : 20, borderBottomLeftRadius: props.side ? 20 : 0 }}>
      <View style={{ flexDirection: "row", height: 54, alignItems: "center", gap: 6, paddingLeft: 6,
        borderBottomWidth: 1, borderBottomColor: color.divider }}>
        <Text style={{ flex: 1, color: color.text, fontSize: 16, fontWeight: "600" }}>分段信息</Text>
        <Switch checked={props.visible} onChange={props.toggle} accessibilityLabel="进度条分段标记"
          trackStyle={{ display: "none" }} style={{ minHeight: 44, flexDirection: "row", gap: 6, alignItems: "center" }}>
          <Text style={{ color: color.secondary, fontSize: 13 }}>标记</Text>
          <SwitchArt checked={props.visible} disabled={false} />
        </Switch>
        <PlayerButton label="关闭分段信息" icon="close" run={props.close} />
      </View>
      <List each={props.chapters} estimatedItemSize={82} keyExtractor={(chapter) => String(chapter.startMs)}
        style={{ flex: 1, minHeight: 0 }} initialScrollIndex={initial}>
        {(item, index) => {
          const selected = () => active() === index();
          const time = () => playbackTime(item().startMs) + " – " + playbackTime(item().endMs);
          return <Button accessibilityLabel={"跳转到分段 " + item().title} accessibilityHint={time()}
            selected={selected()} onPress={() => props.seek(item().startMs)}
            style={{ flexDirection: "row", height: 82, gap: 10, paddingHorizontal: 6, alignItems: "center",
              borderRadius: 12, borderWidth: 1, borderColor: "transparent" }}
            hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ borderColor: color.accent }}
            activeStyle={{ backgroundColor: color.background }}>
            {item().cover ? <Image src={item().cover!} style={{ width: 100, height: 58, borderRadius: 8,
              backgroundColor: color.background }} /> : <View style={{ width: 4, height: 36, borderRadius: 2,
                backgroundColor: selected() ? color.accent : color.divider }} />}
            <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
              <Text style={{ numberOfLines: 2, lineHeight: 19, fontSize: 14, fontWeight: selected() ? "600" : "400",
                color: selected() ? color.accent : color.text }}>{item().title}</Text>
              <Text style={{ color: color.secondary, fontSize: 12, fontVariant: ["tabular-nums"], numberOfLines: 1 }}>{time()}</Text>
            </View>
          </Button>;
        }}
      </List>
    </View>
  </Overlay>;
}
