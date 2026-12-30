import { signal, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { ConfirmDialog } from "./ConfirmDialog";
import { Action, color } from "./Controls";
import { SwitchArt } from "./Paint";
import { controlDefaults, controlValues } from "./PlayerSettings";
import type { Preferences } from "./Profile";
import { parseSpeed } from "./SpeedInput";

export function SpeedSettings(props: {
  preferences: Preferences; busy: boolean; error: string; cancel: () => void; save: (patch: Partial<Preferences>) => void;
}) {
  const initial = controlValues(props.preferences);
  const normal = props.preferences.speed ?? 1;
  const speed = signal(normal);
  const hold = signal(initial.longPressSpeedDefault);
  const auto = signal(initial.enableAutoLongPressSpeed);
  const speeds = signal(initial.speedsList);
  const selected = signal(initial.speedsList.includes(normal) ? normal : 1);
  const input = signal("");
  const error = signal("");
  const protectedSpeed = () => [1, speed(), hold()].includes(selected());
  const add = (text: string) => {
    if (props.busy) return false;
    const value = parseSpeed(text);
    if (value === undefined) error.set("请输入 0.25 至 4 之间的倍速");
    else if (speeds().includes(value)) error.set("该倍速已存在");
    else if (speeds().length >= 128) error.set("倍速列表最多支持 128 项");
    else {
      speeds.set([...speeds(), value].sort((a, b) => a - b));
      selected.set(value);
      input.set("");
      error.set("");
      return true;
    }
    return false;
  };
  const reset = () => {
    speeds.set(controlDefaults.speedsList);
    selected.set(1);
    input.set("");
    error.set("");
  };
  const save = () => {
    if (props.busy || (input().trim() && !add(input()))) return;
    const patch: Partial<Preferences> = {};
    if (speeds().join() !== initial.speedsList.join()) patch.speedsList = speeds();
    if (speed() !== normal) patch.speed = speed();
    if (hold() !== initial.longPressSpeedDefault) patch.longPressSpeedDefault = hold();
    if (auto() !== initial.enableAutoLongPressSpeed) patch.enableAutoLongPressSpeed = auto();
    if (Object.keys(patch).length) props.save(patch);
    else props.cancel();
  };
  return <ConfirmDialog title="倍速设置" confirmLabel="保存" disabled={props.busy} cancel={props.cancel} confirm={save}>
    <Text style={{ fontSize: 15, color: color.text }}>{`默认倍速  ${speed()}×`}</Text>
    <Switch accessibilityLabel="自动双倍长按" checked={auto()} disabled={props.busy} onChange={({ checked }) => auto.set(checked)}
      style={{ minHeight: 44, flexDirection: "row", alignItems: "center" }} trackStyle={{ display: "none" }}>
      <Text style={{ flex: 1, fontSize: 15, color: color.text }}>动态长按倍速</Text>
      <SwitchArt checked={auto()} disabled={props.busy} />
    </Switch>
    <Text style={{ fontSize: 14, color: color.secondary }}>
      {auto() ? "长按时使用当前倍速的两倍，最高 4×" : `默认长按倍速  ${hold()}×`}
    </Text>
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <Text style={{ fontSize: 16, color: color.text }}>倍速列表</Text>
      <Action label="重置列表" quiet="accent" disabled={props.busy} run={reset} />
    </View>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Input accessibilityLabel="新增倍速" placeholder="0.25–4×" returnKeyType="go" value={input()}
        onChange={({ value }) => { input.set(value); error.set(""); }} onSubmit={({ text }) => add(text)}
        style={{ minWidth: 0, flex: 1, height: 44, paddingHorizontal: 12, borderRadius: 16,
          backgroundColor: color.background, color: color.text, placeholderColor: color.secondary }} />
      <Action label="添加" disabled={props.busy} run={() => add(input())} />
    </View>
    {!!error() && <Text style={{ color: color.error, fontSize: 13 }}>{error()}</Text>}
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      <Each of={speeds()} key={String}>{(item) =>
        <Action label={`${item()}×`} accessibilityLabel={`选择倍速 ${item()}×`} selected={selected() === item()}
          disabled={props.busy} run={() => selected.set(item())} />}
      </Each>
    </View>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      <Action label="设为默认倍速" disabled={props.busy || selected() === speed()} run={() => speed.set(selected())} />
      {!auto() && <Action label="设为长按倍速" disabled={props.busy || selected() === hold()} run={() => hold.set(selected())} />}
      <Action label="删除该项" disabled={props.busy || protectedSpeed()} run={() => {
        speeds.set(speeds().filter(value => value !== selected()));
        selected.set(1);
      }} />
    </View>
    {protectedSpeed() && <Text style={{ fontSize: 13, color: color.secondary }}>1×、默认倍速和默认长按倍速不能删除</Text>}
    {!!props.error && <Text style={{ color: color.error, fontSize: 13 }}>{props.error}</Text>}
  </ConfirmDialog>;
}
