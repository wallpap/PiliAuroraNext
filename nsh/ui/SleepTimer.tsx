import { signal, Text, View } from "nsh";
import { Action, color } from "./Controls";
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
    const current = frame?.generation === playback.plan()?.ticket ? frame : undefined;
    if (finish() && !playback.live() && current?.ready && current.playing && !current.ended && !current.failed) {
      waiting.set(true);
      return;
    }
    playback.stopAutoplay();
    pending = !!playback.plan() && !current?.ended && !current?.failed &&
      (!current?.ready || (current.playWhenReady ?? current.playing));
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
    const expired = deadline > 0 && now() >= deadline;
    if (expired) tick();
    const changed = frame?.generation !== state.generation;
    frame = state;
    pause = stop;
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
      else if (changed || !expired) stop();
    }
    return false;
  };
  return { remaining, finish, waiting, active, start, cancel, observe, unbind, tick };
}

export type SleepTimer = ReturnType<typeof createSleepTimer>;

export function SleepMenu(props: { timer: SleepTimer; live: boolean; close: () => void }) {
  const timer = props.timer;
  const left = () => timer.remaining();
  return <>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Text style={{ flex: 1, color: color.text }}>{timer.waiting() ? "本集播完后暂停" : left()
        ? `剩余 ${Math.floor(left() / 60)}:${String(left() % 60).padStart(2, "0")}` : "定时暂停"}</Text>
      {timer.active() && <Action label="取消定时" run={timer.cancel} />}
      <Action label="完成" accessibilityLabel="收起定时暂停" run={props.close} />
    </View>
    {!props.live && !timer.waiting() && <Action label="到点后播完本集再暂停" selected={timer.finish()}
      primary={timer.finish()} run={() => timer.finish.set(!timer.finish())} />}
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      <Each of={[15, 30, 45, 60]}>{(minutes) =>
        <Action compact label={`${minutes()} 分钟`} run={() => timer.start(minutes())} />}
      </Each>
    </View>
  </>;
}
