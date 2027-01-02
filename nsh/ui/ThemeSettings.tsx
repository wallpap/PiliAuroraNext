import { showScrollbars } from "./Controls";
import { computed, Overlay, Scroll, signal, Text, View, type Signal, type ViewRef } from "nsh";
import { Button, Switch } from "nsh/base";
import { LineIcon } from "./HomeIcon";
import type { Preferences } from "./Profile";
import type { SettingsPopup } from "./Settings";
import { color, hasDynamicColors, presetPalette, presets } from "./Theme";
import { ThemeColorDialog } from "./ThemeColorDialog";

export const themeSearch = "外观 应用主题 动态取色 指定颜色 自定义主题色 " + presets.map(preset => preset.label).join(" ");
const paletteIcon = "M12 3a9 9 0 1 0 0 18Q15 21 14 18Q13 15 16 15H18Q21 15 21 12a9 9 0 0 0-9-9 M8 9V9.5 M13 7V7.5 M17 11V11.5 M7 14V14.5";

type ThemeProps = {
  preferences: () => Preferences | undefined;
  popup: Signal<SettingsPopup>;
  error: Signal<string>;
  busy: () => boolean;
  save: (changes: Partial<Preferences>) => void;
};

export const themeModes = ["浅色", "深色", "跟随系统"];

export function ThemeModeMenu(props: ThemeProps & { dialog?: boolean }) {
  const expanded = () => props.popup() === "mode";
  const close = () => props.popup.set(null);
  const current = () => themeModes[props.preferences()?.themeMode ?? 2] ?? themeModes[2];
  const select = (mode: number) => {
    close();
    if (current() !== themeModes[mode]) props.save({ themeMode: mode });
  };
  let anchor: ViewRef | undefined;
  return <>
    <Button accessibilityLabel="主题模式" accessibilityDescription={current()} hasPopup expanded={expanded()}
      disabled={props.busy()} onPress={() => props.popup.set(expanded() ? null : "mode")}
      style={{ minHeight: 52, flexDirection: "row", alignItems: "center", paddingHorizontal: 14, gap: 12, borderRadius: 16 }}
      hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
      <LineIcon size={22} stroke={color.secondary} path="M6 3H18V8L15 12V21H9V12L6 8Z M6 7H18 M12 14V15" />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: color.text, fontSize: 15 }}>主题模式</Text>
        {props.dialog && <Text style={{ color: color.secondary, fontSize: 12 }}>{"当前模式：" + current()}</Text>}
      </View>
      {!props.dialog && <View ref={node => { anchor = node; }} style={{ width: 128, height: 34, borderRadius: 8, paddingLeft: 9, paddingRight: 7,
        flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1,
        borderColor: expanded() ? color.accent : color.divider, backgroundColor: expanded() ? color.accent + "1a" : "transparent" }}>
        <Text style={{ color: color.text, fontSize: 11.5 }}>{current()}</Text>
        <LineIcon size={16} stroke={expanded() ? color.accent : color.secondary} path="M6 9L12 15L18 9" />
      </View>}
    </Button>
    {expanded() && props.dialog && <Overlay onCancel={close} style={{ left: 0, top: 0, right: 0, bottom: 0,
      alignItems: "center", justifyContent: "center", padding: 20, backgroundColor: "#00000066" }}>
      <Button accessible={false} focusable={false} onPress={close} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />
      <View style={{ width: "100%", maxWidth: 320, maxHeight: "100%", minHeight: 0, borderRadius: 28,
        backgroundColor: color.surfaceContainerHigh, paddingVertical: 16 }}>
        <Text style={{ color: color.text, fontSize: 20, paddingHorizontal: 24, paddingBottom: 12 }}>主题模式</Text>
        <Scroll scrollbar={showScrollbars} style={{ flexShrink: 1, minHeight: 0 }}>
          {themeModes.map((label, mode) => <Button accessibilityLabel={label} selected={current() === label} onPress={() => select(mode)}
            style={{ flexDirection: "row", minHeight: 48, alignItems: "center", paddingHorizontal: 24, gap: 16 }}
            hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
            <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, padding: 3,
              borderColor: current() === label ? color.accent : color.secondary }}>
              {current() === label && <View style={{ flex: 1, borderRadius: 5, backgroundColor: color.accent }} />}
            </View>
            <Text style={{ color: color.text, fontSize: 16 }}>{label}</Text>
          </Button>)}
        </Scroll>
      </View>
    </Overlay>}
    {expanded() && !props.dialog && <Overlay anchor={anchor} margin={8} offset={7} onCancel={close} onPressOutside={close}
      style={{ width: 128, maxHeight: "90%", padding: 6, borderRadius: 16, borderWidth: 1,
        borderColor: color.divider, backgroundColor: color.surfaceContainerHigh }}>
      <Scroll scrollbar={showScrollbars} style={{ flexShrink: 1, minHeight: 0 }} contentStyle={{ gap: 3 }}>
        {themeModes.map((label, mode) => <Button accessibilityLabel={label} selected={current() === label}
          style={{ height: 37, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 9, borderRadius: 10,
            backgroundColor: current() === label ? color.accent + "1f" : "transparent" }}
          hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}
          onPress={() => select(mode)}>
          <View style={{ width: 17 }}>{current() === label && <LineIcon size={15} stroke={color.accent} path="M4 12L9 17L20 6" />}</View>
          <Text style={{ color: current() === label ? color.accent : color.text, fontSize: 14 }}>{label}</Text>
        </Button>)}
      </Scroll>
    </Overlay>}
  </>;
}

function ColorPalette(props: { index: number; selected?: boolean; compact?: boolean }) {
  const palette = computed(() => presetPalette(props.index));
  const size = props.compact ? 20 : 38;
  return <View style={{ padding: props.compact ? 0 : 6, borderRadius: 12,
    backgroundColor: props.compact ? "transparent" : palette().onInverseSurface }}>
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden" }}>
      <View style={{ flex: 1, backgroundColor: palette().primary }} />
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ flex: 1, backgroundColor: palette().tertiary }} />
        <View style={{ flex: 1, backgroundColor: palette().primaryContainer }} />
      </View>
      {props.selected && <View style={{ position: "absolute", top: 7.5, left: 7.5, height: 23, width: 23,
        backgroundColor: palette().surfaceContainer, borderRadius: 12, alignItems: "center", justifyContent: "center" }}>
        <LineIcon size={12} stroke={palette().primary} path="M4 12L9 17L20 6" />
      </View>}
    </View>
  </View>;
}

export function ThemeRow(props: ThemeProps & { open: () => void }) {
  const dynamic = () => props.preferences()?.dynamicColor ?? true;
  return <Button accessibilityLabel="应用主题" accessibilityDescription={dynamic() ? "动态取色" : "指定颜色"}
    disabled={props.busy()} onPress={props.open}
    style={{ minHeight: 64, flexDirection: "row", alignItems: "center", paddingHorizontal: 14, gap: 12, borderRadius: 16 }}
    hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
    <LineIcon size={22} stroke={color.secondary} path={paletteIcon} />
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={{ color: color.text, fontSize: 15 }}>应用主题</Text>
      <Text style={{ color: color.secondary, fontSize: 12 }}>{dynamic() ? "当前主题：动态取色" : "当前主题：指定颜色"}</Text>
    </View>
    {dynamic() ? <LineIcon size={22} stroke={color.accent} path={paletteIcon} />
      : <ColorPalette compact index={props.preferences()?.customColor ?? 0} />}
  </Button>;
}

export function ThemeSettings(props: ThemeProps) {
  const dynamic = () => props.preferences()?.dynamicColor ?? true;
  const current = () => props.preferences()?.customColor ?? 0;
  const selected = (index: number) => index === current();
  const custom = () => !presets[current()];
  const seed = () => {
    if (custom()) return current();
    const slot = props.preferences()?.customThemeSlot;
    if (slot != null && !presets[slot]) return slot;
    return parseInt(presets[current()].seed.slice(1), 16) + 0xff000000;
  };
  const unavailable = signal(false);
  const closeDialog = () => {
    if (!props.busy()) props.popup.set(null);
  };
  return <Scroll scrollbar={showScrollbars} style={{ flex: 1 }} contentStyle={{ alignItems: "center", paddingBottom: 100 }}>
    <View style={{ width: "100%", maxWidth: 680 }}>
      <ThemeModeMenu {...props} dialog />
      <Switch accessibilityLabel="动态取色" disabled={props.busy()} checked={dynamic()}
        onChange={({ checked }) => {
          if (checked && !hasDynamicColors()) {
            unavailable.set(true);
            return;
          }
          props.save({ dynamicColor: checked });
        }}
        style={{ minHeight: 56, flexDirection: "row", alignItems: "center", paddingHorizontal: 16, gap: 14, borderRadius: 16 }}
        hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}
        trackStyle={{ display: "none" }}>
        <View style={{ width: 18, height: 18, borderRadius: 3, borderWidth: 2, alignItems: "center", justifyContent: "center",
          backgroundColor: dynamic() ? color.accent : "transparent", borderColor: dynamic() ? color.accent : color.secondary }}>
          {dynamic() && <LineIcon size={14} stroke={color.onPrimary} path="M3 12L9 18L21 6" />}
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ color: color.text, fontSize: 15 }}>动态取色</Text>
          {dynamic() && <Text style={{ color: color.secondary, fontSize: 12 }}>关闭动态取色后可自定义主题色</Text>}
          {unavailable() && <Text style={{ color: color.secondary, fontSize: 12 }}>暂时无法获取系统颜色，请稍后重试</Text>}
        </View>
      </Switch>
      {!dynamic() && <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: 22, rowGap: 18, padding: 12 }}>
        <Button accessibilityLabel="自定义" selected={custom()} disabled={props.busy()}
          onPress={() => {
            unavailable.set(false);
            props.error.set("");
            props.popup.set("color");
          }}
          style={{ alignItems: "center", gap: 3, borderRadius: 12 }} hoverStyle={{ backgroundColor: color.divider }}
          focusVisibleStyle={{ backgroundColor: color.divider }}>
          <ColorPalette index={seed()} selected={custom()} />
          <Text style={{ color: custom() ? color.text : color.secondary, fontSize: 12 }}>自定义</Text>
        </Button>
        {presets.map((preset, index) => <Button accessibilityLabel={preset.label} selected={selected(index)} disabled={props.busy()}
          onPress={() => {
            unavailable.set(false);
            if (!selected(index)) props.save({ customColor: index });
          }}
          style={{ alignItems: "center", gap: 3, borderRadius: 12 }} hoverStyle={{ backgroundColor: color.divider }}
          focusVisibleStyle={{ backgroundColor: color.divider }}>
          <ColorPalette index={index} selected={selected(index)} />
          <Text style={{ color: selected(index) ? color.text : color.outline, fontSize: 12 }}>{preset.label}</Text>
        </Button>)}
      </View>}
      {props.popup() === "color" && <ThemeColorDialog seed={seed()} busy={props.busy()} error={props.error()}
        cancel={closeDialog} apply={customColor => props.save({ customColor })} />}
    </View>
  </Scroll>;
}
