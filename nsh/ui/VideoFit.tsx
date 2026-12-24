import { Text, View } from "nsh";
import { Action, color } from "./Controls";

// The order is Flutter's VideoFitType.index, including the two aspect overrides.
export const fitLabels = ["拉伸", "自动", "裁剪", "等宽", "等高", "原始", "限制", "4:3", "16:9"];

export function initialFit(mode: number, width: number, height: number) {
  // Never implicitly stretch vertical uploads. A manual choice on this part still wins.
  return height > width && (mode === 0 || mode === 7 || mode === 8) ? 1 : mode;
}

// Ratios are relative to the viewport, not the previous image. Only the
// decoder picture changes: controls, subtitles and danmaku keep their bounds.
export function pictureBounds(mode: number, width: number, height: number, viewWidth: number, viewHeight: number, zoom = 1) {
  if (![width, height, viewWidth, viewHeight].every((n) => Number.isFinite(n) && n > 0)) return;
  if (mode === 0) {
    width = viewWidth;
    height = viewHeight;
  }
  if (mode === 7 || mode === 8) width = height * (mode === 7 ? 4 / 3 : 16 / 9);
  const x = viewWidth / width, y = viewHeight / height;
  let scale = Math.min(x, y);
  switch (mode) {
    case 2: scale = Math.max(x, y); break;
    case 3: scale = x; break;
    case 4: scale = y; break;
    case 5: scale = 1; break;
    case 6: scale = Math.min(1, scale); break;
  }
  // Bound extreme metadata before requesting a native surface allocation.
  scale = Math.min(scale * zoom, 8192 / Math.max(width, height), 16 * Math.min(x, y));
  return { width: scale / x, height: scale / y };
}

export function VideoFitMenu(props: { value: number; change: (mode: number) => void; disabled?: boolean }) {
  return <View style={{ gap: 4 }}>
    <Text style={{ color: color.text, fontSize: 15 }}>画面比例</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      <Each of={fitLabels}>
        {(label, index) => <Action label={label()} selected={props.value === index()} compact
          primary={props.value === index()} disabled={props.disabled} run={() => props.change(index())} />}
      </Each>
    </View>
  </View>;
}
