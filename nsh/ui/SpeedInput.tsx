import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color } from "./Controls";
import { Presets } from "./Presets";
import { controlDefaults } from "./PlayerSettings";

export function parseSpeed(input: string) {
  const text = input.trim().replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0))
    .replace(/[．。,，]/g, ".");
  if (!/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/.test(text)) return;
  const speed = Number(text);
  if (speed >= 0.25 && speed <= 4) return speed;
}

export function SpeedInput(props: {
  title?: string; shortLabel?: boolean; values?: number[]; value: number; disabled?: boolean; change: (speed: number) => void;
  manage?: () => void;
}) {
  const title = () => props.title ?? "播放倍速";
  const input = signal("");
  const invalid = signal(false);
  const change = (speed: number) => {
    input.set("");
    invalid.set(false);
    props.change(speed);
  };
  const submit = (text: string) => {
    if (props.disabled) return;
    const speed = parseSpeed(text);
    if (speed === undefined) {
      invalid.set(true);
      return;
    }
    change(speed);
  };
  return <Presets title={props.title} shortLabel={props.shortLabel} values={props.values ?? controlDefaults.speedsList} suffix="×"
    value={props.value} disabled={props.disabled} change={change}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Input accessibilityLabel={`自定义${title()}`} placeholder="自定义 0.25–4×" returnKeyType="go"
        value={input()} onChange={({ value }) => { input.set(value); invalid.set(false); }}
        onSubmit={({ text }) => submit(text)}
        style={{ minWidth: 0, flex: 1, height: 44, paddingHorizontal: 12, borderRadius: 16,
          backgroundColor: color.background, color: color.text, placeholderColor: color.secondary }} />
      <Action label="应用" accessibilityLabel={`应用${title()}`} disabled={props.disabled} run={() => submit(input())} />
    </View>
    {invalid() && <Text style={{ color: color.accent, fontSize: 13 }}>请输入 0.25 至 4 之间的倍速</Text>}
    {props.manage && <Action label="管理倍速列表" quiet="accent" disabled={props.disabled} run={props.manage} />}
  </Presets>;
}
