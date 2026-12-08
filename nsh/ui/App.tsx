import { cleanup, computed, host, mount, nativeComponent, signal, Text, View, type NativeComponentRef } from "nsh";
import { Slider } from "nsh/base";
import { currentWindow, isAvailable as desktopWindowAvailable, Window } from "nsh/desktop";

const PreviewSurface = nativeComponent("piliaurora.preview-surface", { props: [] });
type PlayerState = {
  generation: number;
  source: "primary" | "alternate";
  ready: boolean;
  playing: boolean;
  durationMs: number;
  positionMs: number;
  message: string;
};

function isPlayerState(data: unknown): data is PlayerState {
  return !!data && typeof data === "object" &&
    "generation" in data && typeof data.generation === "number" &&
    "source" in data && (data.source === "primary" || data.source === "alternate") &&
    "ready" in data && typeof data.ready === "boolean" &&
    "playing" in data && typeof data.playing === "boolean" &&
    "durationMs" in data && typeof data.durationMs === "number" &&
    "positionMs" in data && typeof data.positionMs === "number" &&
    "message" in data && typeof data.message === "string";
}

const VideoSurface = nativeComponent("piliaurora.fixture-player", { props: [] });
const contractVersion = 1;

function FixturePlayer(props: { width: number }) {
  const window = currentWindow();
  const player = signal<PlayerState>({
    generation: 0,
    source: "primary",
    ready: false,
    playing: false,
    durationMs: 0,
    positionMs: 0,
    message: "正在打开本地双轨样片…",
  });
  const seekGeneration = computed(() => player().ready ? player().generation : undefined);
  const seekGenerations = computed(() => {
    const generation = seekGeneration();
    return generation === undefined ? [] : [generation];
  });
  const hasAlternate = host.params.fixtureAlternate === true;
  let surface: NativeComponentRef | undefined;
  const command = (name: "toggle" | "switch-source") => {
    const state = player();
    if (state.ready) surface?.command(name, { generation: state.generation });
  };
  cleanup(host.on("preview.player-state", (data) => {
    if (!isPlayerState(data) || data.generation < player().generation) return;
    player.set(data);
  }));
  const sourceLabel = () => player().source === "primary" ? "样片 A" : "样片 B";

  return (
    <>
      <View
        style={{
          position: "relative", alignSelf: "center",
          width: props.width || "100%", aspectRatio: 16 / 9,
        }}
      >
        <VideoSurface
          ref={(node) => (surface = node)}
          style={{ width: "100%", height: "100%" }}
        />
        <Text
          style={{
            position: "absolute", bottom: 12, alignSelf: "center",
            paddingHorizontal: 8, color: "#ffffff", backgroundColor: "#000000",
          }}
        >
          字幕叠放测试
        </Text>
        <Text style={{ position: "absolute", top: 12, left: 24, color: "#ffffff" }}>
          弹幕叠放测试
        </Text>
      </View>
      <View style={{ alignSelf: "flex-start", flexDirection: "row", gap: 8 }}>
        <View
          role="button"
          accessibilityLabel={player().playing ? "暂停样片" : "播放样片"}
          accessibilityState={{ disabled: !player().ready }}
          onPress={() => command("toggle")}
          style={{ padding: 10, backgroundColor: player().ready ? "#23536b" : "#39485d" }}
        >
          <Text style={{ color: "#ffffff" }}>{player().playing ? "暂停" : "播放"}</Text>
        </View>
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
        {desktopWindowAvailable && (
          <View
            role="button"
            accessibilityLabel={window.state()?.mode === "fullScreen" ? "退出全屏" : "全屏播放"}
            onPress={() => window.setMode(window.state()?.mode === "fullScreen" ? "normal" : "fullScreen")}
            style={{ padding: 10, backgroundColor: "#23536b" }}
          >
            <Text style={{ color: "#ffffff" }}>
              {window.state()?.mode === "fullScreen" ? "退出全屏" : "全屏"}
            </Text>
          </View>
        )}
      </View>
      <View style={{ width: "100%", minHeight: 28 }}>
        <Each of={seekGenerations()}>
          {(item) => {
            // Replacing the slider ends any in-progress gesture on the previous load.
            const generation = item();
            const thumb = signal<number | null>(null);
            return (
              <Slider
                accessibilityLabel="样片进度"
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
                  if (typeof value === "number" && state.ready && generation === state.generation) {
                    player.set({ ...state, positionMs: value });
                    surface?.command("seek", { generation, positionMs: value });
                  }
                  thumb.set(null);
                }}
              />
            );
          }}
        </Each>
      </View>
      <Text style={{ color: "#c8d2e4" }}>
        {hasAlternate ? `${sourceLabel()} · ${player().message}` : player().message}
      </Text>
    </>
  );
}

function App() {
  const status = signal("正在检查宿主连接…");
  const fixtureVideoWidth = signal(0);

  host.call("preview.contract", contractVersion).then(
    (version) => {
      if (version !== contractVersion) {
        status.set("宿主协议版本不匹配");
        return;
      }
      status.set(`宿主协议 v${version} 已连接`);
      host.post("preview.ready", version);
    },
    (error: Error) => status.set(`宿主连接失败：${error.message}`),
  );

  return (
    <View
      onLayout={({ bounds }) => {
        fixtureVideoWidth.set(Math.max(0, Math.min(
          bounds.size.width - 48,
          (bounds.size.height - 250) * 16 / 9,
        )));
      }}
      style={{
        flex: 1,
        backgroundColor: "#141821",
        padding: 24,
        paddingTop: "calc(env(safe-area-inset-top) + 24px)",
        gap: 16,
      }}
    >
      <Text style={{ color: "#f4f6fb", fontSize: 24 }}>PiliAurora NSH 预览</Text>
      <Text style={{ color: "#c8d2e4", fontSize: 16 }}>{status()}</Text>
      {host.params.fixturePlayer === true
        ? <FixturePlayer width={fixtureVideoWidth()} />
        : <PreviewSurface style={{ width: "100%", height: 96 }} />}
    </View>
  );
}

mount(() => (
  <Window
    id="main"
    title="PiliAurora NSH Preview"
    defaultSize={{ width: 960, height: 640 }}
  >
    <App />
  </Window>
));
