import { cleanup, computed, host, nativeComponent, signal, Text, View, type NativeComponentRef } from "nsh";
import { Slider } from "nsh/base";
import { currentWindow, isAvailable as desktopWindowAvailable } from "nsh/desktop";
import { Action, color, playbackTime } from "./Controls";
import { SubtitleMenu, useSubtitles, type SubtitleTarget } from "./Subtitles";

export type LoadRequest = {
  ticket: number; positionMs: number; autoplay: boolean; speed: number;
  quality?: number; qualities?: number[]; title?: string; volume?: number;
};
const qualityLabels: Record<number, string> = {
  16: "360P", 32: "480P", 64: "720P", 74: "720P60", 80: "1080P", 112: "1080P 高码率",
  116: "1080P60", 120: "4K", 125: "HDR", 126: "杜比视界", 127: "8K",
};
const qualityLabel = (quality: number) => qualityLabels[quality] ?? `画质 ${quality}`;

export type PlayerState = {
  generation: number;
  source: string;
  ready: boolean;
  playing: boolean;
  playWhenReady?: boolean;
  ended?: boolean;
  durationMs: number;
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
    "durationMs" in data && typeof data.durationMs === "number" &&
    "positionMs" in data && typeof data.positionMs === "number" &&
    "message" in data && typeof data.message === "string" &&
    "failed" in data && typeof data.failed === "boolean";
}

const VideoSurface = nativeComponent<{ plan: LoadRequest | null }>(
  "piliaurora.fixture-player", { props: ["plan"] },
);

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
  compact?: boolean;
  enterPip?: () => void;
  detach?: () => void;
  initialVolume?: number;
  onVolume?: (volume: number) => void;
  onState?: (state: PlayerState) => boolean;
}) {
  const window = currentWindow();
  const danmaku = signal(false);
  const panel = signal<"quality" | "speed" | "volume" | "subtitles" | null>(null);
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
  const seekGeneration = computed(() => ready() ? player().generation : undefined);
  const seekGenerations = computed(() => {
    const generation = seekGeneration();
    return generation === undefined ? [] : [generation];
  });
  const hasAlternate = props.fixture && host.params.fixtureAlternate === true;
  let surface: NativeComponentRef | undefined;
  const command = (name: "toggle" | "switch-source") => {
    const state = player();
    if (ready()) surface?.command(name, { generation: state.generation });
  };
  const setDanmaku = (enabled: boolean) =>
    surface?.command("danmaku", { generation: player().generation, enabled });
  const togglePanel = (next: "quality" | "speed" | "volume" | "subtitles") =>
    panel.set(panel() === next ? null : next);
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
    const becameReady = data.ready && (!player().ready || data.generation !== player().generation);
    player.set(data);
    if (becameReady && !props.live && !props.offline && danmaku()) setDanmaku(true);
  }));
  const immersive = () => !!props.immersiveHeight;
  const sourceLabel = () => player().source === "primary" ? "样片 A" : "样片 B";

  return (
    <>
      <View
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
            onPress={() => { panel.set(null); props.toggleControls?.(); }}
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
      {!props.compact && (!immersive() || props.controlsVisible) && (
      <View style={{
        gap: 8,
        ...(immersive() ? {
          position: "absolute" as const, bottom: 0, left: 0, right: 0,
          backgroundColor: "#0d151edf", padding: 12,
        } : {}),
      }}>
      <View style={{ alignSelf: "flex-start", flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <View
          role="button"
          accessibilityLabel={props.fixture
            ? (playing() ? "暂停样片" : "播放样片")
            : props.live ? (playing() ? "暂停直播" : "播放直播")
              : (playing() ? "暂停视频" : "播放视频")}
          accessibilityState={{ disabled: !ready() }}
          onPress={() => command("toggle")}
          style={{ padding: 10, backgroundColor: ready() ? "#23536b" : "#39485d" }}
        >
          <Text style={{ color: "#ffffff" }}>{playing() ? "暂停" : "播放"}</Text>
        </View>
        {!props.fixture && !props.live && ready() && (
          <Text style={{
            alignSelf: "center", color: "#c8d2e4", fontSize: 13,
            fontVariant: ["tabular-nums"],
          }}>{`${playbackTime(player().positionMs)} / ${playbackTime(player().durationMs)}`}</Text>
        )}
        {!props.fixture && !props.live && !props.offline && (
          <View
            role="button"
            accessibilityLabel={danmaku() ? "关闭弹幕" : "开启弹幕"}
            accessibilityState={{ disabled: !ready(), selected: danmaku() }}
            onPress={() => {
              if (!ready()) return;
              const enabled = !danmaku();
              danmaku.set(enabled);
              setDanmaku(enabled);
            }}
            style={{ padding: 10, backgroundColor: danmaku() ? "#23536b" : "#39485d" }}
          >
            <Text style={{ color: "#ffffff" }}>弹幕</Text>
          </View>
        )}
        {hasAlternate && (
          <View
            role="button"
            accessibilityLabel="切换样片"
            accessibilityState={{ disabled: !player().ready }}
            onPress={() => command("switch-source")}
            style={{ padding: 10, backgroundColor: player().ready ? "#23536b" : "#39485d" }}
          >
            <Text style={{ color: "#ffffff" }}>切换样片</Text>
          </View>
        )}
        {(desktopWindowAvailable || props.toggleFullscreen) && (
          <View
            role="button"
            accessibilityLabel={props.fullScreen || window.state()?.mode === "fullScreen" ? "退出全屏" : "全屏播放"}
            onPress={() => {
              if (props.toggleFullscreen) props.toggleFullscreen();
              else window.setMode(window.state()?.mode === "fullScreen" ? "normal" : "fullScreen");
            }}
            style={{ padding: 10, backgroundColor: "#23536b" }}
          >
            <Text style={{ color: "#ffffff" }}>
              {props.fullScreen || window.state()?.mode === "fullScreen" ? "退出全屏" : "全屏"}
            </Text>
          </View>
        )}
        {!props.fixture && props.plan?.quality !== undefined &&
          <Action label={qualityLabel(props.plan.quality)} accessibilityLabel="选择画质"
            disabled={!ready()} run={() => togglePanel("quality")} />}
        {!props.fixture && !props.live &&
          <Action label={`${props.speed ?? 1}×`} accessibilityLabel="播放倍速"
            disabled={!ready()} run={() => togglePanel("speed")} />}
        {props.subtitles &&
          <Action label={subtitles.current()?.track ? "字幕已开" : "字幕"}
            disabled={!ready()} run={() => {
              togglePanel("subtitles");
              if (panel() === "subtitles" && !subtitles.current()?.loaded && !subtitles.current()?.busy) {
                void subtitles.load();
              }
            }} />}
        {!props.fixture &&
          <Action label={volume() === 0 ? "已静音" : "音量"} accessibilityLabel="播放音量"
            disabled={!ready()} run={() => togglePanel("volume")} />}
        {props.enterPip && <Action label="画中画" disabled={!ready()} run={props.enterPip} />}
        {props.detach && <Action label="独立播放" disabled={!ready()} run={props.detach} />}
      </View>
      {panel() === "quality" && ready() && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Each of={[...(props.plan?.qualities ?? [])].reverse()}>
            {(item) => <Action label={qualityLabel(item())} primary={item() === props.plan?.quality}
              run={() => {
                panel.set(null);
                if (ready() && item() !== props.plan?.quality) props.onQuality?.(item());
              }} />}
          </Each>
        </View>
      )}
      {panel() === "subtitles" && props.subtitles && ready() &&
        <SubtitleMenu subtitles={subtitles} />}
      {panel() === "speed" && ready() && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Each of={[0.5, 0.75, 1, 1.25, 1.5, 2, 3]}>
            {(item) => <Action label={`${item()}×`} primary={item() === props.speed}
              run={() => {
                if (!ready()) return;
                surface?.command("speed", { generation: player().generation, speed: item() });
                props.onSpeed?.(item());
                panel.set(null);
              }} />}
          </Each>
        </View>
      )}
      {panel() === "volume" && ready() && (
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <Action label={volume() === 0 ? "解除静音" : "静音"}
            run={() => setVolume(volume() === 0 ? lastVolume : 0)} />
          <Slider accessibilityLabel="音量" min={0} max={100} value={volume()}
            style={{ flex: 1, minHeight: 28 }}
            trackStyle={{ backgroundColor: color.divider, height: 6 }}
            rangeStyle={{ backgroundColor: color.accent }}
            onChangeEnd={({ value }) => { if (typeof value === "number") setVolume(value); }} />
          <Text style={{ color: color.secondary }}>{`${Math.round(volume())}%`}</Text>
        </View>
      )}
      {!props.live && <View style={{ width: "100%", minHeight: 28 }}>
        <Each of={seekGenerations()}>
          {(item) => {
            // Replacing the slider ends any in-progress gesture on the previous load.
            const generation = item();
            const thumb = signal<number | null>(null);
            return (
              <Slider
                accessibilityLabel={props.fixture ? "样片进度" : "视频进度"}
                style={{ width: "100%", minHeight: 28 }}
                trackStyle={{ backgroundColor: "#39485d", height: 6 }}
                indicatorStyle={{ height: 6 }}
                rangeStyle={{ backgroundColor: "#67c8e9" }}
                thumbStyle={{ backgroundColor: "#d4f0fc", width: 14, height: 14 }}
                value={thumb() ?? player().positionMs}
                max={Math.max(1, player().durationMs)}
                onChange={({ value }) => {
                  if (typeof value === "number") thumb.set(value);
                }}
                onChangeEnd={({ value }) => {
                  const state = player();
                  if (typeof value === "number" && ready() && generation === state.generation) {
                    player.set({ ...state, positionMs: value });
                    surface?.command("seek", { generation, positionMs: value });
                  }
                  thumb.set(null);
                }}
              />
            );
          }}
        </Each>
      </View>}
      {props.fixture && (
        <Text style={{ color: "#c8d2e4" }}>
          {hasAlternate ? `${sourceLabel()} · ${player().message}` : player().message}
        </Text>
      )}
      </View>
      )}
    </>
  );
}
