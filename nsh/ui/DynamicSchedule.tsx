import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { CalendarDialog } from "./CalendarDialog";
import { Action, color, dateLabel } from "./Controls";

function day(date: Date) {
  return dateLabel(date.getTime() / 1000);
}

function time(date: Date) {
  return [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, "0")).join(":");
}

export function createSchedule(initial: Date) {
  const date = signal(day(initial));
  const clock = signal(time(initial));
  const calendar = signal(false);
  const today = new Date();
  const latest = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 90);
  const seconds = () => {
    const fields = /^([01]?\d|2[0-3])[:：]?([0-5]\d)$/.exec(clock());
    if (!fields) return;
    const [year, month, value] = date().split("-").map(Number);
    const hour = Number(fields[1]);
    const minute = Number(fields[2]);
    const local = new Date(year, month - 1, value, hour, minute);
    // Local clocks can skip a time during daylight saving transitions.
    if (day(local) !== date() || local.getHours() !== hour || local.getMinutes() !== minute) return;
    return local.getTime() / 1000;
  };
  return {
    date, clock, calendar, seconds, min: day(today), max: day(latest),
    reset(value: number) {
      const instant = new Date(value * 1000);
      date.set(day(instant));
      clock.set(time(instant));
    },
  };
}

export function ScheduleField(props: {
  schedule: ReturnType<typeof createSchedule>; label: string; disabled: boolean; changed: () => void;
}) {
  const { date, clock, calendar, min, max } = props.schedule;
  return <View style={{ gap: 4 }}>
    <Text style={{ fontSize: 14, color: color.secondary }}>{props.label}</Text>
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
      <Action label={date()} accessibilityLabel="选择日期" disabled={props.disabled} run={() => calendar.set(true)} />
      <Input accessibilityLabel="时间" value={clock()} readonly={props.disabled} maxLength={5} placeholder="HH:mm"
        onChange={({ value }) => { clock.set(value); props.changed(); }}
        style={{ minWidth: 84, height: 44, paddingHorizontal: 12, borderRadius: 12, fontSize: 16,
          color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary }} />
    </View>
    {calendar() && <CalendarDialog testID="dynamic-calendar" min={min} max={max} value={date() < min || date() > max ? min : date()}
      cancel={() => calendar.set(false)} change={value => { date.set(value); calendar.set(false); props.changed(); }} />}
  </View>;
}
