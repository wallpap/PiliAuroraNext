import { cleanup, computed, effect, host, nativeComponent, pixelRatio, Scroll, signal, Text, View, type NativeComponentRef } from "nsh";
import { currentWindow, isAvailable as desktopWindowAvailable } from "nsh/desktop";
import { Button } from "nsh/base";
import { SleepMenu, type SleepTimer } from "./SleepTimer";
import { createPlaybackRange } from "./PlaybackRange";
import { TimeSeek } from "./TimeSeek";
import { initialFit, pictureBounds, VideoFitMenu } from "./VideoFit";
import { Action, color, playbackTime } from "./Controls";
import { danmakuControl } from "./Danmaku";
import type { PlayerSettings } from "./PlayerSettings";
import type { PlaybackOrder } from "./PlaybackOrder";
import { PlaybackOrderMenu } from "./PlaybackOrderMenu";
import { DanmakuPanel } from "./DanmakuPanel";
import { DanmakuMenu } from "./DanmakuMenu";
import { ControlShade, MediaSlider, PlayerButton } from "./PlayerControls";
import { SubtitleMenu, useSubtitles, type SubtitleTarget } from "./Subtitles";

export type LoadRequest = {
  ticket: number; positionMs: number; autoplay: boolean; speed: number;
  quality?: number; qualities?: number[]; title?: string; volume?: number;
};
const qualityLabels: Record<number, string> = {
  16: "360P", 32: "480P", 64: "720P", 74: "720P60", 80: "1080P", 112: "1080P 高码率",
  116: "1080P60", 120: "4K", 125: "HDR", 126: "杜比视界", 127: "8K",
};
export const qualityLabel = (quality: number) => qualityLabels[quality] ?? `画质 ${quality}`;

export type PlayerState = {
  generation: number;
  source: string;
  ready: boolean;
  playing: boolean;
  playWhenReady?: boolean;
  ended?: boolean;
  durationMs: number;
  videoWidth?: number;
  videoHeight?: number;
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
    (!("ended" in data) || typeof data.ended === "boolean") &&
    "durationMs" in data && typeof data.durationMs === "number" && Number.isFinite(data.durationMs) &&
    "positionMs" in data && typeof data.positionMs === "number" && Number.isFinite(data.positionMs) &&
    (!("videoWidth" in data) || typeof data.videoWidth === "number") &&
    (!("videoHeight" in data) || typeof data.videoHeight === "number") &&
    (!("bufferedMs" in data) || typeof data.bufferedMs === "number") &&
    "message" in data && typeof data.message === "string" &&
    "failed" in data && typeof data.failed === "boolean";
}

const VideoSurface = nativeComponent<{ plan: LoadRequest | null }>(
  "piliaurora.fixture-player", { props: ["plan"] },
);

type Panel = "quality" | "speed" | "volume" | "subtitles" | "danmaku" | "messages" | "compose" | "time" | "order" | "fit" | "sleep" | "info";
export function Player(props: {
  width: number;
  fixture?: boolean;
  live?: boolean;
  offline?: boolean;
  plan?: LoadRequest;
  disabled?: boolean;
  fullScreen?: boolean;
  immersiveHeight?: number;
  controlsVisible?: boolean;
  toggleControls?: () => void;
  toggleFullscreen?: () => void;
  speed?: number;
  onSpeed?: (speed: number) => void;
  onQuality?: (quality: number) => void;
  subtitles?: SubtitleTarget;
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
  const playing = () => ready() && !player().ended && (player().playWhenReady ?? player().playing);
  const subtitles = useSubtitles(() => props.subtitles);
  const subtitle = () => ready() ? subtitles.textAt(player().positionMs) : "";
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
  const togglePanel = (next: Panel) =>
    panel.set(panel() === next ? null : next);
  const range = createPlaybackRange();
  const seek = (generation: number, positionMs: number) => {
    if (seekGeneration() !== generation || props.live) return;
    props.order?.cancel();
    range.manual(positionMs);
    surface?.command("seek", { generation, positionMs });
  };
  const setVolume = (value: number) => {
    if (!ready()) return;
    if (value > 0) lastVolume = value;
    volume.set(value);
    surface?.command("volume", { generation: player().generation, volume: value });
    props.onVolume?.(value);
  };
  cleanup(host.on("preview.player-state", (data) => {
    if (!isPlayerState(data)) return;
    if (props.fixture ? data.generation < player().generation : !props.onState?.(data)) return;
    if (data.generation !== player().generation) collapse();
    player.set(data);
    if (props.sleep?.observe(data, () => surface?.command("pause", { generation: data.generation }))) {
      range.clear();
      props.order?.stop();
    } else if (!range.observe(data, (ms) => seek(data.generation, ms))) {
      props.order?.observe(data, () => command("toggle"));
    }
  }));
  const immersive = () => !!props.immersiveHeight;
  const showControls = () => !props.compact && (!immersive() || props.controlsVisible);
  const viewport = signal({ width: 0, height: 0 });
  const fitGeneration = computed(() => ready() ? player().generation : undefined);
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
    const bounds = pictureBounds(fit(), pictureWidth(), pictureHeight(), width * pixelRatio(), height * pixelRatio());
    if (bounds) surface?.command("fit", { generation, ...bounds });
  });
  const barWidth = signal(props.width);
  const narrow = () => barWidth() < (props.live ? 552 : props.offline ? 596 : 700);
  const showSpeed = () => barWidth() >= (immersive() ? 380 : 356);
  const fullscreen = () => props.fullScreen || window.state()?.mode === "fullScreen";
  // System Back and PiP can change presentation without pressing a toolbar button.
  const presentation = computed(() => props.compact ? "pip" : fullscreen() ? "fullscreen" : "inline");
  effect(() => {
    presentation();
    collapse();
  });

  // Don't resend the overlay configuration on every media clock tick.
  const overlayGeneration = computed(() => supportsDanmaku() && ready() ? player().generation : undefined);
  effect(() => {
    const generation = overlayGeneration();
    if (generation === undefined || !props.settings) return;
    surface?.command("danmaku", { generation,
      ...danmakuControl(props.settings.danmaku(), fullscreen(), !!props.compact) });
  });

  function FitButton() {
    return <PlayerButton label="画面比例" icon="fit" disabled={!ready()} selected={panel() === "fit"}
      run={() => togglePanel("fit")} />;
  }
  function PlaybackInfo() {
    // Capture only display values at open time, never the raw media source or native message.
    const { videoWidth, videoHeight, positionMs, durationMs, bufferedMs } = player();
    const quality = props.plan?.quality;
    const source = props.live ? "直播" : props.offline ? "离线视频" : "在线视频";
    const size = videoWidth && videoHeight && videoWidth > 0 && videoHeight > 0 && Number.isFinite(videoWidth + videoHeight)
      ? `${Math.round(videoWidth)} × ${Math.round(videoHeight)}` : "暂无";
    const rows = [
      "媒体来源：" + source,
      "画面尺寸：" + size,
      ...(quality === undefined ? [] : ["所选画质：" + qualityLabel(quality)]),
      "音量：" + volume() + "%",
    ];
    if (!props.live) {
      rows.push("播放速度：" + (props.speed ?? 1) + "×",
        "播放进度：" + playbackTime(positionMs) + " / " + (durationMs > 0 ? playbackTime(durationMs) : "暂无"));
      if (bufferedMs !== undefined && Number.isFinite(bufferedMs) && bufferedMs >= 0) {
        rows.push("已缓冲至：" + playbackTime(bufferedMs));
      }
    }
    return <>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: color.text }}>播放信息（打开时快照）</Text>
        <Action compact label="完成" accessibilityLabel="收起播放信息" run={collapse} />
      </View>
      <Each of={rows}>{(row) => <Text style={{ color: color.secondary }}>{row()}</Text>}</Each>
    </>;
  }
  function SecondaryControls() {
    return <>
      {supportsOrder() && <PlayerButton label="播放顺序" icon={narrow() ? undefined : "order"} text="播放顺序"
        disabled={!ready()} selected={panel() === "order"} run={() => togglePanel("order")} />}
      {supportsDanmaku() && <PlayerButton label="弹幕设置" icon={narrow() ? undefined : "tune"}
        text="弹幕设置" disabled={!ready()} selected={panel() === "danmaku"}
        run={() => togglePanel("danmaku")} />}
      {props.plan?.quality !== undefined &&
        <PlayerButton label="选择画质" text={qualityLabel(props.plan.quality)} disabled={!ready()}
          selected={panel() === "quality"} run={() => togglePanel("quality")} />}
      {props.subtitles && <PlayerButton label={subtitles.current()?.track ? "字幕已开" : "字幕"} icon="captions"
        selected={panel() === "subtitles" || !!subtitles.current()?.track} disabled={!ready()} run={() => {
          togglePanel("subtitles");
          if (panel() === "subtitles" && !subtitles.current()?.loaded && !subtitles.current()?.busy) void subtitles.load();
        }} />}
      <PlayerButton label="播放音量" icon={volume() === 0 ? "mute" : "volume"}
        selected={panel() === "volume"} disabled={!ready()} run={() => togglePanel("volume")} />
      <FitButton />
      {props.sleep && <PlayerButton label="定时暂停" icon={narrow() ? undefined : "timer"} text="定时暂停"
        disabled={!ready()} selected={panel() === "sleep" || props.sleep.active()} run={() => togglePanel("sleep")} />}
      <PlayerButton label="播放信息" text={narrow() ? "播放信息" : "信息"} disabled={!ready()}
        selected={panel() === "info"} run={() => togglePanel("info")} />
      {props.enterPip && <PlayerButton label="画中画" icon="pip" disabled={!ready()} run={props.enterPip} />}
      {props.detach && <PlayerButton label="独立播放" icon="detach" disabled={!ready()} run={props.detach} />}
    </>;
  }
  const sourceLabel = () => player().source === "primary" ? "样片 A" : "样片 B";

  return (
    <View style={{ position: "relative", gap: props.fixture ? 16 : immersive() || props.compact ? 0 : 4 }}>
      <View testID="player-viewport"
        onLayout={({ bounds }) => viewport.set(bounds.size)}
        style={{
          position: "relative", alignSelf: "center",
          width: props.width || "100%", backgroundColor: "#000000",
          ...(immersive() ? { height: props.immersiveHeight } : { aspectRatio: 16 / 9 }),
        }}
      >
        <VideoSurface
          ref={(node) => (surface = node)}
          plan={props.plan ?? null}
          style={{ width: "100%", height: "100%" }}
        />
        {immersive() && (
          <View role="button" testID="fullscreen-surface"
            accessibilityLabel={props.controlsVisible ? "隐藏播放控件" : "显示播放控件"}
            onPress={() => { collapse(); props.toggleControls?.(); }}
            style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />
        )}
        {!!subtitle() && (
          <Text style={{
            position: "absolute", bottom: immersive() && props.controlsVisible ? 112 : 12, left: 12, right: 12,
            alignSelf: "center", textAlign: "center", paddingHorizontal: 8,
            color: "#ffffff", backgroundColor: "#000000b0", fontSize: 16, numberOfLines: 4,
          }}>{subtitle()}</Text>
        )}
        {props.fixture && (
          <>
            <Text style={{
              position: "absolute", bottom: 12, alignSelf: "center",
              paddingHorizontal: 8, color: "#ffffff", backgroundColor: "#000000",
            }}>
              字幕叠放测试
            </Text>
            <Text style={{ position: "absolute", top: 12, left: 24, color: "#ffffff" }}>
              弹幕叠放测试
            </Text>
          </>
        )}
      </View>
      {showControls() && (
        <View onLayout={({ bounds }) => {
          if (bounds.size.width !== barWidth()) {
            barWidth.set(bounds.size.width);
            if (!narrow()) extras.set(false);
          }
        }}
          style={immersive() ? { position: "absolute", bottom: 0, left: 0, right: 0,
            paddingHorizontal: 12, paddingBottom: 8 } : {}}>
          {immersive() && <ControlShade />}
          {!props.live && <View style={{ height: 36 }}>
            <Each of={seekGenerations()} key={(generation) => generation}>
              {(item) => {
                // A new native load must retire even a gesture still held on the old thumb.
                const generation = item();
                return <MediaSlider label={props.fixture ? "样片进度" : "视频进度"}
                  value={player().positionMs} max={player().durationMs} buffered={player().bufferedMs}
                  commit={(positionMs) => seek(generation, positionMs)} />;
              }}
            </Each>
          </View>}
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <PlayerButton icon={playing() ? "pause" : "play"} disabled={!ready()} run={() => command("toggle")}
              label={props.fixture ? (playing() ? "暂停样片" : "播放样片")
                : props.live ? (playing() ? "暂停直播" : "播放直播") : (playing() ? "暂停视频" : "播放视频")} />
            <View style={{ flex: 1, minWidth: 0 }}>
              {!props.live && ready() && <Button accessibilityLabel="跳转到时间" tooltip="跳转到时间"
                disabled={seekGeneration() === undefined} selected={panel() === "time"}
                onPress={() => { extras.set(false); togglePanel("time"); }}
                style={{ minHeight: 44, justifyContent: "center", borderRadius: 10 }}
                hoverStyle={{ backgroundColor: "#ffffff12" }} focusVisibleStyle={{ backgroundColor: color.divider }}>
                <Text style={{ color: panel() === "time" ? color.accent : color.text, fontSize: 12, numberOfLines: 1,
                  fontVariant: ["tabular-nums"] }}>{`${playbackTime(player().positionMs)} / ${playbackTime(player().durationMs)}`}</Text>
              </Button>}
            </View>
            {props.fixture && <FitButton />}
            {hasAlternate && <PlayerButton label="切换样片" text="切换样片"
              disabled={!ready()} run={() => command("switch-source")} />}
            {supportsDanmaku() &&
              <PlayerButton label={enabled() ? "关闭弹幕" : "开启弹幕"} icon="danmaku"
                disabled={!ready()} selected={enabled()} run={() => {
                  if (ready()) props.settings?.change({ enableShowDanmaku: !enabled() });
                }} />}
            {!props.fixture && !props.live && showSpeed() &&
              <PlayerButton label="播放倍速" text={`${props.speed ?? 1}×`} disabled={!ready()}
                selected={panel() === "speed"} run={() => togglePanel("speed")} />}
            {!props.fixture && (narrow() ?
              <PlayerButton label="更多播放选项" icon="more" disabled={!ready()}
                selected={extras()} run={() => { panel.set(null); extras.set(!extras()); }} />
              : <SecondaryControls />)}
            {(desktopWindowAvailable || props.toggleFullscreen) &&
              <PlayerButton label={fullscreen() ? "退出全屏" : "全屏播放"} icon={fullscreen() ? "collapse" : "expand"}
                run={() => {
                  if (props.toggleFullscreen) props.toggleFullscreen();
                  else window.setMode(fullscreen() ? "normal" : "fullScreen");
                }} />}
          </View>
          {!!props.settings?.error() && <Text style={{ color: color.secondary }}>{props.settings!.error()}</Text>}
          {props.order?.pending() && <Action label="取消自动连播" run={props.order!.cancel} />}
          {!!props.order?.error() && <Text style={{ color: color.secondary }}>{props.order!.error()}</Text>}
          {props.fixture && <Text style={{ color: color.secondary }}>
            {hasAlternate ? `${sourceLabel()} · ${player().message}` : player().message}
          </Text>}
        </View>
      )}
      {showControls() && ready() && (panel() !== null || (narrow() && extras())) &&
            <Scroll style={{ maxHeight: immersive() ? Math.max(88, props.immersiveHeight! - 150) : 216,
              backgroundColor: color.surface, borderRadius: 16,
              ...(props.fullScreen || props.fixture ? { position: "absolute" as const,
                bottom: props.fixture ? 108 : props.live ? 56 : 92, left: 12, right: 12 } : {}) }}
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
                          if (ms !== undefined) seek(generation, ms);
                        }} />
                        <Action compact label="清除区间" disabled={range.start() === undefined} run={range.clear} />
                      </View>
                    </View>}</>;
                }}
              </Each>}
              {panel() === "info" && <PlaybackInfo />}
              {panel() === "sleep" && props.sleep && <SleepMenu timer={props.sleep} live={!!props.live} close={collapse} />}
              {panel() === "fit" && <VideoFitMenu value={fit()} change={(mode) => {
                if (!ready()) return;
                explicit.set({ generation: player().generation, mode });
                if (props.settings && props.settings.fit() !== mode) props.settings.change({ cacheVideoFit: mode });
                collapse();
              }} />}
              {panel() === "order" && supportsOrder() && <>
                {(props.order!.canStep(-1) || props.order!.canStep(1)) &&
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <Action label="上一集" disabled={!props.order!.canStep(-1)}
                      run={() => { collapse(); props.order!.step(-1); }} />
                    <Action label="下一集" disabled={!props.order!.canStep(1)}
                      run={() => { collapse(); props.order!.step(1); }} />
                  </View>}
                <PlaybackOrderMenu value={props.settings!.repeat()} change={(playRepeat) => {
                  props.order!.cancel();
                  if (playRepeat !== props.settings!.repeat()) props.settings!.change({ playRepeat });
                  collapse();
                }} />
              </>}
              {panel() === "danmaku" && supportsDanmaku() && <>
                {props.subtitles && <View style={{ flexDirection: "row", justifyContent: "space-around" }}>
                  <Action label="弹幕列表" run={() => panel.set("messages")} />
                  <Action label="发弹幕" run={() => panel.set("compose")} />
                </View>}
                <DanmakuMenu value={props.settings!.danmaku()} change={props.settings!.change} close={collapse} />
              </>}
              {(panel() === "messages" || panel() === "compose") && supportsDanmaku() && props.subtitles &&
                <Each of={[`${player().generation}:${props.subtitles.cid}:${props.mainRevision}`]}>{() => {
                  const generation = player().generation;
                  return <DanmakuPanel target={props.subtitles!} revision={props.mainRevision} compose={panel() === "compose"}
                    position={player().positionMs} duration={player().durationMs} close={collapse}
                    seek={(ms) => { seek(generation, ms); collapse(); }} />;
                }}</Each>}
              {narrow() && extras() && panel() !== "messages" && panel() !== "compose" && panel() !== "danmaku" && panel() !== "order" && panel() !== "fit" && panel() !== "sleep" && panel() !== "info" && <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-evenly" }}>
                {!showSpeed() && !props.live &&
                  <PlayerButton label="播放倍速" text={`${props.speed ?? 1}×`} selected={panel() === "speed"}
                    run={() => togglePanel("speed")} />}
                <SecondaryControls />
              </View>}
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
              {panel() === "subtitles" && props.subtitles &&
                <SubtitleMenu subtitles={subtitles} />}
              {panel() === "speed" && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                  <Each of={[0.5, 0.75, 1, 1.25, 1.5, 2, 3]}>
                    {(item) => <Action label={`${item()}×`} primary={item() === props.speed} selected={item() === props.speed}
                      run={() => {
                        if (!ready()) return;
                        surface?.command("speed", { generation: player().generation, speed: item() });
                        props.onSpeed?.(item());
                        panel.set(null);
                      }} />}
                  </Each>
                </View>
              )}
              {panel() === "volume" && (
                <View style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
                  <Action label={volume() === 0 ? "解除静音" : "静音"}
                    run={() => setVolume(volume() === 0 ? lastVolume : 0)} />
                  <View style={{ flex: 1 }}>
                    <MediaSlider label="音量" format={(n) => `${n}%`} value={volume()} max={100} commit={setVolume} />
                  </View>
                  <Text style={{ color: color.secondary }}>{`${Math.round(volume())}%`}</Text>
                </View>
              )}
            </Scroll>}
    </View>
  );
}
