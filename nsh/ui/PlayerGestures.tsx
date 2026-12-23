import { cleanup, computed, effect, keymap, lifecycle, signal, Text, View, type PressEvent } from "nsh";
import { currentWindow, isAvailable as desktop } from "nsh/desktop";
import { playbackTime } from "./Controls";
import type { PlayerState } from "./Player";
import { controlDefaults, type PlayerSettings } from "./PlayerSettings";

type Direction = -1 | 1;

export function PlayerGestures(props: {
  frame: PlayerState; ready: boolean; live?: boolean; playing: boolean; width: number;
  fullscreen: boolean; controlsVisible: boolean; menuOpen: boolean;
  settings?: PlayerSettings; speed: number; volume: number; shortcutsDisabled?: boolean;
  toggleControls: () => void; toggle: () => void; fullscreenToggle?: () => void;
  seek: (generation: number, positionMs: number) => void;
  temporarySpeed: (generation: number, speed: number) => void;
  changeSpeed?: (speed: number) => void; changeVolume?: (volume: number) => void;
  toggleMute?: () => void; toggleDanmaku?: () => void; step?: (direction: Direction) => void;
  detach?: () => void;
}) {
  const window = currentWindow();
  const settings = () => props.settings?.controls() ?? controlDefaults;
  const generation = computed(() => props.ready ? props.frame.generation : undefined);
  const feedback = signal("");
  const holding = signal<number>();
  let held: { generation: number; speed: number } | undefined;
  let dismiss: ReturnType<typeof setTimeout> | undefined;
  let first: { position: PressEvent["position"]; timer: ReturnType<typeof setTimeout> } | undefined;
  let jumps: { direction: Direction; seconds: number; timer: ReturnType<typeof setTimeout> } | undefined;

  const tell = (text: string) => {
    clearTimeout(dismiss);
    feedback.set(text);
    dismiss = setTimeout(() => feedback.set(""), 850);
  };
  const clearTap = () => {
    clearTimeout(first?.timer);
    first = undefined;
  };
  const clearJumps = () => {
    clearTimeout(jumps?.timer);
    jumps = undefined;
  };
  const release = () => {
    if (!held) return;
    props.temporarySpeed(held.generation, held.speed);
    held = undefined;
    holding.set(undefined);
  };
  const reset = () => {
    clearTap();
    clearJumps();
    release();
    clearTimeout(dismiss);
    feedback.set("");
  };
  // A pointer can outlive the media, a window handoff or a trip to the background.
  const focused = computed(() => !desktop || window.state()?.focused !== false);
  effect(() => {
    generation();
    props.fullscreen;
    lifecycle();
    focused();
    props.menuOpen;
    cleanup(reset);
  });
  effect(() => { if (!props.playing) release(); });

  const hold = () => {
    clearTap();
    const owner = generation();
    if (owner === undefined || props.live || !props.playing || held) return;
    const options = settings();
    const rate = options.enableAutoLongPressSpeed ? Math.min(4, props.speed * 2) : options.longPressSpeedDefault;
    held = { generation: owner, speed: props.speed };
    holding.set(rate);
    props.temporarySpeed(owner, rate);
  };
  const jump = (seconds: number) => {
    const owner = generation();
    const { positionMs, durationMs } = props.frame;
    if (owner === undefined || props.live || durationMs <= 0 || !seconds) return;
    const target = Math.min(durationMs, Math.max(0, positionMs + seconds * 1000));
    props.seek(owner, target);
    tell(`${seconds > 0 ? "快进" : "快退"} ${Math.abs(seconds)} 秒 · ${playbackTime(target)}`);
  };
  const queueJump = (direction: Direction) => {
    const seconds = (jumps?.direction === direction ? jumps.seconds : 0) + settings().fastForBackwardDuration;
    clearJumps();
    // Additional taps on the same side extend one seek, even if the decoder is slow.
    jumps = { direction, seconds, timer: setTimeout(() => {
      jumps = undefined;
      jump(direction * seconds);
    }, 400) };
    tell(`${direction > 0 ? "快进" : "快退"} ${seconds} 秒`);
  };
  const toggle = () => {
    if (!props.ready) return;
    tell(props.playing ? "暂停" : "播放");
    props.toggle();
  };
  const single = () => {
    if (!desktop || props.menuOpen) props.toggleControls();
    else if (!props.live) toggle();
  };
  const press = ({ position, clickCount }: PressEvent) => {
    if (!props.ready || clickCount === 0 || props.menuOpen || (!desktop && props.live)) {
      clearTap();
      single();
      return;
    }
    const side = position.x < props.width / 4 ? -1 : position.x >= props.width * 0.75 ? 1 : 0;
    if (side && jumps?.direction === side) return queueJump(side);
    const double = first && Math.hypot(position.x - first.position.x, position.y - first.position.y) <= 40;
    clearTap();
    if (!double) {
      // Touch controls respond immediately. A mouse click waits for the second
      // click so entering fullscreen cannot briefly pause playback.
      if (!desktop) single();
      first = { position, timer: setTimeout(() => {
        first = undefined;
        if (desktop) single();
      }, 260) };
      return;
    }
    if (desktop) return props.fullscreenToggle?.();
    props.toggleControls();
    if (side && settings().enableQuickDouble && props.frame.durationMs > 0) queueJump(side);
    else toggle();
  };

  const adjustVolume = (delta: number) => {
    if (!props.changeVolume || !props.ready) return;
    const value = Math.round(Math.max(0, Math.min(100, props.volume + delta)));
    props.changeVolume(value);
    tell(`音量 ${value}%`);
  };
  const setSpeed = (rate: number) => {
    release();
    props.changeSpeed?.(rate);
    tell(`${rate}× 播放`);
  };
  effect(() => {
    if (!props.ready || !settings().keyboardControl || props.shortcutsDisabled || props.menuOpen) return;
    const options = { when: "notEditing", overFocused: "pointer" } as const;
    const keys: Record<string, () => void> = { space: toggle };
    if (props.fullscreenToggle) keys.f = props.fullscreenToggle;
    if (props.fullscreen && props.fullscreenToggle) keys.escape = props.fullscreenToggle;
    if (props.toggleMute) keys.m = () => { props.toggleMute?.(); tell(`音量 ${Math.round(props.volume)}%`); };
    if (props.toggleDanmaku) keys.d = props.toggleDanmaku;
    if (props.detach && !props.fullscreen) keys.p = props.detach;
    if (!props.live) {
      keys.left = () => jump(-settings().fastForBackwardDuration);
      keys.right = () => jump(settings().fastForBackwardDuration);
      if (props.changeSpeed) {
        keys["shift+1"] = () => setSpeed(1);
        keys["shift+2"] = () => setSpeed(2);
      }
      if (props.step) {
        keys["["] = () => props.step?.(-1);
        keys["]"] = () => props.step?.(1);
      }
    }
    cleanup(keymap.bind(keys, options));
    if (props.changeVolume) cleanup(keymap.bind({ up: () => adjustVolume(10), down: () => adjustVolume(-10) },
      { ...options, repeat: true }));
  });

  return <View role="button" testID={props.fullscreen ? "fullscreen-surface" : "player-surface"}
    accessibilityLabel={desktop ? (props.playing ? "点击画面暂停" : "点击画面播放") :
      props.controlsVisible ? "隐藏播放控件" : "显示播放控件"}
    onPress={press} onLongPress={hold} onPressUp={release} onTouchCancel={reset}
    onWheel={({ delta, deltaMode }) => {
      if (delta.y) adjustVolume(-delta.y * (deltaMode === "lines" ? 5 : 0.1));
    }}
    style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, alignItems: "center", justifyContent: "center" }}>
    {(holding() !== undefined || !!feedback()) && <Text testID="player-feedback" style={{ pointerEvents: "none",
      position: "absolute", top: props.fullscreen ? "23%" : 36, alignSelf: "center",
      color: "#ffffff", fontWeight: "600", fontSize: 14, fontVariant: ["tabular-nums"],
      backgroundColor: "#000000a6", paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20 }}>
      {holding() === undefined ? feedback() : `${holding()}× 播放中`}
    </Text>}
  </View>;
}
