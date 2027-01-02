import { Hint } from "./Hint";
import { batch, cleanup, computed, createMotion, effect, host, nativeComponent, Overlay, pixelRatio, platform, Scroll, signal, Text, View,
  type Bounds, type JSX, type NativeComponentRef, type ViewRef } from "nsh";
import { currentWindow, isAvailable as desktopWindowAvailable } from "nsh/desktop";
import { Button } from "nsh/base";
import { SleepMenu, type SleepTimer } from "./SleepTimer";
import { PlaybackInfo } from "./PlaybackInfo";
import { createPlaybackRange } from "./PlaybackRange";
import { createSeekUndo } from "./SeekUndo";
import { TimeSeek } from "./TimeSeek";
import { initialFit, pictureBounds, VideoFitMenu } from "./VideoFit";
import { Action, BackButton, color, playbackTime, showScrollbars } from "./Controls";
import { danmakuControl } from "./Danmaku";
import { qualityLabel, type PlayerSettings } from "./PlayerSettings";
import type { PlaybackOrder } from "./PlaybackOrder";
import type { LiveLines } from "./PlaybackSession";
import { PlaybackOrderMenu, PlaylistPanel } from "./PlaybackOrderMenu";
import { createDanmakuDraft, DanmakuPanel, type Row } from "./DanmakuPanel";
import { DanmakuMenu } from "./DanmakuMenu";
import { CompactProgress, ControlShade, MediaSlider, PlayerButton } from "./PlayerControls";
import { PlayerGestures } from "./PlayerGestures";
import { SpeedInput } from "./SpeedInput";
import { SubtitleMenu, subtitleStyle } from "./Subtitles";
import { ChapterButton, ChapterPanel } from "./Chapters";
import { chapterAt, type PlaybackMetadata } from "./PlaybackMetadata";

export type LoadRequest = {
  ticket: number; positionMs: number; autoplay: boolean; speed: number;
  quality?: number; qualities?: number[]; title?: string; volume?: number;
};
export type PlayerState = {
  generation: number;
  source: string;
  ready: boolean;
  playing: boolean;
  playWhenReady?: boolean;
  buffering?: boolean;
  ended?: boolean;
  durationMs: number;
  videoWidth?: number;
  videoHeight?: number;
  brightness?: number;
  systemMuted?: boolean;
  bufferedMs?: number;
  positionMs: number;
  message: string;
  failed: boolean;
};

function isPlayerState(data: unknown): data is PlayerState {
  return !!data && typeof data === "object" &&
    "generation" in data && typeof data.generation === "number" &&
    "source" in data && typeof data.source === "string" &&
    "ready" in data && typeof data.ready === "boolean" &&
    "playing" in data && typeof data.playing === "boolean" &&
    (!("playWhenReady" in data) || typeof data.playWhenReady === "boolean") &&
    (!("systemMuted" in data) || typeof data.systemMuted === "boolean") &&
    (!("buffering" in data) || typeof data.buffering === "boolean") &&
    (!("ended" in data) || typeof data.ended === "boolean") &&
    "durationMs" in data && typeof data.durationMs === "number" && Number.isFinite(data.durationMs) &&
    "positionMs" in data && typeof data.positionMs === "number" && Number.isFinite(data.positionMs) &&
    (!("videoWidth" in data) || typeof data.videoWidth === "number") &&
    (!("videoHeight" in data) || typeof data.videoHeight === "number") &&
    (!("brightness" in data) || (typeof data.brightness === "number" && data.brightness >= 0 && data.brightness <= 100)) &&
    (!("bufferedMs" in data) || typeof data.bufferedMs === "number") &&
    "message" in data && typeof data.message === "string" &&
    "failed" in data && typeof data.failed === "boolean";
}

const VideoSurface = nativeComponent<{ plan: LoadRequest | null }>(
  "piliaurora.fixture-player", { props: ["plan"] },
);

const liveQualities: Record<number, string> = {
  80: "流畅", 150: "高清", 250: "超清", 400: "蓝光", 10000: "原画", 15000: "2K", 20000: "4K", 25000: "4K 原画", 30000: "杜比",
};

type Panel = "liveLine" | "quality" | "speed" | "volume" | "subtitles" | "chapters" | "playlist" | "danmaku" | "messages" | "compose" | "time" | "order" | "fit" | "sleep" | "info";
export type DanmakuActions = { compose: () => void; toggle: () => void };

export function Player(props: {
  width: number;
  height?: number;
  headerRatio?: number;
  onPortrait?: (value: boolean) => void;
  windowTools?: () => JSX.Element;
  actions?: () => JSX.Element;
  actionOpen?: boolean;
  online?: string;
  fixture?: boolean;
  live?: boolean;
  offline?: boolean;
  plan?: LoadRequest;
  disabled?: boolean;
  fullScreen?: boolean;
  back?: () => void;
  message?: string;
  retry?: () => void;
  shortcutsDisabled?: boolean;
  registerDanmaku?: (actions?: DanmakuActions) => void;
  registerBack?: (handler: (() => void) | null) => void;
  toggleFullscreen?: () => void;
  speed?: number;
  onSpeed?: (speed: number) => void;
  onQuality?: (quality: number) => void;
  liveLines?: LiveLines;
  onLiveLine?: (line: number) => void;
  metadata?: PlaybackMetadata;
  mainRevision?: number;
  settings?: PlayerSettings;
  order?: PlaybackOrder;
  sleep?: SleepTimer;
  compact?: boolean;
  enterPip?: () => void;
  detach?: () => void;
  initialVolume?: number;
  onVolume?: (volume: number) => void;
  onState?: (state: PlayerState) => boolean;
}) {
  const window = currentWindow();
  const supportsOrder = () => !!props.settings && !!props.order && !props.live && !props.fixture;
  const supportsDanmaku = () => !!props.settings && !props.fixture && !props.offline && !props.live;
  const enabled = () => !!props.settings?.danmaku().enableShowDanmaku;
  const panel = signal<Panel | null>(null);
  const hit = signal<Row & { owner: string; generation: number; anchor: { x: number; y: number } }>();
  const sheetOpen = () => panel() === "info" || panel() === "chapters" || panel() === "playlist";
  const playlist = () => props.order?.currentQueue();
  const volume = signal(props.initialVolume ?? 100);
  let lastVolume = volume() || 100;
  const player = signal<PlayerState>({
    generation: 0,
    source: "primary",
    ready: false,
    playing: false,
    durationMs: 0,
    positionMs: 0,
    message: props.fixture ? "正在打开本地双轨样片…" : "",
    failed: false,
  });
  const ready = computed(() => !props.disabled && player().ready && !player().failed &&
    (!props.live || !player().ended) &&
    (props.fixture || player().generation === props.plan?.ticket));
  const playing = computed(() => ready() && !player().ended && (player().playWhenReady ?? player().playing));
  const target = () => props.metadata?.target();
  const subtitle = computed(() => ready() ? props.metadata?.textAt(player().positionMs) ?? "" : "");
  const subtitlePreview = signal<number>();
  let subtitleBounds: Bounds | undefined;
  const duration = computed(() => ready() ? player().durationMs : 0);
  const chapters = computed(() => {
    if (!props.settings?.controls().showViewPoints || !duration()) return [];
    return (props.metadata?.data()?.chapters ?? []).filter((item) => item.startMs < duration())
      .map((item) => item.endMs <= duration() ? item : { ...item, endMs: duration() });
  });
  const marked = computed(() => props.metadata?.markers() && chapters().length ? chapters() : undefined);
  const toggleMarks = () => props.metadata?.markers.set(!props.metadata.markers());
  const seekGeneration = computed(() => ready() && player().durationMs > 0 ? player().generation : undefined);
  const seekGenerations = computed(() => {
    const generation = seekGeneration();
    return generation === undefined ? [] : [generation];
  });
  const hasAlternate = props.fixture && host.params.fixtureAlternate === true;
  let surface: NativeComponentRef | undefined;
  const command = (name: "toggle" | "switch-source") => {
    const state = player();
    if (!ready()) return;
    props.order?.cancel();
    surface?.command(name, { generation: state.generation });
  };
  const extras = signal(false);
  const collapse = () => { extras.set(false); panel.set(null); };
  const choosingLine = () => panel() === "liveLine" && !!props.liveLines && !!props.live && !props.disabled;
  effect(() => { if (panel() === "liveLine" && !choosingLine()) collapse(); });
  const draftOwner = computed(() => [player().generation, target()?.cid, props.mainRevision].join(":"));
  let draft: ReturnType<typeof createDanmakuDraft> | undefined;
  function currentDraft() {
    const owner = draftOwner();
    if (draft?.owner !== owner) draft = createDanmakuDraft(owner);
    return draft;
  }
  let resumeOwner: string | undefined;
  let composePosition = 0;
  function compose() {
    if (!ready() || !target()) return;
    composePosition = player().positionMs;
    if (playing() && props.mainRevision !== undefined) {
      resumeOwner = draftOwner();
      surface?.command("set-playing", { generation: player().generation, playing: false });
    }
    panel.set("compose");
  }
  effect(() => {
    const owner = draftOwner();
    if (!ready() || player().ended || owner !== resumeOwner) resumeOwner = undefined;
    if (draft && draft.owner !== owner) {
      draft = undefined;
      if (panel() === "compose") collapse();
    }
    if (panel() !== "compose" && resumeOwner !== undefined) {
      resumeOwner = undefined;
      surface?.command("set-playing", { generation: player().generation, playing: true });
    }
  });
  const menuOpen = computed(() => extras() || panel() !== null);
  const togglePanel = (next: Panel) =>
    panel.set(panel() === next ? null : next);
  const range = createPlaybackRange();
  const undo = createSeekUndo();
  cleanup(undo.clear);
  effect(() => { if (seekGeneration() === undefined || props.live) undo.clear(); });
  const preview = signal<number>();
  const position = () => preview() ?? player().positionMs;
  const currentChapter = computed(() => marked()?.[chapterAt(chapters(), position())]?.title);
  const seek = (generation: number, positionMs: number, offerUndo = true) => {
    if (seekGeneration() !== generation || props.live) return;
    props.order?.cancel();
    range.manual(positionMs);
    if (offerUndo) undo.begin(player(), positionMs);
    else undo.clear();
    surface?.command("seek", { generation, positionMs });
  };
  const undoSeek = () => {
    const jump = undo.offer();
    if (jump) seek(jump.generation, jump.from, false);
  };
  const setVolume = (value: number) => {
    if (!ready()) return;
    if (value > 0) lastVolume = value;
    volume.set(value);
    surface?.command("volume", { generation: player().generation, volume: value });
    props.onVolume?.(value);
  };
  const toggleMute = () => setVolume(volume() === 0 ? lastVolume : 0);
  const setBrightness = (brightness: number) => {
    if (ready()) surface?.command("brightness", { generation: player().generation, brightness });
  };
  const toggleDanmaku = () => {
    if (ready() && supportsDanmaku()) props.settings?.change({ enableShowDanmaku: !enabled() });
  };
  const sendSpeed = (generation: number, speed: number) => {
    if (generation === player().generation) surface?.command("speed", { generation, speed });
  };
  const changeSpeed = (speed: number) => {
    if (!ready() || props.live) return;
    sendSpeed(player().generation, speed);
    props.onSpeed?.(speed);
  };
  let lastEvent = "";
  cleanup(host.on("preview.player-state", (data) => batch(() => {
    if (!isPlayerState(data)) return;
    if (props.fixture ? data.generation < player().generation : !props.onState?.(data)) return;
    if (!props.fixture) {
      const event = data.failed ? "failed" : data.ended ? "ended" : data.buffering ? "buffering" :
        !data.ready ? "loading" : data.playing ? "playing" : "paused";
      const key = data.generation + ":" + event;
      if (key !== lastEvent) {
        lastEvent = key;
        void host.call("profile.command", { action: "playerEvent", event }).catch(() => {});
      }
    }
    // Apply the first frame's aspect and automatic fullscreen together. A portrait
    // video should never request a landscape rotation while its size propagates.
    const { videoWidth = 0, videoHeight = 0 } = data;
    if (data.ready && !data.failed && videoWidth > 0 && videoHeight > 0) props.onPortrait?.(videoHeight > videoWidth);
    if (data.generation !== player().generation) collapse();
    player.set(data);
    undo.observe(data);
    if (props.sleep?.observe(data, () => surface?.command("pause", { generation: data.generation }))) {
      resumeOwner = undefined;
      range.clear();
      props.order?.stop();
    } else if (!range.observe(data, (ms) => seek(data.generation, ms, false))) {
      props.order?.observe(data, () => command("toggle"), finish);
    }
  })));
  const viewport = signal({ width: 0, height: 0 });
  const fitGeneration = computed(() => ready() ? player().generation : undefined);
  const zoom = signal(1);
  effect(() => {
    fitGeneration();
    props.compact;
    zoom.set(1);
  });
  effect(() => {
    if (props.settings?.controls().enableShrinkVideoSize === false && zoom() < 1) zoom.set(1);
  });
  const pictureWidth = computed(() => player().videoWidth ?? 0);
  const pictureHeight = computed(() => player().videoHeight ?? 0);
  const explicit = signal<{ generation: number; mode: number }>();
  const fit = computed(() => {
    const choice = explicit();
    const mode = props.settings?.fit() ?? choice?.mode ?? 1;
    return choice?.generation === player().generation && choice.mode === mode
      ? mode : initialFit(mode, pictureWidth(), pictureHeight());
  });
  effect(() => {
    const generation = fitGeneration();
    if (generation === undefined) return;
    const { width, height } = viewport();
    const bounds = pictureBounds(fit(), pictureWidth(), pictureHeight(), width * pixelRatio(), height * pixelRatio(), zoom());
    if (bounds) surface?.command("fit", { generation, ...bounds });
  });
  const barWidth = signal(props.width);
  let bar: ViewRef | undefined;
  const narrow = () => barWidth() < (props.live ? 612 : props.offline ? 536 : chapters().length ? 744 : 700);
  const showSpeed = () => barWidth() >= 356;
  const fullscreen = computed(() => !!props.fullScreen || window.state()?.mode === "fullScreen");
  const toggleFullscreen = () => {
    collapse();
    if (props.toggleFullscreen) props.toggleFullscreen();
    else window.setMode(fullscreen() ? "normal" : "fullScreen");
  };
  const canFullscreen = () => desktopWindowAvailable || !!props.toggleFullscreen;
  const height = () => props.windowTools ? "100%" : props.height;
  const visible = signal(true);
  effect(() => {
    if (!props.registerDanmaku || !ready() || !supportsDanmaku() || !target() || props.compact || fullscreen()) return;
    props.registerDanmaku({
      compose: () => {
        visible.set(true);
        extras.set(false);
        compose();
      },
      toggle: toggleDanmaku,
    });
    cleanup(() => props.registerDanmaku?.());
  });
  const canLock = computed(() => fullscreen() && !props.compact && ready() && (props.settings?.controls().showFsLockBtn ?? true));
  const locked = signal(false);
  const toggleLock = () => {
    collapse();
    visible.set(locked());
    locked.set(!locked());
  };
  function finish() {
    locked.set(false);
    visible.set(true);
    if (!props.compact && fullscreen() && props.settings?.controls().enableAutoExit) toggleFullscreen();
  }
  effect(() => { if (!canLock()) locked.set(false); });
  effect(() => {
    const handler = locked() ? toggleLock : sheetOpen() || panel() === "time" || panel() === "compose" || choosingLine() || hit() ? collapse : null;
    props.registerBack?.(handler);
    cleanup(() => props.registerBack?.(null));
  });
  const touching = signal(false);
  const folded = () => (props.headerRatio ?? 0) >= 0.25;
  const resumeLabel = () => player().ended ? "重新播放" : player().positionMs > 0 ? "继续播放" : "立即播放";
  const showControls = () => !props.compact && !folded() && !locked() &&
    (visible() || !!props.retry || !!props.settings?.error() || !!props.order?.pending());
  const controlsMotion = createMotion();
  effect(() => {
    if (showControls()) void controlsMotion.play("fadeIn", { duration: 150 });
  });
  const showProgress = () => {
    if (props.compact || folded() || props.live || seekGeneration() === undefined || showControls()) return false;
    const mode = props.settings?.controls().btmProgressBehavior ?? 0;
    return mode === 0 || (mode === 2 && fullscreen()) || (mode === 3 && !fullscreen());
  };
  let hide: ReturnType<typeof setTimeout> | undefined;
  const scheduleHide = () => {
    clearTimeout(hide);
    if (!visible() || props.actionOpen || (!playing() && !locked()) || menuOpen() || touching() || props.compact) return;
    hide = setTimeout(() => visible.set(false), props.settings?.controls().enableLongShowControl ? 30000 : 3000);
  };
  effect(scheduleHide);
  cleanup(() => clearTimeout(hide));
  const mouseMove = () => {
    if (!desktopWindowAvailable) return;
    visible.set(true);
    scheduleHide();
  };
  const toggleControls = () => {
    collapse();
    visible.set(!visible());
  };
  // System Back and PiP can change presentation without pressing a toolbar button.
  const presentation = computed(() => props.compact ? "pip" : fullscreen() ? "fullscreen" : "inline");
  effect(() => {
    visible.set(presentation() === "inline" || desktopWindowAvailable);
    touching.set(false);
    collapse();
  });
  effect(() => {
    if (!playing() && !fullscreen()) visible.set(true);
  });

  // Don't resend the overlay configuration on every media clock tick.
  const overlayGeneration = computed(() => supportsDanmaku() && ready() ? player().generation : undefined);
  effect(() => {
    const generation = overlayGeneration();
    if (generation === undefined || !props.settings) return;
    surface?.command("danmaku", { generation,
      ...danmakuControl(props.settings.danmaku(), fullscreen(), !!props.compact) });
  });

  const pickOwner = computed(() => platform.os === "android" && overlayGeneration() !== undefined &&
    enabled() && props.settings?.controls().enableTapDm && target() && !props.compact && !props.actionOpen
      ? draftOwner() : undefined);
  effect(() => {
    const row = hit();
    if (!row) return;
    if (panel() !== "messages" || row.owner !== pickOwner()) {
      if (panel() === "messages") collapse();
      hit.set(undefined);
    }
  });
  effect(() => {
    const row = hit();
    if (row) cleanup(() => surface?.command("hold-danmaku", { generation: row.generation, request: 0 }));
  });

  function FitButton(button: { overlay?: boolean }) {
    return <PlayerButton overlay={button.overlay} label="画面比例" icon="fit" disabled={!ready()} selected={panel() === "fit"}
      run={() => togglePanel("fit")} />;
  }
  function SecondaryControls(controls: { overlay?: boolean }) {
    return <>
      {supportsOrder() && <PlayerButton overlay={controls.overlay} label="播放顺序" icon={narrow() ? undefined : "order"} text="播放顺序"
        disabled={!ready()} selected={panel() === "order"} run={() => togglePanel("order")} />}
      {supportsDanmaku() && <PlayerButton overlay={controls.overlay} label="弹幕设置" icon={narrow() ? undefined : "tune"}
        text="弹幕设置" disabled={!ready()} selected={panel() === "danmaku"}
        run={() => togglePanel("danmaku")} />}
      {narrow() && supportsDanmaku() && target() &&
        <PlayerButton label="快捷发弹幕" text="发弹幕" disabled={!ready()} run={compose} />}
      {props.plan?.quality !== undefined &&
        <PlayerButton overlay={controls.overlay} label="选择画质" text={qualityLabel(props.plan.quality)} disabled={!ready()}
          selected={panel() === "quality"} run={() => togglePanel("quality")} />}
      {!!chapters().length && <ChapterButton compact={narrow()} visible={!!marked()} toggle={toggleMarks}
        open={() => togglePanel("chapters")} />}
      {target() && <PlayerButton overlay={controls.overlay} label={props.metadata?.active() ? "字幕已开" : "字幕"} icon="captions"
        selected={panel() === "subtitles" || !!props.metadata?.active()} disabled={!ready()} run={() => {
          togglePanel("subtitles");
          if (panel() === "subtitles" && !props.metadata?.data()) void props.metadata?.refresh();
        }} />}
      <PlayerButton overlay={controls.overlay} label="播放音量" icon={volume() === 0 ? "mute" : "volume"}
        selected={panel() === "volume"} disabled={!ready()} run={() => togglePanel("volume")} />
      <FitButton overlay={controls.overlay} />
      {props.sleep && <PlayerButton overlay={controls.overlay} label="定时暂停" icon={narrow() ? undefined : "timer"} text="定时暂停"
        disabled={!ready()} selected={panel() === "sleep" || props.sleep.active()} run={() => togglePanel("sleep")} />}
      <PlayerButton overlay={controls.overlay} label="播放信息" icon={narrow() ? undefined : "info"} text="播放信息" disabled={!ready()}
        selected={panel() === "info"} run={() => togglePanel("info")} />
      {props.enterPip && <PlayerButton overlay={controls.overlay} label="画中画" icon="pip" disabled={!ready()} run={props.enterPip} />}
      {props.detach && <PlayerButton overlay={controls.overlay} label="独立播放" icon="detach" disabled={!ready()} run={props.detach} />}
    </>;
  }
  const sourceLabel = () => player().source === "primary" ? "样片 A" : "样片 B";

  return (
    <View style={{ position: "relative", gap: props.fixture ? 8 : 0, ...(props.windowTools ? { flex: 1 } : {}) }}>
      <View testID="player-viewport"
        onLayout={({ bounds }) => viewport.set(bounds.size)}
        onMouseMove={mouseMove}
        onTouchStartCapture={() => touching.set(true)} onTouchEndCapture={() => touching.set(false)}
        onTouchCancelCapture={() => touching.set(false)}
        style={{
          position: "relative", alignSelf: "center",
          width: props.width || "100%", backgroundColor: "#000000",
          ...(height() ? { height: height() } : { aspectRatio: 16 / 9 }),
        }}
      >
        <VideoSurface
          ref={(node) => (surface = node)}
          plan={props.plan ?? null}
          style={{ width: "100%", height: "100%" }}
        />
        {!!subtitle() && (
          <Text testID="player-subtitle" onLayout={({ bounds }) => { subtitleBounds = bounds; }} style={{
            ...subtitleStyle(props.settings?.controls(), fullscreen(), showControls(), viewport(), subtitlePreview()),
            position: "absolute",
            alignSelf: "center", textAlign: "center", paddingHorizontal: 8,
            color: "#ffffff", pointerEvents: "none",
          }}>{subtitle()}</Text>
        )}
        {props.fixture && (
          <>
            <Text style={{
              position: "absolute", bottom: showControls() ? 84 : 12, alignSelf: "center",
              paddingHorizontal: 8, color: "#ffffff", backgroundColor: "#000000",
            }}>
              字幕叠放测试
            </Text>
            <Text style={{ position: "absolute", top: 12, left: 24, color: "#ffffff" }}>
              弹幕叠放测试
            </Text>
          </>
        )}
        {!props.compact && !folded() && <PlayerGestures frame={player()} ready={ready()} playing={playing()} live={props.live}
          pickOwner={pickOwner()}
          pick={(request, x, y) => surface?.command("pick-danmaku", { generation: player().generation, request, x, y })}
          openHit={(row, anchor) => batch(() => {
            surface?.command("hold-danmaku", { generation: row.generation, request: row.danmakuRequest });
            hit.set({ ...row, anchor, owner: draftOwner() });
            visible.set(false);
            panel.set("messages");
          })}
          zoom={zoom()} changeZoom={zoom.set}
          subtitleBounds={() => subtitle() ? subtitleBounds : undefined}
          previewSubtitle={(bottom) => subtitlePreview.set(bottom)}
          width={viewport().width} height={viewport().height} settings={props.settings} speed={props.speed ?? 1} volume={volume()}
          fullscreen={fullscreen()} controlsVisible={locked() ? visible() : showControls()} menuOpen={menuOpen()}
          locked={locked()} toggleLock={canLock() ? toggleLock : undefined}
          toggleControls={toggleControls} toggle={() => command("toggle")} shortcutsDisabled={props.shortcutsDisabled}
          fullscreenToggle={canFullscreen() ? toggleFullscreen : undefined} seek={seek} temporarySpeed={sendSpeed}
          preview={(ms) => preview.set(ms)} changeBrightness={setBrightness}
          changeSpeed={props.onSpeed ? changeSpeed : undefined} changeVolume={props.fixture ? undefined : setVolume}
          toggleMute={props.fixture ? undefined : toggleMute} toggleDanmaku={supportsDanmaku() ? toggleDanmaku : undefined}
          step={supportsOrder() ? (direction) => { if (props.order?.canStep(direction)) props.order.step(direction); } : undefined}
          detach={props.detach} />}
        {undo.offer() && !props.compact && !folded() && !locked() && !menuOpen() && ready() &&
          <View style={{ position: "absolute", bottom: 78, right: 12, borderRadius: 16, backgroundColor: "#00000099",
            marginRight: "env(safe-area-inset-right)", marginBottom: fullscreen() ? "env(safe-area-inset-bottom)" : 0 }}>
            <PlayerButton overlay label="撤销跳转" text={`撤销跳转 · ${playbackTime(undo.offer()!.from)}`} run={undoSeek} />
          </View>}
        {zoom() !== 1 && !undo.offer() && !props.compact && !folded() && !locked() && !menuOpen() && ready() &&
          <View style={{ position: "absolute", top: "50%", marginTop: -22, right: 12,
            marginRight: "env(safe-area-inset-right)", borderRadius: 16, backgroundColor: "#00000099" }}>
            <PlayerButton overlay label="还原画面" text={`还原 · ${Math.round(zoom() * 100)}%`} run={() => zoom.set(1)} />
          </View>}
        {showProgress() && <CompactProgress position={position()} duration={duration()} buffered={player().bufferedMs} chapters={marked()} />}
        {canLock() && visible() && !menuOpen() && <View style={{ position: "absolute", top: "50%", marginTop: -22,
          left: 20, marginLeft: "env(safe-area-inset-left)", borderRadius: 12, backgroundColor: "#00000060" }}>
          <PlayerButton overlay label={locked() ? "解锁" : "锁定"} icon={locked() ? "lock" : "unlock"} run={toggleLock} />
        </View>}
        {showControls() && (props.back || props.windowTools || (props.fixture && props.enterPip)) && <View testID="player-header" style={{ opacity: controlsMotion.opacity,
          position: "absolute", top: 0, left: 0, right: 0, pointerEvents: "box-none",
          flexDirection: "row", alignItems: "center", gap: 8,
          paddingLeft: fullscreen() ? "calc(env(safe-area-inset-left) + 12px)" : 4,
          paddingRight: fullscreen() ? "calc(env(safe-area-inset-right) + 12px)" : 4,
          paddingTop: fullscreen() ? "env(safe-area-inset-top)" : 0 }}>
          <ControlShade top />
          {props.back && <BackButton overlay run={props.back} />}
          {props.windowTools?.()}
          {fullscreen() && <View style={{ flex: 1, minWidth: 0, pointerEvents: "none" }}>
            <Text style={{ color: "#ffffff", fontSize: 15, numberOfLines: 1 }}>{props.plan?.title ?? ""}</Text>
            {!!props.online && <Text style={{ color: "#ffffff", fontSize: 12, numberOfLines: 1 }}>{props.online}人正在看</Text>}
          </View>}
          {props.fullScreen && props.settings?.controls().showFSActionItem && props.actions &&
            <View style={barWidth() < 480 ? { position: "absolute", right: 12, marginRight: "env(safe-area-inset-right)",
              top: 46, marginTop: "env(safe-area-inset-top)", backgroundColor: "#00000066", borderRadius: 12 } : {}}>
              {props.actions()}
            </View>}
          {props.fixture && props.enterPip && <PlayerButton overlay label="画中画" icon="pip" disabled={!ready()} run={props.enterPip} />}
        </View>}
        {!props.compact && (!!props.message || props.retry) && <View style={{ position: "absolute", top: 0, bottom: 0,
          left: 12, right: 12, alignItems: "center", justifyContent: "center", pointerEvents: "box-none" }}>
          <View style={{ gap: 4, alignItems: "center", backgroundColor: "#00000099", padding: 6, borderRadius: 12,
            pointerEvents: props.retry ? "auto" : "none" }}>
            {!!props.message && <Text style={{ color: "#ffffff", fontSize: 14, textAlign: "center", numberOfLines: 3 }}>{props.message}</Text>}
            {props.retry && <Action label={props.live ? "重新连接" : "重试播放"} run={props.retry} />}
          </View>
        </View>}
        {showControls() && <View testID="player-controls" ref={(node) => { bar = node; }}
          onLayout={({ bounds }) => {
            if (bounds.size.width !== barWidth()) {
              barWidth.set(bounds.size.width);
              if (!narrow() || !panel()) extras.set(false);
            }
          }}
          style={{ position: "absolute", bottom: 0, left: 0, right: 0, opacity: controlsMotion.opacity,
            paddingLeft: props.fixture ? 0 : fullscreen() ? "calc(env(safe-area-inset-left) + 12px)" : 6,
            paddingRight: props.fixture ? 0 : fullscreen() ? "calc(env(safe-area-inset-right) + 12px)" : 6,
            paddingBottom: fullscreen() ? "calc(env(safe-area-inset-bottom) + 6px)" : 2 }}>
          <ControlShade />
          {!props.live && <View style={{ height: 36, marginBottom: -6 }}>
            <Each of={seekGenerations()} key={(generation) => generation}>
              {(item) => {
                // A new native load must retire even a gesture still held on the old thumb.
                const generation = item();
                return <MediaSlider overlay label={props.fixture ? "样片进度" : "视频进度"}
                  value={position()} max={duration()} buffered={player().bufferedMs} chapters={marked()}
                  commit={(positionMs) => seek(generation, positionMs)} />;
              }}
            </Each>
          </View>}
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <PlayerButton overlay icon={playing() ? "pause" : "play"} disabled={!ready()} run={() => command("toggle")}
              label={props.fixture ? (playing() ? "暂停样片" : "播放样片")
                : props.live ? (playing() ? "暂停直播" : "播放直播") : (playing() ? "暂停视频" : "播放视频")} />
            <View style={{ flex: 1, minWidth: 0 }}>
              {!props.live && ready() && <Button accessibilityLabel="跳转到时间" tooltip={<Hint label="跳转到时间" />}
                disabled={seekGeneration() === undefined} selected={panel() === "time"}
                onPress={() => { extras.set(false); togglePanel("time"); }}
                style={{ minHeight: 44, justifyContent: "center", borderRadius: 10 }}
                hoverStyle={{ backgroundColor: "#ffffff12" }} focusVisibleStyle={{ backgroundColor: "#ffffff30" }}>
                <Text style={{ color: panel() === "time" ? color.playerAccent : "#ffffff", fontSize: 12, numberOfLines: 1,
                  fontVariant: ["tabular-nums"] }}>{`${playbackTime(position())} / ${playbackTime(player().durationMs)}`}</Text>
                {!!currentChapter() && <Text style={{ color: "#ffffffde", fontSize: 11, numberOfLines: 1 }}>
                  {currentChapter()}
                </Text>}
              </Button>}
            </View>
            {props.fixture && <PlayerButton overlay label="播放信息" icon="info" disabled={!ready()} run={() => togglePanel("info")} />}
            {props.fixture && <FitButton overlay />}
            {hasAlternate && <PlayerButton overlay label="切换样片" text="切换样片"
              disabled={!ready()} run={() => command("switch-source")} />}
            {supportsDanmaku() &&
              <PlayerButton overlay label={enabled() ? "关闭弹幕" : "开启弹幕"} icon="danmaku"
                disabled={!ready()} selected={enabled()} run={toggleDanmaku} />}
            {props.live && props.liveLines && <PlayerButton overlay label="播放线路"
              text={"线路 " + (props.liveLines.selected + 1)} selected={choosingLine()} disabled={props.disabled}
              run={() => { extras.set(false); togglePanel("liveLine"); }} />}
            {!props.fixture && !props.live && showSpeed() &&
              <PlayerButton overlay label="播放倍速" text={`${props.speed ?? 1}×`} disabled={!ready()}
                selected={panel() === "speed"} run={() => togglePanel("speed")} />}
            {!props.fixture && (narrow() ?
              <PlayerButton overlay label="更多播放选项" icon="more" disabled={!ready()}
                selected={extras()} run={() => { panel.set(null); extras.set(!extras()); }} />
              : <SecondaryControls overlay />)}
            {canFullscreen() &&
              <PlayerButton overlay label={fullscreen() ? "退出全屏" : "全屏播放"} icon={fullscreen() ? "collapse" : "expand"}
                run={toggleFullscreen} />}
          </View>
          {!!props.settings?.error() && <Text style={{ color: "#ffffffde" }}>{props.settings!.error()}</Text>}
          {props.order?.pending() && <Action label="取消自动连播" run={props.order!.cancel} />}
          {!!props.order?.error() && <Text style={{ color: "#ffffffde" }}>{props.order!.error()}</Text>}
        </View>}
        {folded() && <View style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0,
          opacity: Math.min(1, (props.headerRatio ?? 0) * 2), backgroundColor: color.background }}>
          <View style={{ height: 56, flexDirection: "row", alignItems: "center", paddingHorizontal: 6 }}>
            {props.back && <BackButton run={props.back} />}
            <View style={{ flex: 1, alignItems: "center" }}>
              <PlayerButton selected label={resumeLabel()} text={resumeLabel()} disabled={!ready()} run={() => command("toggle")} />
            </View>
            {canFullscreen() && <PlayerButton label="全屏播放" icon="expand" run={toggleFullscreen} />}
          </View>
        </View>}
      </View>
      {props.fixture && !fullscreen() && !props.compact && <Text style={{ color: color.secondary }}>
        {hasAlternate ? `${sourceLabel()} · ${player().message}` : player().message}
      </Text>}
      {showControls() && ready() && panel() === "info" && <PlaybackInfo frame={player()}
        source={props.live ? "直播" : props.offline ? "离线视频" : props.fixture ? "本地样片" : "在线视频"}
        volume={props.fixture ? 0 : volume()} speed={props.live ? undefined : props.speed ?? 1}
        quality={props.plan?.quality === undefined ? undefined : qualityLabel(props.plan.quality)}
        close={collapse}
        request={(generation, request) => surface?.command("info", { generation, request })} />}
      {showControls() && panel() === "chapters" && !!chapters().length &&
        <Each of={seekGenerations()} key={(generation) => generation}>{(item) => {
          const generation = item();
          return <ChapterPanel chapters={chapters()} position={player().positionMs} side={barWidth() >= 680}
            visible={!!marked()} toggle={toggleMarks} close={collapse} seek={(ms) => {
              if (generation !== seekGeneration()) return;
              seek(generation, ms);
              collapse();
            }} />;
        }}</Each>}
      {showControls() && ready() && panel() === "playlist" && playlist() &&
        <PlaylistPanel order={props.order!} side={barWidth() >= 680} close={collapse} />}
      {(showControls() || !!hit() || (folded() && panel() === "compose")) && (ready() || choosingLine()) && !sheetOpen() && (panel() !== null || (narrow() && extras())) &&
        <Overlay anchor={hit()?.anchor ?? bar} placement={!hit() && (fullscreen() || props.fixture) ? "top" : "bottom"}
          margin={6} offset={hit() ? 16 : 4}
          onCancel={collapse} onPressOutside={collapse}
          style={{ width: Math.min(hit() ? 360 : 624, barWidth() - 12), backgroundColor: color.surface, borderRadius: 16,
            borderWidth: 1, borderColor: color.divider }}>
            <Scroll scrollbar={showScrollbars} style={{ maxHeight: fullscreen() ? Math.max(88, viewport().height - 112)
              : panel() === "compose" ? 308 : 236 }}
              contentStyle={{ padding: 8, gap: 4 }}>
              {panel() === "time" && <Each of={seekGenerations()} key={(generation) => generation}>
                {(item) => {
                  const generation = item();
                  return <><TimeSeek durationMs={player().durationMs} positionMs={player().positionMs}
                    close={collapse} seek={(ms) => {
                      if (generation !== seekGeneration()) return;
                      seek(generation, ms);
                      collapse();
                    }} />
                    {!props.fixture && <View style={{ gap: 4 }}>
                      <Text style={{ color: color.secondary }}>{range.start() === undefined ? "A–B 区间循环" :
                        `A ${playbackTime(range.start()!)} · ${range.end() === undefined ? "至少间隔 1 秒再设 B 点" : "B " + playbackTime(range.end()!) + " · 循环中"}`}</Text>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-around" }}>
                        <Action compact label="设为 A 点" disabled={player().durationMs - player().positionMs <= 1000}
                          run={() => range.mark(player())} />
                        <Action compact label="设为 B 点" disabled={!range.canFinish(player())} run={() => {
                          const ms = range.finish(player());
                          if (ms !== undefined) seek(generation, ms, false);
                        }} />
                        <Action compact label="清除区间" disabled={range.start() === undefined} run={range.clear} />
                      </View>
                    </View>}</>;
                }}
              </Each>}
              {panel() === "sleep" && props.sleep && <SleepMenu timer={props.sleep} live={!!props.live} close={collapse} />}
              {panel() === "fit" && <VideoFitMenu value={fit()} change={(mode) => {
                if (!ready()) return;
                zoom.set(1);
                explicit.set({ generation: player().generation, mode });
                if (props.settings && props.settings.fit() !== mode) props.settings.change({ cacheVideoFit: mode });
                collapse();
              }} />}
              {panel() === "order" && supportsOrder() && <>
                {playlist() && <Action accessibilityLabel="播放列表" label={"播放列表 · " + (props.order!.currentIndex() + 1) +
                  " / " + playlist()!.videos().length + (playlist()!.hasMore() ? "+" : "")}
                  run={() => togglePanel("playlist")} />}
                {(props.order!.canStep(-1) || props.order!.canStep(1)) &&
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <Action label="上一集" disabled={!props.order!.canStep(-1)}
                      run={() => { collapse(); props.order!.step(-1); }} />
                    <Action label="下一集" disabled={!props.order!.canStep(1)}
                      run={() => { collapse(); props.order!.step(1); }} />
                  </View>}
                <PlaybackOrderMenu value={props.order!.repeat()} queue={!!playlist()} change={(playRepeat) => {
                  props.order!.selectRepeat();
                  if (playRepeat !== props.settings!.repeat()) props.settings!.change({ playRepeat });
                  collapse();
                }} />
              </>}
              {panel() === "danmaku" && supportsDanmaku() && <>
                {target() && <View style={{ flexDirection: "row", justifyContent: "space-around" }}>
                  <Action label="弹幕列表" run={() => panel.set("messages")} />
                  <Action label="发弹幕" run={compose} />
                </View>}
                <DanmakuMenu value={props.settings!.danmaku()} change={props.settings!.change} close={collapse} />
              </>}
              {(panel() === "messages" || panel() === "compose") && supportsDanmaku() && target() &&
                <Each of={[`${player().generation}:${target()!.cid}:${props.mainRevision}`]}>{() => {
                  const generation = player().generation;
                  return <DanmakuPanel hit={hit()} target={target()!} revision={props.mainRevision} compose={panel() === "compose"}
                    listHeight={fullscreen() ? Math.max(88, viewport().height - 256) : 88}
                    draft={currentDraft()} position={panel() === "compose" ? composePosition : player().positionMs}
                    duration={player().durationMs} close={collapse}
                    seek={(ms) => { seek(generation, ms); collapse(); }} />;
                }}</Each>}
              {narrow() && extras() && (!panel() || panel() === "quality" || panel() === "volume") && <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-evenly" }}>
                {!showSpeed() && !props.live &&
                  <PlayerButton label="播放倍速" text={`${props.speed ?? 1}×`} run={() => togglePanel("speed")} />}
                <SecondaryControls />
              </View>}
              {choosingLine() && <Each of={props.liveLines!.qualities} key="index">{(quality, index) => {
                const label = () => "线路 " + (index() + 1);
                const selected = () => index() === props.liveLines?.selected;
                const detail = () => quality() ? (liveQualities[quality()!] ?? "画质 " + quality()) + " · " : "";
                return <Action label={label() + " · " + detail() + "FLV · H.264" + (selected() ? " · 当前使用" : "")}
                  accessibilityLabel={label()} selected={selected()} primary={selected()} run={() => {
                    const line = index();
                    collapse();
                    props.onLiveLine?.(line);
                  }} />;
              }}</Each>}
              {panel() === "quality" && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                  <Each of={[...(props.plan?.qualities ?? [])].reverse()}>
                    {(item) => <Action label={qualityLabel(item())} primary={item() === props.plan?.quality} selected={item() === props.plan?.quality}
                      run={() => {
                        panel.set(null);
                        if (ready() && item() !== props.plan?.quality) props.onQuality?.(item());
                      }} />}
                  </Each>
                </View>
              )}
              {panel() === "subtitles" && target() && props.metadata &&
                <SubtitleMenu metadata={props.metadata} settings={props.settings} close={collapse} />}
              {panel() === "speed" && (
                <SpeedInput values={props.settings?.controls().speedsList} value={props.speed ?? 1} change={(speed) => {
                  changeSpeed(speed);
                  panel.set(null);
                }} />
              )}
              {panel() === "volume" && (
                <View style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
                  <Action label={volume() === 0 ? "解除静音" : "静音"} run={toggleMute} />
                  <View style={{ flex: 1 }}>
                    <MediaSlider label="音量" format={(n) => `${n}%`} value={volume()} max={100} commit={setVolume} />
                  </View>
                  <Text style={{ color: color.secondary }}>{`${Math.round(volume())}%`}</Text>
                </View>
              )}
            </Scroll>
        </Overlay>}
    </View>
  );
}
