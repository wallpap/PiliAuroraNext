import { cancelTabSwipe } from "./TabSwipe";
import { Canvas, Image, Path2D, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, showScrollbars } from "./Controls";
import type { Intro } from "./VideoIntro";
import { compactCount, VideoStats, type Video } from "./VideoRow";

export type SeasonInfo = {
  id: string; kind: number; status?: string; area?: string; published?: string;
  original?: string; alias?: string; styles?: string[]; score?: number | null; ratings?: number | null;
  editions?: { id: string; title: string }[];
};

function Rating(props: { score: number; ratings?: number | null }) {
  return <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
    <Text style={{ color: "#ffca73", fontSize: 18, fontWeight: "700" }}>{props.score.toFixed(1)}</Text>
    <Canvas accessible={false} style={{ width: 74, height: 14 }} draw={(cx) => {
      const star = new Path2D("M7 0 L9 4.6 L14 5 L10 8.5 L11.3 14 L7 11 L2.7 14 L4 8.5 L0 5 L5 4.6 Z");
      for (let i = 0; i < 5; i++) {
        cx.save();
        cx.translate(15 * i, 0);
        cx.fillStyle = color.divider;
        cx.fill(star);
        cx.beginPath();
        cx.rect(0, 0, Math.max(0, Math.min(1, props.score / 2 - i)) * 14, 14);
        cx.clip();
        cx.fillStyle = "#ffca73";
        cx.fill(star);
        cx.restore();
      }
    }} />
    {props.ratings != null && <Text style={{ color: color.secondary, fontSize: 12 }}>{compactCount(props.ratings)}人</Text>}
  </View>;
}

export function SeasonIntro(props: {
  video: Video; season: SeasonInfo; intro?: Intro; description: string;
}) {
  const expanded = signal(false);
  const info = () => props.season;
  const meta = () => [info().area, info().published].filter(Boolean).join("  ·  ");
  const extra = () => !!(props.description || info().original || info().alias || info().styles?.length);
  return <View style={{ gap: 10 }}>
    <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
      {props.video.cover && <Image src={props.video.cover} style={{ width: 88, height: 118, borderRadius: 10 }} />}
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <Text style={{ fontSize: 18, fontWeight: "600", lineHeight: 24, color: color.text }}>{props.video.title}</Text>
        {!!info().status && <Text style={{ color: color.accent, fontSize: 13 }}>{info().status}</Text>}
        {!!meta() && <Text style={{ color: color.secondary, fontSize: 12 }}>{meta()}</Text>}
        <VideoStats views={props.intro?.views} danmaku={props.intro?.danmaku} />
        {info().score != null && <Rating score={info().score!} ratings={info().ratings} />}
      </View>
    </View>
    {extra() && <Button accessibilityLabel={expanded() ? "收起剧集简介" : "展开剧集简介"}
      expanded={expanded()} onPress={() => expanded.set(!expanded())}
      style={{ padding: 12, minHeight: 44, gap: 8, borderRadius: 12, backgroundColor: color.surface }}
      focusVisibleStyle={{ backgroundColor: color.divider }} activeStyle={{ opacity: 0.75 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, minWidth: 0, color: color.text, fontSize: 14, lineHeight: 21,
          numberOfLines: expanded() ? undefined : 2 }}>{props.description || "剧集资料"}</Text>
        <Text style={{ color: color.accent, fontSize: 13 }}>{expanded() ? "收起" : "展开"}</Text>
      </View>
      {expanded() && <>
        {!!info().original && <Text style={{ color: color.secondary, fontSize: 13 }}>原名  {info().original}</Text>}
        {!!info().alias && <Text style={{ color: color.secondary, fontSize: 13 }}>别名  {info().alias}</Text>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Each of={info().styles ?? []}>{(style) => <Text style={{ fontSize: 12, color: color.accent,
            backgroundColor: color.divider, borderRadius: 12, paddingHorizontal: 9, lineHeight: 24 }}>{style()}</Text>}</Each>
        </View>
      </>}
    </Button>}
  </View>;
}

export function SeasonTabs(props: { season: SeasonInfo; open: (address: string) => void }) {
  return <Scroll scrollbar={showScrollbars} onTouchStartCapture={cancelTabSwipe} horizontal style={{ height: 44 }} contentStyle={{ gap: 6 }}>
    <Each of={props.season.editions ?? []}>{(item) => {
      const current = () => item().id === props.season.id;
      return <Action label={item().title} selected={current()} primary={current()}
        run={() => { if (!current()) props.open("ss" + item().id); }} />;
    }}</Each>
  </Scroll>;
}
