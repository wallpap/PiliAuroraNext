import { signal, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { Action, color, Tab } from "./Controls";
import { danmakuDefaults, type DanmakuOptions } from "./Danmaku";
import { SwitchArt } from "./Paint";
import { MediaSlider } from "./PlayerControls";

type Keys<T> = { [K in keyof DanmakuOptions]: DanmakuOptions[K] extends T ? K : never }[keyof DanmakuOptions];
type Range = { key: Keys<number>; label: string; min: number; max: number; scale: number; unit: string };
const ranges: Range[] = [
  { key: "danmakuShowArea", label: "显示区域", min: 10, max: 100, scale: 100, unit: "%" },
  { key: "danmakuOpacity", label: "不透明度", min: 0, max: 100, scale: 100, unit: "%" },
  { key: "danmakuFontScale", label: "弹幕字号", min: 50, max: 250, scale: 100, unit: "%" },
  { key: "danmakuFontScaleFS", label: "全屏字号", min: 50, max: 250, scale: 100, unit: "%" },
  { key: "fontWeight", label: "字体粗细", min: 0, max: 8, scale: 1, unit: "" },
  { key: "strokeWidth", label: "描边粗细", min: 0, max: 10, scale: 2, unit: "" },
  { key: "danmakuDuration", label: "滚动时长", min: 1, max: 50, scale: 1, unit: " 秒" },
  { key: "danmakuStaticDuration", label: "静态时长", min: 1, max: 50, scale: 1, unit: " 秒" },
  { key: "danmakuLineHeight", label: "轨道间距", min: 10, max: 30, scale: 10, unit: " 倍" },
];
const weight: Range = { key: "danmakuWeight", label: "智能云屏蔽", min: 0, max: 11, scale: 1, unit: " 级" };
const threshold: Range = { key: "mergeDanmakuThreshold", label: "放大阈值", min: 2, max: 50, scale: 1, unit: " 条" };
const logBase: Range = { key: "mergeDanmakuLogBase", label: "放大速度", min: 20, max: 200, scale: 10, unit: "" };
const mergeScale = "合并弹幕字号放大";
const modes = [{ id: 2, label: "滚动" }, { id: 5, label: "顶部" }, { id: 4, label: "底部" }, { id: 6, label: "彩色" }];
const blockSearch = "弹幕设置 过滤 屏蔽类型 " + modes.map(({ label }) => `屏蔽${label}弹幕`).join(" ");
export const danmakuSearch = [blockSearch, "显示弹幕", "画中画隐藏弹幕", ...ranges.map((item) => item.label),
  "海量弹幕", "滚动弹幕固定速度", "固定转滚动", weight.label, mergeScale, "合并弹幕" + threshold.label, "合并弹幕" + logBase.label].join(" ");

export function DanmakuMenu(props: {
  value: DanmakuOptions; disabled?: boolean;
  change: (patch: Partial<DanmakuOptions>) => void;
  close?: () => void; query?: string;
}) {
  const filtering = signal(false);
  const matches = (label: string) => !props.query?.trim() || label.includes(props.query.trim());
  const blocked = (mode: number) => props.value.danmakuBlockType.includes(mode);
  const toggleBlock = (mode: number) => {
    const before = props.value.danmakuBlockType;
    props.change({ danmakuBlockType: blocked(mode) ? before.filter((n) => n !== mode) : [...before, mode] });
  };

  function Toggle(p: { name: Keys<boolean>; label: string }) {
    return <Switch accessibilityLabel={p.label} disabled={props.disabled} checked={props.value[p.name]}
      onChange={({ checked }) => props.change({ [p.name]: checked })}
      style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 6,
        borderRadius: 16 }} trackStyle={{ display: "none" }}
      hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
      <Text style={{ flex: 1, minWidth: 0, fontSize: 14, color: color.text }}>{p.label}</Text>
      <SwitchArt checked={props.value[p.name]} disabled={!!props.disabled} />
    </Switch>;
  }

  function Scale(p: { item: Range }) {
    const value = () => Math.round(props.value[p.item.key] * p.item.scale);
    const format = (n: number) => {
      if (p.item.key === "fontWeight") return String(n + 1);
      if (p.item.key === "strokeWidth") return (n / p.item.scale).toFixed(1);
      return (p.item.scale === 10 ? (n / 10).toFixed(1) : n) + p.item.unit;
    };
    return <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, paddingHorizontal: 6 }}>
      <Text style={{ color: color.text, fontSize: 14, width: 76 }}>{p.item.label}</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <MediaSlider label={p.item.label} min={p.item.min} max={p.item.max} value={value()}
          disabled={props.disabled} format={format} commit={(n) => props.change({ [p.item.key]: n / p.item.scale })} />
      </View>
      <Text style={{ color: color.secondary, fontSize: 13, width: 48, textAlign: "right",
        fontVariant: ["tabular-nums"] }}>{format(value())}</Text>
    </View>;
  }

  return <View style={{ gap: 2 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
      {props.close ? <>
        <Tab label="弹幕样式" caption="样式" selected={!filtering()} run={() => filtering.set(false)} />
        <Tab label="弹幕过滤" caption="过滤" selected={filtering()} run={() => filtering.set(true)} />
      </> : <View style={{ flex: 1, minWidth: 0 }}><Toggle label="显示弹幕" name="enableShowDanmaku" /></View>}
      {props.close && <View style={{ flex: 1 }} />}
      <Action label="重置" accessibilityLabel="重置弹幕设置" quiet disabled={props.disabled}
        run={() => props.change({ ...danmakuDefaults, enableShowDanmaku: props.value.enableShowDanmaku })} />
      {props.close && <Action label="完成" accessibilityLabel="收起弹幕设置" quiet run={props.close} />}
    </View>
    {(!props.close || !filtering()) && <>
      <Each of={ranges.filter((item) => matches("弹幕设置 " + item.label))} key={(item) => item.key}>
        {(item) => <Scale item={item()} />}
      </Each>
      {matches("弹幕设置 海量弹幕") && <Toggle label="海量弹幕" name="danmakuMassiveMode" />}
      {matches("弹幕设置 滚动弹幕固定速度") && <Toggle label="滚动弹幕固定速度" name="danmakuFixedV" />}
      {matches("弹幕设置 固定转滚动") && <Toggle label="固定转滚动" name="danmakuStatic2Scroll" />}
      {matches("弹幕设置 画中画隐藏弹幕") && <Toggle label="画中画隐藏弹幕" name="pipNoDanmaku" />}
    </>}
    {(!props.close || filtering()) && <>
      {matches(blockSearch) && <>
        <Text style={{ color: color.secondary, fontSize: 13, paddingHorizontal: 6 }}>屏蔽类型</Text>
        <View style={{ flexDirection: "row" }}>
          <Each of={modes}>
            {(item) => <View style={{ flex: 1, minWidth: 0 }}>
              <Action compact label={item().label} accessibilityLabel={`屏蔽${item().label}弹幕`}
                disabled={props.disabled} selected={blocked(item().id)} primary={blocked(item().id)}
                run={() => toggleBlock(item().id)} />
            </View>}
          </Each>
        </View>
      </>}
      {matches("弹幕设置 过滤 智能云屏蔽") && <Scale item={weight} />}
      {matches("弹幕设置 过滤 合并弹幕") && <Toggle label="合并弹幕" name="mergeDanmaku" />}
      {matches("弹幕设置 过滤 " + mergeScale) && <Toggle label={mergeScale} name="mergeDanmakuScale" />}
      {matches("弹幕设置 过滤 合并弹幕" + threshold.label) && <Scale item={threshold} />}
      {matches("弹幕设置 过滤 合并弹幕" + logBase.label) && <>
        <Scale item={logBase} />
        <Text style={{ color: color.secondary, fontSize: 13, paddingHorizontal: 6 }}>重复数量超过阈值后放大，速度值越小放大越快</Text>
      </>}
    </>}
  </View>;
}
