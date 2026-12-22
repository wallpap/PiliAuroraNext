import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color, playbackTime } from "./Controls";

// Match Flutter's time field: dots, commas and spaces are separators, not fractions.
export function parsePlaybackTime(input: string): number | undefined {
  const text = input.trim().replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0))
    .replace(/\s*[:：,，.．、。]\s*|\s+/g, ":");
  if (!/^[0-9]{1,9}(?::[0-5]?[0-9]){0,2}$/.test(text)) return;
  return text.split(":").reduce((seconds, field) => seconds * 60 + Number(field), 0) * 1000;
}

export function TimeSeek(props: {
  positionMs: number; durationMs: number; seek: (ms: number) => void; close: () => void;
}) {
  const input = signal("");
  const error = signal("");
  const submit = (value: string) => {
    const ms = parsePlaybackTime(value);
    if (ms === undefined) error.set("请输入秒数、分:秒或时:分:秒");
    else if (ms > props.durationMs) error.set(`请输入 0:00 至 ${playbackTime(props.durationMs)} 之间的时间`);
    else props.seek(ms);
  };
  return <View style={{ gap: 6 }}>
    <Text style={{ color: color.text, fontSize: 15, paddingHorizontal: 6 }}>跳转到时间</Text>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Input accessibilityLabel="播放时间" autoFocus returnKeyType="go" placeholder="如 90、1:30 或 1 30" maxLength={32}
        value={input()} onChange={({ value }) => { input.set(value); error.set(""); }}
        onSubmit={({ text }) => submit(text)}
        style={{ minWidth: 0, flex: 1, height: 44, paddingHorizontal: 12, borderRadius: 16,
          backgroundColor: color.background, color: color.text, placeholderColor: color.secondary }} />
      <Action label="取消" accessibilityLabel="取消时间跳转" quiet run={props.close} />
      <Action label="跳转" primary run={() => submit(input())} />
    </View>
    {!!error() && <Text style={{ color: color.accent, fontSize: 13, paddingHorizontal: 6 }}>{error()}</Text>}
    <View style={{ flexDirection: "row", justifyContent: "space-around", flexWrap: "wrap" }}>
      <Action label="快退 10 秒" compact run={() => props.seek(Math.max(0, props.positionMs - 10000))} />
      <Action label="回到开头" compact run={() => props.seek(0)} />
      <Action label="快进 10 秒" compact run={() => props.seek(Math.min(props.durationMs, props.positionMs + 10000))} />
    </View>
  </View>;
}
