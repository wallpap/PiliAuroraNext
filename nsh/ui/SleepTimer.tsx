import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color, playbackTime } from "./Controls";
import type { PlayerState } from "./Player";
import type { createPlaybackSession } from "./PlaybackSession";

export function createSleepTimer(playback: ReturnType<typeof createPlaybackSession>, cancelOrder: () => void,
  now = Date.now) {
  const remaining = signal(0);
  const finish = signal(false);
  const waiting = signal(false);
  const active = () => remaining() > 0 || waiting();
  let deadline = 0;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let frame: PlayerState | undefined;
  let pause: (() => void) | undefined;
  let pending = false;
  const cancel = () => {
    clearTimeout(timeout);
    deadline = 0;
    remaining.set(0);
    waiting.set(false);
    pending = false;
  };
  const unbind = () => {
    frame = undefined;
    pause = undefined;
    pending = false;
    waiting.set(false);
  };
  const tick = () => {
    clearTimeout(timeout);
    if (!deadline) return;
    const ms = deadline - now();
    if (ms > 0) {
      remaining.set(Math.ceil(ms / 1000));
      timeout = setTimeout(tick, Math.min(ms, 1000));
      return;
    }
    cancel();
    cancelOrder();
    if (!playback.selected()) return;
    const plan = playback.plan();
    const current = frame?.generation === plan?.ticket ? frame : undefined;
    // Both hosts open paused before presenting the first frame. Once ready,
    // a buffering player can still intend to play even with a stopped clock.
    const wantsPlay = current?.ready ? current.playWhenReady ?? current.playing : plan?.autoplay;
    if (finish() && !playback.live() && wantsPlay && !current?.ended && !current?.failed) {
      waiting.set(true);
      return;
    }
    playback.stopAutoplay();
    pending = !!plan && !current?.ended && !current?.failed && (!current?.ready || !!wantsPlay);
    if (pending && current?.ready) pause?.();
  };
  const start = (minutes: number) => {
    cancel();
    deadline = now() + minutes * 60000;
    tick();
  };
  // Only accepted frames enter here. Consume EOF before the order controller
  // can loop, advance or start a recommendation lookup.
  const observe = (state: PlayerState, stop: () => void) => {
    frame = state;
    pause = stop;
    const expired = deadline > 0 && now() >= deadline;
    if (expired) tick();
    if (state.failed) {
      unbind();
      return false;
    }
    if (state.ended && (waiting() || pending || expired)) {
      cancel();
      return true;
    }
    if (pending && state.ready) {
      playback.stopAutoplay();
      if (!(state.playWhenReady ?? state.playing)) pending = false;
      else if (!expired) stop();
    }
    return false;
  };
  return { remaining, finish, waiting, active, start, cancel, observe, unbind, tick };
}

export type SleepTimer = ReturnType<typeof createSleepTimer>;

export function SleepMenu(props: { timer: SleepTimer; live: boolean; close: () => void }) {
  const timer = props.timer;
  const left = () => timer.remaining();
  const custom = signal("");
  const invalid = signal(false);
  const start = (minutes: number) => {
    custom.set("");
    invalid.set(false);
    timer.start(minutes);
  };
  const submit = (value: string) => {
    const fields = /^(\d{1,4})(?::([0-5]?\d))?$/.exec(value.trim().normalize("NFKC"));
    if (!fields) return invalid.set(true);
    const minutes = fields[2] === undefined ? Number(fields[1]) : Number(fields[1]) * 60 + Number(fields[2]);
    // The Flutter picker exposes 00–24 hours and 00–59 minutes.
    if (minutes < 1 || minutes >= 25 * 60) invalid.set(true);
    else start(minutes);
  };
  return <>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Text style={{ flex: 1, color: color.text }}>{timer.waiting() ? "本集播完后暂停" : left()
        ? `剩余 ${playbackTime(left() * 1000)}` : "定时暂停"}</Text>
      {timer.active() && <Action label="取消定时" run={timer.cancel} />}
      <Action label="完成" accessibilityLabel="收起定时暂停" run={props.close} />
    </View>
    {!props.live && !timer.waiting() && <Action label="到点后播完本集再暂停" selected={timer.finish()}
      primary={timer.finish()} run={() => timer.finish.set(!timer.finish())} />}
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      <Each of={[15, 30, 45, 60]}>{(minutes) =>
        <Action compact label={`${minutes()} 分钟`} run={() => start(minutes())} />}
      </Each>
    </View>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Input accessibilityLabel="自定义定时" placeholder="分钟或时:分，如 90、1:30" returnKeyType="go"
        value={custom()} onChange={({ value }) => { custom.set(value); invalid.set(false); }}
        onSubmit={({ text }) => submit(text)}
        style={{ flex: 1, minWidth: 0, height: 44, paddingHorizontal: 10, borderRadius: 16,
          backgroundColor: color.background, color: color.text, placeholderColor: color.secondary }} />
      <Action label="开始定时" primary compact run={() => submit(custom())} />
    </View>
    {invalid() && <Text style={{ color: color.accent, fontSize: 13 }}>请输入 1 分钟至 24 小时 59 分钟</Text>}
  </>;
}
