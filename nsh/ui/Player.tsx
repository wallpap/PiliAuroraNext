import { cleanup, computed, host, nativeComponent, signal, Text, View, type NativeComponentRef } from "nsh";
import { Slider } from "nsh/base";
import { currentWindow, isAvailable as desktopWindowAvailable } from "nsh/desktop";

export type LoadRequest = { ticket: number; positionMs: number; autoplay: boolean; speed: number };

export type PlayerState = {
  generation: number;
  source: string;
  ready: boolean;
  playing: boolean;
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
    "durationMs" in data && typeof data.durationMs === "number" &&
    "positionMs" in data && typeof data.positionMs === "number" &&
    "message" in data && typeof data.message === "string" &&
    "failed" in data && typeof data.failed === "boolean";
}

const VideoSurface = nativeComponent<{ plan?: LoadRequest }>(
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
  toggleFullscreen?: () => void;
  onState?: (state: PlayerState) => void;
}) {
  const window = currentWindow();
  const danmaku = signal(false);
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
  const ready = computed(() => !props.disabled && player().ready &&
    (!props.live || !player().ended) &&
    (props.fixture || player().generation === props.plan?.ticket));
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
  cleanup(host.on("preview.player-state", (data) => {
    if (!isPlayerState(data) || data.generation < player().generation ||
        (!props.fixture && data.generation !== props.plan?.ticket)) return;
    const becameReady = data.ready && (!player().ready || data.generation !== player().generation);
    player.set(data);
    if (becameReady && !props.live && !props.offline && danmaku()) setDanmaku(true);
    props.onState?.(data);
  }));
  const sourceLabel = () => player().source === "primary" ? "样片 A" : "样片 B";

  return (
    <>
      <View
        style={{
          position: "relative", alignSelf: "center",
          width: props.width || "100%", aspectRatio: 16 / 9, backgroundColor: "#0d151e",
        }}
      >
        <VideoSurface
          ref={(node) => (surface = node)}
          plan={props.plan}
          style={{ width: "100%", height: "100%" }}
        />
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
      <View style={{ alignSelf: "flex-start", flexDirection: "row", gap: 8 }}>
        <View
          role="button"
          accessibilityLabel={props.fixture
            ? (player().playing ? "暂停样片" : "播放样片")
            : props.live ? (player().playing ? "暂停直播" : "播放直播")
              : (player().playing ? "暂停视频" : "播放视频")}
          accessibilityState={{ disabled: !ready() }}
          onPress={() => command("toggle")}
          style={{ padding: 10, backgroundColor: ready() ? "#23536b" : "#39485d" }}
        >
          <Text style={{ color: "#ffffff" }}>{player().playing ? "暂停" : "播放"}</Text>
        </View>
        {!props.fixture && !props.live && ready() && (
          <Text style={{
            alignSelf: "center", color: "#c8d2e4", fontSize: 13,
            fontVariant: ["tabular-nums"],
          }}>{`${timestamp(player().positionMs)} / ${timestamp(player().durationMs)}`}</Text>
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
      </View>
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
    </>
  );
}

function timestamp(value: number) {
  const seconds = Math.max(0, Math.floor(value / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const tail = String(seconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${tail}` : `${minutes}:${tail}`;
}
