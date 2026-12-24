import { cleanup, computed, effect, host, keymap, lifecycle, signal, Text, View,
  type Bounds, type GestureResponderEvent, type PressEvent } from "nsh";
import { currentWindow, isAvailable as desktop } from "nsh/desktop";
import { playbackTime } from "./Controls";
import type { PlayerState } from "./Player";
import { controlDefaults, type PlayerSettings } from "./PlayerSettings";
import type { Row } from "./DanmakuPanel";

let nextPick = 0;
type Hit = Row & { generation: number; danmakuRequest: number };
type Direction = -1 | 1;
type Drag = {
  id: number; generation: number; x: number; y: number;
  position: number; duration: number; volume: number; brightness?: number;
  mode?: "seek" | "brightness" | "volume" | "fullscreen" | "subtitle" | "ignore";
  subtitleBottom?: number;
  target?: number;
};

const percent = (value: number) => Math.round(Math.max(0, Math.min(100, value)));

export function PlayerGestures(props: {
  frame: PlayerState; ready: boolean; live?: boolean; playing: boolean; width: number; height: number;
  fullscreen: boolean; controlsVisible: boolean; menuOpen: boolean;
  locked: boolean; toggleLock?: () => void;
  settings?: PlayerSettings; speed: number; volume: number; shortcutsDisabled?: boolean;
  toggleControls: () => void; toggle: () => void; fullscreenToggle?: () => void;
  seek: (generation: number, positionMs: number) => void;
  preview: (positionMs?: number) => void; changeBrightness: (value: number) => void;
  pickOwner?: string;
  pick: (request: number, x: number, y: number) => void;
  openHit: (hit: Hit, anchor: PressEvent["pagePosition"]) => void;
  zoom: number; changeZoom: (scale: number) => void;
  subtitleBounds: () => Bounds | undefined;
  previewSubtitle: (bottom?: number) => void;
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
  let pinch: { distance: number; zoom: number } | undefined;
  let drag: Drag | undefined;
  let suppressTap = false;
  let brightness: number | undefined;
  let wheelVolume: number | undefined;
  let held: { generation: number; speed: number } | undefined;
  let dismiss: ReturnType<typeof setTimeout> | undefined;
  let first: { position: PressEvent["position"]; timer: ReturnType<typeof setTimeout>;
    request?: number; hit?: Hit } | undefined;
  cleanup(host.on("preview.danmaku-hit", (value) => {
    const row = value as Hit;
    if (!first?.request || !row || row.danmakuRequest !== first.request || row.generation !== generation()) return;
    if (typeof row.id === "string" && /^\d+$/.test(row.id) && typeof row.text === "string" &&
        typeof row.mine === "boolean" && Number.isFinite(row.ms) && row.ms >= 0) first.hit = row;
  }));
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
    pinch = undefined;
    if (drag) suppressTap = true;
    drag = undefined;
    props.preview();
    props.previewSubtitle();
    wheelVolume = undefined;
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
    props.width;
    props.height;
    props.fullscreen;
    props.locked;
    lifecycle();
    focused();
    props.menuOpen;
    props.pickOwner;
    cleanup(reset);
  });
  effect(() => { if (!props.playing) release(); });

  const hold = () => {
    clearTap();
    const owner = generation();
    if (owner === undefined || props.locked || props.live || !props.playing || held || suppressTap || drag?.mode) return;
    drag = undefined;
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
  const press = ({ position, pagePosition, clickCount }: PressEvent) => {
    if (suppressTap && clickCount !== 0) return;
    if (props.locked) return props.toggleControls();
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
      const request = !desktop && props.pickOwner && props.width && props.height ? ++nextPick : undefined;
      first = { position, request, timer: setTimeout(() => {
        const hit = first?.hit;
        first = undefined;
        if (desktop) single();
        else if (hit && props.pickOwner) props.openHit(hit, pagePosition);
      }, 260) };
      if (request) props.pick(request, position.x / props.width, position.y / props.height);
      return;
    }
    if (desktop) return props.fullscreenToggle?.();
    props.toggleControls();
    if (side && settings().enableQuickDouble && props.frame.durationMs > 0) queueJump(side);
    else toggle();
  };

  const setVolume = (value: number) => {
    if (!props.changeVolume || !props.ready) return;
    if (props.volume !== value) props.changeVolume(value);
    tell(`音量 ${value}%`);
  };
  const span = ([a, b]: GestureResponderEvent["touches"]) => Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
  const resize = (scale: number) => {
    if (!props.ready || props.locked || props.menuOpen || !Number.isFinite(scale)) return;
    const min = settings().enableShrinkVideoSize ? 0.75 : 1;
    const value = Math.round(Math.max(min, Math.min(2, scale)) * 100) / 100;
    props.changeZoom(value);
    tell(`画面 ${Math.round(value * 100)}%`);
  };
  const start = (event: GestureResponderEvent) => {
    const { identifier, locationX: x, locationY: y } = event;
    if (event.touches.length > 1) {
      reset();
      suppressTap = true;
      if (event.touches.length === 2 && props.ready && !props.locked && !props.menuOpen) {
        const distance = span(event.touches);
        if (distance > 0) pinch = { distance, zoom: props.zoom };
      }
      return;
    }
    suppressTap = false;
    const owner = generation();
    if (owner === undefined || props.locked || props.menuOpen || !props.width || !props.height) return;
    // Leave the edges to system navigation and the player's own controls.
    if (!desktop && Math.min(x, y, props.width - x, props.height - y) < 25) return;
    drag = { id: identifier, generation: owner, x, y, position: props.frame.positionMs,
      duration: props.frame.durationMs, volume: props.volume, brightness: brightness ?? props.frame.brightness };
    const bounds = settings().enableDragSubtitle && props.subtitleBounds();
    if (bounds && x >= bounds.origin.x && x < bounds.origin.x + bounds.size.width &&
        y >= bounds.origin.y && y < bounds.origin.y + bounds.size.height) {
      drag.subtitleBottom = props.height - bounds.origin.y - bounds.size.height;
    }
  };
  const dragMode = (start: Drag, dx: number, dy: number): Drag["mode"] => {
    const options = settings();
    if (Math.abs(dx) > 3 * Math.abs(dy)) {
      return !props.live && start.duration > 0 && options.sliderOffset ? "seek" : "ignore";
    }
    if (Math.abs(dy) <= 3 * Math.abs(dx)) return;
    if (start.subtitleBottom !== undefined) return "subtitle";
    if (start.x >= props.width / 3 && start.x < props.width * 2 / 3) {
      return options.enableSlideFS && props.fullscreenToggle ? "fullscreen" : "ignore";
    }
    if (!options.enableSlideVolumeBrightness) return "ignore";
    if (!desktop && start.x < props.width / 3) return start.brightness === undefined ? "ignore" : "brightness";
    return props.changeVolume ? "volume" : "ignore";
  };
  const move = (event: GestureResponderEvent) => {
    if (pinch) {
      if (event.touches.length !== 2) return reset();
      resize(pinch.zoom * span(event.touches) / pinch.distance);
      return;
    }
    if (!drag) return;
    if (event.touches.length > 1 || event.identifier !== drag.id || drag.generation !== generation()) return reset();
    const { locationX: x, locationY: y } = event;
    const dx = x - drag.x, dy = y - drag.y;
    if (!drag.mode) {
      if (Math.hypot(dx, dy) < 8) return;
      clearTap();
      clearJumps();
      suppressTap = true;
      drag.mode = dragMode(drag, dx, dy);
    }
    switch (drag.mode) {
      case "subtitle": {
        const bounds = props.subtitleBounds();
        if (!bounds) return reset();
        drag.target = Math.max(0, Math.min(200, Math.floor(props.height - bounds.size.height),
          Math.round(drag.subtitleBottom! - dy)));
        props.previewSubtitle(drag.target);
        break;
      }
      case "seek": {
        clearTimeout(dismiss);
        if (y <= props.height / 8 && (x <= props.width / 8 || x >= props.width * 7 / 8)) {
          drag.target = undefined;
          props.preview();
          feedback.set("松开手指，取消进退");
          return;
        }
        // A moving playback clock must never change the origin of an active drag.
        const options = settings();
        const span = options.sliderOffset * (options.useRelativeSlide ? drag.duration / 100 : 1000);
        drag.target = Math.max(0, Math.min(drag.duration, drag.position + Math.round(dx * span / props.width)));
        props.preview(drag.target);
        feedback.set(`${playbackTime(drag.target)} / ${playbackTime(drag.duration)}`);
        break;
      }
      case "volume":
        setVolume(percent(drag.volume - dy * 200 / props.height));
        break;
      case "brightness": {
        const value = percent(drag.brightness! - dy * 100 / (3 * props.height));
        if (brightness !== value) props.changeBrightness(value);
        brightness = value;
        tell(`亮度 ${value}%`);
        break;
      }
      case "fullscreen": {
        const enter = (dy < 0) !== settings().fullScreenGestureReverse;
        drag.mode = "ignore";
        if (enter !== props.fullscreen) props.fullscreenToggle?.();
        break;
      }
    }
  };
  const end = (event: GestureResponderEvent) => {
    pinch = undefined;
    if (drag?.mode === "subtitle") {
      move(event);
      props.previewSubtitle();
      if (drag?.target !== undefined && drag.generation === generation() && settings().enableDragSubtitle) {
        props.settings?.change({ subtitlePaddingB: drag.target });
      }
    }
    if (drag?.mode === "seek") {
      move(event);
      props.preview();
      if (drag?.target !== undefined && drag.generation === generation()) {
        props.seek(drag.generation, drag.target);
        tell(`已跳转至 ${playbackTime(drag.target)}`);
      } else feedback.set("");
    }
    drag = undefined;
  };
  const setSpeed = (rate: number) => {
    release();
    props.changeSpeed?.(rate);
    tell(`${rate}× 播放`);
  };
  effect(() => {
    if (!props.ready || !settings().keyboardControl || props.shortcutsDisabled || props.menuOpen) return;
    const options = { when: "notEditing", overFocused: "pointer" } as const;
    if (props.locked && props.toggleLock) {
      cleanup(keymap.bind({ l: props.toggleLock, escape: props.toggleLock }, options));
      return;
    }
    const keys: Record<string, () => void> = { space: toggle };
    if (props.toggleLock) keys.l = props.toggleLock;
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
    if (props.changeVolume) cleanup(keymap.bind({ up: () => setVolume(percent(props.volume + 10)),
      down: () => setVolume(percent(props.volume - 10)) },
      { ...options, repeat: true }));
  });

  return <View role="button" testID={props.fullscreen ? "fullscreen-surface" : "player-surface"}
    accessibilityLabel={props.locked ? (props.controlsVisible ? "隐藏解锁按钮" : "显示解锁按钮") :
      desktop ? (props.playing ? "点击画面暂停" : "点击画面播放") :
      props.controlsVisible ? "隐藏播放控件" : "显示播放控件"}
    onPress={press} onLongPress={hold} onPressUp={release}
    onTouchStart={start} onTouchMove={move} onTouchEnd={end} onTouchCancel={reset}
    onPanStart={clearTap} onPanEnd={({ cancelled }) => { if (cancelled) reset(); }}
    onMouseUp={({ button }) => {
      if (desktop && !props.locked && !props.menuOpen && (button === "middle" || button === "right")) props.fullscreenToggle?.();
    }}
    onPinch={({ delta }) => resize(props.zoom * (1 + delta))}
    onWheel={({ delta, deltaMode, modifiers }) => {
      if (modifiers.control && delta.y) {
        resize(props.zoom * Math.exp(-delta.y * (deltaMode === "lines" ? 0.1 : 0.005)));
        return;
      }
      if (!delta.y || !props.changeVolume || !props.ready || props.locked || props.menuOpen) return;
      if (wheelVolume === undefined || Math.round(wheelVolume) !== props.volume) wheelVolume = props.volume;
      wheelVolume = Math.max(0, Math.min(100, wheelVolume - delta.y * (deltaMode === "lines" ? 5 : 1 / 40)));
      setVolume(Math.round(wheelVolume));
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
