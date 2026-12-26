import { signal, Text, View } from "nsh";
import { Action, color, Loading } from "./Controls";
import type { PlaybackMetadata } from "./PlaybackMetadata";
import { MediaSlider } from "./PlayerControls";
import { subtitleDefaults, type PlayerSettings, type SubtitleStyle } from "./PlayerSettings";

const directions = [[1, 0], [-1, 0], [0, 1], [0, -1],
  [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707]];

export function subtitleStyle(value: SubtitleStyle = subtitleDefaults, fullscreen: boolean,
  controls: boolean, viewport: { width: number; height: number }, preview?: number) {
  const fontSize = 16 * (fullscreen ? value.subtitleFontScaleFS : value.subtitleFontScale);
  const lineHeight = fontSize * 1.5;
  const inset = Math.min(value.subtitlePaddingH, viewport.width / 4);
  const toolbar = controls ? (fullscreen ? 100 : 78) : 0;
  const bottom = Math.max(0, Math.min(preview ?? Math.max(toolbar, value.subtitlePaddingB), viewport.height - lineHeight));
  const alpha = Math.round(value.subtitleBgOpacity * 255).toString(16).padStart(2, "0");
  // NSH text supports layered shadows. Approximate a centered outline with half the stroke outside.
  const radius = value.subtitleBgOpacity === 0 ? value.subtitleStrokeWidth / 2 : 0;
  return {
    bottom, left: inset, right: inset, fontSize, lineHeight,
    numberOfLines: Math.max(1, Math.min(4, Math.floor((viewport.height - bottom) / lineHeight))),
    fontWeight: (value.subtitleFontWeight + 1) * 100,
    backgroundColor: "#000000" + alpha,
    textShadow: radius ? directions.map(([x, y]) => ({ x: x * radius, y: y * radius, color: "#000000" })) : [],
  };
}

type SubtitleOptionsProps = {
  value: SubtitleStyle;
  disabled?: boolean;
  change: (patch: Partial<SubtitleStyle>) => void;
};

export function SubtitleSettings(props: SubtitleOptionsProps) {
  const fullscreen = signal(false);
  const viewport = signal({ width: 280, height: 144 });
  return <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 6 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Text style={{ flex: 1, fontSize: 15, color: color.text }}>字幕样式</Text>
      <Action compact label="普通" accessibilityLabel="普通字幕预览" selected={!fullscreen()}
        primary={!fullscreen()} run={() => fullscreen.set(false)} />
      <Action compact label="全屏" accessibilityLabel="全屏字幕预览" selected={fullscreen()}
        primary={fullscreen()} run={() => fullscreen.set(true)} />
    </View>
    <View style={{ height: 144, borderRadius: 8, overflow: "hidden", backgroundColor: "#526573" }}
      onLayout={({ bounds }) => viewport.set(bounds.size)}>
      <Text testID="subtitle-preview" style={{ position: "absolute", color: "#ffffff", textAlign: "center",
        ...subtitleStyle(props.value, fullscreen(), false, viewport()) }}>字幕预览</Text>
    </View>
    <SubtitleOptions {...props} />
  </View>;
}

function SubtitleOptions(props: SubtitleOptionsProps) {
  function Scale(p: { name: keyof SubtitleStyle; label: string; min?: number; max: number; scale?: number; unit?: string }) {
    const scale = p.scale ?? 1;
    const value = () => Math.round(props.value[p.name] * scale);
    const format = (n: number) => {
      if (p.name === "subtitleFontWeight") return String((n + 1) * 100);
      return String(p.unit === "%" ? n : n / scale) + (p.unit ?? "");
    };
    return <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44 }}>
      <Text style={{ color: color.text, fontSize: 14, width: 76 }}>{p.label}</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <MediaSlider label={p.label} value={value()} min={p.min} max={p.max} format={format}
          disabled={props.disabled} commit={(n) => props.change({ [p.name]: n / scale })} />
      </View>
      <Text style={{ color: color.secondary, fontSize: 13, width: 48, textAlign: "right" }}>{format(value())}</Text>
    </View>;
  }
  return <View>
    <Scale name="subtitleFontScale" label="字幕大小" scale={100} min={50} max={250} unit="%" />
    <Scale name="subtitleFontScaleFS" label="全屏大小" scale={100} min={50} max={250} unit="%" />
    <Scale name="subtitleFontWeight" label="字幕字重" max={8} />
    <Scale name="subtitleBgOpacity" label="背景浓度" scale={100} max={100} unit="%" />
    {props.value.subtitleBgOpacity === 0 &&
      <Scale name="subtitleStrokeWidth" label="描边宽度" scale={10} max={50} />}
    <Scale name="subtitlePaddingH" label="左右边距" max={100} />
    <Scale name="subtitlePaddingB" label="底部距离" max={200} />
    <Action quiet label="恢复默认字幕样式" disabled={props.disabled} run={() => props.change(subtitleDefaults)} />
  </View>;
}

export function SubtitleMenu(props: { metadata: PlaybackMetadata; settings?: PlayerSettings; close: () => void }) {
  const session = props.metadata;
  const expanded = signal(false);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, color: color.text, fontSize: 16, fontWeight: "600" }}>字幕</Text>
        {props.settings && <Action quiet label="样式" accessibilityLabel="字幕样式" selected={expanded()}
          run={() => expanded.set(!expanded())} />}
        <Action quiet label="收起" accessibilityLabel="收起字幕" run={props.close} />
      </View>
      {expanded() && props.settings && <SubtitleOptions value={props.settings.controls()} change={props.settings.change} />}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Action label="关闭字幕" run={session.off} selected={!session.active()} primary={!session.active()} />
        <Each of={session.data()?.tracks ?? []} key={(track) => track.token}>
          {(item) => {
            const selected = () => session.active()?.token === item().token;
            return <Action label={item().label + (item().ai ? "（AI）" : "")}
              primary={selected()} selected={selected()} disabled={session.loading() || session.pending() === item().token}
              run={() => void session.choose(item())} />;
          }}
        </Each>
      </View>
      {(session.loading() || session.pending() !== undefined) && <Loading label="正在加载字幕…" />}
      {!!session.error() && <View style={{ gap: 4, alignItems: "flex-start" }}>
        <Text style={{ color: color.secondary }}>{session.error()}</Text>
        <Action label="刷新字幕列表" run={() => void session.refresh()} />
      </View>}
      {session.data() && !session.loading() && !session.error() && !session.data()?.tracks?.length &&
        <Text style={{ color: color.secondary }}>当前视频暂无字幕</Text>}
    </View>
  );
}
