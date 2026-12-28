import { batch, colorScheme, host, setColorScheme, signal } from "nsh";
import { appearance, tonal } from "./Hct";

// lib/services/settings/theme/theme_color_type.dart, in storage order.
export const presets = [
  { label: "默认绿", seed: "#5cb67b" },
  { label: "粉红色", seed: "#ff7299" },
  { label: "红色", seed: "#f44336" },
  { label: "橙色", seed: "#ff9800" },
  { label: "琥珀色", seed: "#ffc107" },
  { label: "黄色", seed: "#ffeb3b" },
  { label: "酸橙色", seed: "#cddc39" },
  { label: "浅绿色", seed: "#8bc34a" },
  { label: "绿色", seed: "#4caf50" },
  { label: "青色", seed: "#009688" },
  { label: "蓝绿色", seed: "#00bcd4" },
  { label: "浅蓝色", seed: "#03a9f4" },
  { label: "蓝色", seed: "#2196f3" },
  { label: "靛蓝色", seed: "#3f51b5" },
  { label: "紫色", seed: "#9c27b0" },
  { label: "深紫色", seed: "#673ab7" },
  { label: "蓝灰色", seed: "#607d8b" },
  { label: "棕色", seed: "#795548" },
  { label: "灰色", seed: "#9e9e9e" },
] as const;

type Tone = (tone: number) => string;

type Tones = { primary: Tone; secondary: Tone; tertiary: Tone; neutral: Tone; variant: Tone; dynamic: boolean };

function buildPalette({ primary, secondary, tertiary, neutral, variant, dynamic }: Tones, dark: boolean) {
  // FlexTones.material3Legacy and CorePalettesExt differ in light on-container tones.
  const surface = neutral(dark ? 10 : 99);
  const low = neutral(dark ? 10 : 96);
  const container = neutral(dark ? 12 : 94);
  const fill = dark ? 80 : 40;
  const onFill = dark ? 20 : 100;
  const onContainer = dark ? 90 : dynamic ? 30 : 10;
  return {
    surface,
    surfaceContainerLowest: neutral(dark ? 4 : 100),
    surfaceContainerLow: low,
    surfaceContainer: container,
    surfaceContainerHigh: neutral(dark ? 17 : 92),
    surfaceContainerHighest: neutral(dark ? 22 : 90),
    surfaceBright: neutral(dark ? 24 : 98),
    surfaceDim: neutral(dark ? 6 : 87),
    primary: primary(fill),
    onPrimary: primary(onFill),
    primaryContainer: primary(dark ? 30 : 90),
    onPrimaryContainer: primary(onContainer),
    secondary: secondary(fill),
    onSecondary: secondary(onFill),
    secondaryContainer: secondary(dark ? 30 : 90),
    onSecondaryContainer: secondary(onContainer),
    onSurface: neutral(dark ? 90 : 10),
    onSurfaceVariant: variant(dark ? 80 : 30),
    outline: variant(dark ? 60 : 50),
    outlineVariant: variant(dark ? 30 : 80),
    error: dark ? "#ffb4ab" : "#ba1a1a",
    onError: dark ? "#690005" : "#ffffff",
    errorContainer: dark ? "#93000a" : "#ffdad6",
    onErrorContainer: dark ? "#ffdad6" : dynamic ? "#93000a" : "#410002",
    inverseSurface: neutral(dark ? 90 : 20),
    onInverseSurface: neutral(dark ? 20 : 95),
    inversePrimary: primary(dark ? 40 : 80),
    tertiary: tertiary(fill),
    onTertiary: tertiary(onFill),
    sheet: surface,
    cardBase: low,
    navBase: container,
  };
}

function scheme(primary: Tone, secondary: Tone, tertiary: Tone, neutral: Tone, variant: Tone, dynamic: boolean) {
  const tones = { primary, secondary, tertiary, neutral, variant, dynamic };
  const dark = buildPalette(tones, true);
  return { light: buildPalette(tones, false), dark, black: darkenPalette(dark) };
}

type Themes = ReturnType<typeof scheme>;

// Cache fixed presets and only the last custom preview while dragging the picker.
const fixed = new Map<number, Themes>();
let custom: { index: number; themes: Themes } | undefined;

function seedThemes(index: number): Themes {
  const cached = fixed.get(index);
  if (cached) return cached;
  if (custom?.index === index) return custom.themes;
  const preset = presets[index];
  const seed = preset?.seed ?? "#" + (index & 0xffffff).toString(16).padStart(6, "0");
  const { hue } = appearance(seed);
  const themes = scheme(tonal(hue, 48), tonal(hue, 16), tonal(hue + Math.PI / 3, 24),
    tonal(hue, 4), tonal(hue, 8), false);
  if (preset) fixed.set(index, themes);
  else custom = { index, themes };
  return themes;
}

export function presetPalette(index: number, dark = colorScheme() === "dark") {
  const themes = seedThemes(index);
  return dark ? themes.dark : themes.light;
}

// Android sends five TonalPalette.commonTones arrays in CorePalettes order.
const tones = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 99, 100];

function androidThemes(colors: string[]) {
  function partition(index: number) {
    return (tone: number) => colors[index * tones.length + tones.indexOf(tone)];
  }
  // Flutter's TonalPalette.fromList infers missing surface tones from the
  // most chromatic neutral sample, ignoring near-white samples above L*98.
  const neutral = partition(3);
  let best = { hue: 0, chroma: 0 };
  for (const tone of tones) {
    if (tone > 98) continue;
    const sample = appearance(neutral(tone));
    if (sample.chroma > best.chroma) best = sample;
  }
  const missing = tonal(best.hue, best.chroma);
  return scheme(partition(0), partition(1), partition(2),
    tone => tones.includes(tone) ? neutral(tone) : missing(tone), partition(4), true);
}

// Match ThemeUtils.darkenTheme, including its separate sheet and card overrides.
function darken(hex: string, amount = 0.5) {
  function channel(start: number) {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return Math.round(value * (1 - amount) * 255).toString(16).padStart(2, "0");
  }
  return "#" + channel(1) + channel(3) + channel(5);
}

function darkenPalette(dark: ReturnType<typeof buildPalette>) {
  const sheet = darken(dark.surfaceContainerHighest, 0.7);
  return {
    ...dark,
    surface: "#000000",
    onSurface: darken(dark.onSurface, 0.15),
    surfaceContainer: darken(dark.surfaceContainer),
    surfaceContainerHigh: darken(dark.surfaceContainerHigh),
    surfaceContainerHighest: darken(dark.surfaceContainerHighest, 0.4),
    primary: darken(dark.primary, 0.1),
    onPrimary: darken(dark.onPrimary, 0.1),
    primaryContainer: darken(dark.primaryContainer, 0.1),
    onPrimaryContainer: darken(dark.onPrimaryContainer, 0.1),
    inversePrimary: darken(dark.inversePrimary, 0.1),
    secondary: darken(dark.secondary, 0.05),
    onSecondary: darken(dark.onSecondary, 0.05),
    secondaryContainer: darken(dark.secondaryContainer, 0.05),
    onSecondaryContainer: darken(dark.onSecondaryContainer, 0.05),
    inverseSurface: darken(dark.inverseSurface),
    onInverseSurface: darken(dark.onInverseSurface),
    error: darken(dark.error, 0.05),
    sheet,
    navBase: sheet,
    cardBase: darken(dark.surfaceContainer, 0.75),
  };
}

const themes = signal(seedThemes(0));
const pureBlack = signal(false);
let dynamic: Themes | null | undefined;

function systemThemes() {
  if (dynamic !== undefined) return dynamic;
  const values = host.params.dynamicColors;
  dynamic = Array.isArray(values) && values.length === tones.length * 5 &&
    values.every((value): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value))
    ? androidThemes(values) : null;
  return dynamic;
}

export function hasDynamicColors() {
  return systemThemes() !== null;
}

export function applyTheme(preferences: {
  themeMode?: number | null;
  dynamicColor?: boolean | null;
  customColor?: number | null;
  isPureBlackTheme?: boolean | null;
}) {
  batch(() => {
    const system = preferences.dynamicColor === false ? null : systemThemes();
    themes.set(system ?? seedThemes(preferences.customColor ?? 0));
    pureBlack.set(preferences.isPureBlackTheme === true);
    const mode = preferences.themeMode;
    setColorScheme(mode === 0 ? "light" : mode === 1 ? "dark" : "system");
  });
}

function palette() {
  if (colorScheme() === "light") return themes().light;
  return pureBlack() ? themes().black : themes().dark;
}

// Read inside JSX styles and Canvas draws so NSH tracks the active appearance.
export const color = {
  get isDark() { return colorScheme() === "dark"; },
  get playerAccent() { return colorScheme() === "light" ? palette().inversePrimary : palette().primary; },
  get background() { return palette().surface; },
  get surface() { return palette().surfaceContainer; },
  get divider() { return palette().outlineVariant; },
  get text() { return palette().onSurface; },
  get secondary() { return palette().onSurfaceVariant; },
  get accent() { return palette().primary; },
  get surfaceContainerLowest() { return palette().surfaceContainerLowest; },
  get surfaceContainerLow() { return palette().surfaceContainerLow; },
  get surfaceContainer() { return palette().surfaceContainer; },
  get surfaceContainerHigh() { return palette().surfaceContainerHigh; },
  get surfaceContainerHighest() { return palette().surfaceContainerHighest; },
  get surfaceBright() { return palette().surfaceBright; },
  get surfaceDim() { return palette().surfaceDim; },
  get primary() { return palette().primary; },
  get onPrimary() { return palette().onPrimary; },
  get primaryContainer() { return palette().primaryContainer; },
  get onPrimaryContainer() { return palette().onPrimaryContainer; },
  get secondaryColor() { return palette().secondary; },
  get onSecondary() { return palette().onSecondary; },
  get secondaryContainer() { return palette().secondaryContainer; },
  get onSecondaryContainer() { return palette().onSecondaryContainer; },
  get onSurface() { return palette().onSurface; },
  get onSurfaceVariant() { return palette().onSurfaceVariant; },
  get outline() { return palette().outline; },
  get outlineVariant() { return palette().outlineVariant; },
  get error() { return palette().error; },
  get onError() { return palette().onError; },
  get errorContainer() { return palette().errorContainer; },
  get onErrorContainer() { return palette().onErrorContainer; },
  get inverseSurface() { return palette().inverseSurface; },
  get onInverseSurface() { return palette().onInverseSurface; },
  get inversePrimary() { return palette().inversePrimary; },
  get tertiary() { return palette().tertiary; },
  get onTertiary() { return palette().onTertiary; },
  get sheet() { return palette().sheet; },
  get cardBase() { return palette().cardBase; },
  get navBase() { return palette().navBase; },
};
