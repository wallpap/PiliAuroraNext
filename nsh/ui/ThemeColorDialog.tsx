import { Canvas, computed, keyboardFrame, Overlay, safeArea, Scroll, signal, Text, View, windowSize } from "nsh";
import { Input, Slider } from "nsh/base";
import { Action, showScrollbars } from "./Controls";
import { HomeIcon } from "./HomeIcon";
import { color, presetPalette } from "./Theme";

type Hsv = { hue: number; saturation: number; value: number };
const hexPattern = /^#?([0-9a-fA-F]{6})$/;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const format = (rgb: number) => "#" + (rgb & 0xffffff).toString(16).padStart(6, "0").toUpperCase();

function toHsv(rgb: number, previousHue = 0): Hsv {
  const red = (rgb >> 16) & 255;
  const green = (rgb >> 8) & 255;
  const blue = rgb & 255;
  const max = Math.max(red, green, blue);
  const delta = max - Math.min(red, green, blue);
  if (!delta) return { hue: previousHue, saturation: 0, value: max / 255 };
  const sector = max === red ? (green - blue) / delta
    : max === green ? 2 + (blue - red) / delta : 4 + (red - green) / delta;
  return { hue: (360 + 60 * sector) % 360, saturation: delta / max, value: max / 255 };
}

function toArgb({ hue, saturation, value }: Hsv) {
  const channel = (offset: number) => {
    const sector = (offset + hue / 60) % 6;
    const intensity = clamp(Math.min(sector, 4 - sector));
    return Math.round(255 * value * (1 - saturation * intensity));
  };
  return 0xff000000 + channel(5) * 65536 + channel(3) * 256 + channel(1);
}

function SaturationValue(props: { draft: Hsv; height: number; busy: boolean; pick: (value: Hsv) => void }) {
  let width = 1;
  const point = (x: number, y: number) => props.pick({ ...props.draft, saturation: clamp(x / width), value: clamp(1 - y / props.height) });
  const move = (dx: number, dy: number) => props.pick({ ...props.draft,
    saturation: clamp(props.draft.saturation + dx), value: clamp(props.draft.value + dy) });
  return <View role="button" accessibilityLabel="饱和度与明度调色盘" focusable={!props.busy}
    accessibilityDescription={"饱和度 " + Math.round(props.draft.saturation * 100) + "%，明度 " + Math.round(props.draft.value * 100) + "%"}
    style={{ height: props.height, borderRadius: 12 }} focusVisibleStyle={{ borderWidth: 2, borderColor: color.accent }}
    onLayout={({ bounds }) => { width = Math.max(1, bounds.size.width); }}
    onPress={({ position }) => point(position.x, position.y)}
    onStartShouldSetResponder={() => !props.busy}
    onResponderGrant={e => { point(e.locationX, e.locationY); return true; }}
    onResponderMove={e => point(e.locationX, e.locationY)} onResponderTerminationRequest={() => false}
    captureKeys={["left", "right", "up", "down"]} onKeyDown={({ key }) => {
      if (key === "ArrowLeft") move(-0.05, 0);
      if (key === "ArrowRight") move(0.05, 0);
      if (key === "ArrowUp") move(0, 0.05);
      if (key === "ArrowDown") move(0, -0.05);
    }}>
    <Canvas accessible={false} style={{ flex: 1, pointerEvents: "none" }} draw={(cx, { width, height }) => {
      if (!width || !height) return;
      const tint = cx.createLinearGradient(0, 0, width, 0);
      tint.addColorStop(0, "#ffffff");
      tint.addColorStop(1, format(toArgb({ hue: props.draft.hue, saturation: 1, value: 1 })));
      const shade = cx.createLinearGradient(0, 0, 0, height);
      shade.addColorStop(0, "#00000000");
      shade.addColorStop(1, "#000000");
      cx.beginPath();
      cx.roundRect(0, 0, width, height, 12);
      cx.fillStyle = tint;
      cx.fill();
      cx.fillStyle = shade;
      cx.fill();
      cx.strokeStyle = color.divider;
      cx.stroke();
    }} />
    <View style={{ position: "absolute", pointerEvents: "none", left: `${props.draft.saturation * 100}%`, top: `${(1 - props.draft.value) * 100}%`,
      marginTop: -9, marginLeft: -9, width: 18, height: 18, borderWidth: 1, borderRadius: 9, borderColor: "#000000" }}>
      <View style={{ flex: 1, borderRadius: 8, borderWidth: 2, borderColor: "#ffffff" }} />
    </View>
  </View>;
}

function ThemePreview(props: { seed: number; dark: boolean }) {
  const palette = computed(() => presetPalette(props.seed, props.dark));
  const destinations = [["home", "首页"], ["dynamics", "动态"], ["mine", "我的"]] as const;
  return <View accessibilityElementsHidden style={{ backgroundColor: palette().surface, borderWidth: 1,
    borderColor: palette().outlineVariant, borderRadius: 12, overflow: "hidden", pointerEvents: "none" }}>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center", paddingHorizontal: 12, paddingVertical: 8 }}>
      <Text style={{ color: palette().onSecondaryContainer, backgroundColor: palette().secondaryContainer,
        paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}>推荐</Text>
      <Text style={{ color: palette().primary, paddingHorizontal: 6 }}>热门</Text>
      <Text style={{ color: palette().onPrimary, backgroundColor: palette().primary,
        paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20 }}>▶ 播放</Text>
    </View>
    <View style={{ flexDirection: "row", backgroundColor: palette().surfaceContainer, height: 64 }}>
      {destinations.map(([name, label]) => <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 3 }}>
        <View style={{ paddingHorizontal: 16, paddingVertical: 3, borderRadius: 16,
          backgroundColor: name === "home" ? palette().secondaryContainer : "transparent" }}>
          <HomeIcon name={name} stroke={name === "home" ? palette().onSecondaryContainer : palette().onSurfaceVariant} />
        </View>
        <Text style={{ fontSize: 12, color: palette().onSurface }}>{label}</Text>
      </View>)}
    </View>
  </View>;
}

export function ThemeColorDialog(props: {
  seed: number; busy: boolean; error: string; cancel: () => void; apply: (argb: number) => void;
}) {
  const compact = () => windowSize().width < 440;
  const draft = signal(toHsv(props.seed));
  const argb = computed(() => toArgb(draft()));
  const input = signal(format(props.seed));
  const valid = () => hexPattern.test(input().trim());
  const preview = signal<boolean | undefined>();
  const dark = () => preview() ?? color.isDark;
  const edit = (text: string) => {
    if (props.busy) return;
    input.set(text);
    const digits = hexPattern.exec(text.trim())?.[1];
    if (digits) draft.set(toHsv(parseInt(digits, 16), draft().hue));
  };
  const pick = (hsv: Hsv) => {
    if (props.busy) return;
    draft.set(hsv);
    input.set(format(toArgb(hsv)));
  };
  return <Overlay onCancel={props.cancel} style={{ left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center",
    backgroundColor: "#00000066", paddingHorizontal: 16, paddingTop: safeArea().top + 8,
    paddingBottom: Math.max(safeArea().bottom, keyboardFrame().height) + 8 }}>
    <View style={{ width: "100%", maxWidth: 400, maxHeight: "100%", minHeight: 0, borderRadius: 28,
      paddingHorizontal: compact() ? 16 : 24, paddingVertical: 14, gap: 8, backgroundColor: color.surfaceContainerHigh }}>
      <Scroll scrollbar={showScrollbars} style={{ minHeight: 0, flexShrink: 1 }} contentStyle={{ gap: compact() ? 10 : 12 }}>
        <Text style={{ fontSize: 20, color: color.text, paddingBottom: 4 }}>自定义主题色</Text>
        <SaturationValue draft={draft()} busy={props.busy} height={compact() ? 120 : 144} pick={pick} />
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text style={{ color: color.text }}>色相</Text>
          <View style={{ flex: 1, justifyContent: "center" }}>
            <Canvas accessible={false} style={{ position: "absolute", left: 14, right: 14, height: 8, pointerEvents: "none" }}
              draw={(cx, { width }) => {
                const rainbow = cx.createLinearGradient(0, 0, width, 0);
                for (let i = 0; i <= 6; ++i) rainbow.addColorStop(i / 6, format(toArgb({ hue: i * 60, saturation: 1, value: 1 })));
                cx.beginPath();
                cx.roundRect(0, 0, width, 8, 4);
                cx.fillStyle = rainbow;
                cx.fill();
              }} />
            <Slider accessibilityLabel="色相" min={0} max={360} value={draft().hue} disabled={props.busy}
              trackStyle={{ height: 36, paddingHorizontal: 14, justifyContent: "center" }}
              thumbStyle={{ width: 18, height: 18, borderRadius: 9, backgroundColor: color.accent }}
              onChange={({ value }) => { if (typeof value === "number") pick({ ...draft(), hue: value }); }} />
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
          <Text style={{ color: color.text }}>色值</Text>
          <Input accessibilityLabel="色值" value={input()} disabled={props.busy} returnKeyType="done"
            onChange={({ value }) => edit(value)} style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 8,
              paddingHorizontal: 10, borderWidth: 1, color: color.text, borderColor: valid() ? color.outline : color.error }} />
          <View style={{ width: 40, height: 40, borderRadius: 8, backgroundColor: format(argb()), borderWidth: 1, borderColor: color.outline }} />
        </View>
        {!valid() && <Text style={{ color: color.error, fontSize: 12 }}>请输入六位十六进制色值</Text>}
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <Text style={{ flex: 1, color: color.text }}>预览</Text>
          <Action compact label="浅色" primary={!dark()} selected={!dark()} run={() => preview.set(false)} />
          <Action compact label="深色" primary={dark()} selected={dark()} run={() => preview.set(true)} />
        </View>
        <ThemePreview seed={argb()} dark={dark()} />
      </Scroll>
      {!!props.error && <Text style={{ color: color.error, fontSize: 13 }}>{props.error}</Text>}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Action quiet="accent" label="取消" disabled={props.busy} run={props.cancel} />
        <Action primary label={props.busy ? "正在应用…" : "应用"} disabled={props.busy || !valid()} run={() => props.apply(argb())} />
      </View>
    </View>
  </Overlay>;
}
