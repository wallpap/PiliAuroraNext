import { cleanup, host, mount, nativeComponent, signal, Text, View, type NativeComponentRef } from "nsh";
import { Slider } from "nsh/base";
import { currentWindow, isAvailable as desktopWindowAvailable, Window } from "nsh/desktop";

const PreviewSurface = nativeComponent("piliaurora.preview-surface", { props: [] });
type PlayerState = {
  playing: boolean;
  durationMs: number;
  positionMs: number;
  message: string;
};

const VideoSurface = nativeComponent("piliaurora.fixture-player", { props: [] });
const contractVersion = 1;

function FixturePlayer(props: { width: number }) {
  const window = currentWindow();
  const message = signal("正在打开本地双轨样片…");
  const playing = signal(false);
  const duration = signal(0);
  const thumb = signal<number | null>(null);
  const position = signal(0);
  let surface: NativeComponentRef | undefined;
  const receiveState = (state: PlayerState) => {
    playing.set(state.playing);
    duration.set(state.durationMs);
    position.set(state.positionMs);
    message.set(state.message);
  };
  cleanup(host.on("preview.player-state", (data) => {
    if (
      data && typeof data === "object" &&
      "playing" in data && typeof data.playing === "boolean" &&
      "durationMs" in data && typeof data.durationMs === "number" &&
      "positionMs" in data && typeof data.positionMs === "number" &&
      "message" in data && typeof data.message === "string"
    ) {
      receiveState(data as PlayerState);
    }
  }));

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
          accessibilityLabel={playing() ? "暂停样片" : "播放样片"}
          onPress={() => surface?.command("toggle")}
          style={{ padding: 10, backgroundColor: "#23536b" }}
        >
          <Text style={{ color: "#ffffff" }}>{playing() ? "暂停" : "播放"}</Text>
        </View>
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
      <Slider
        accessibilityLabel="样片进度"
        style={{ width: "100%", minHeight: 28 }}
        trackStyle={{ backgroundColor: "#39485d", height: 6 }}
        indicatorStyle={{ height: 6 }}
        rangeStyle={{ backgroundColor: "#67c8e9" }}
        thumbStyle={{ backgroundColor: "#d4f0fc", width: 14, height: 14 }}
        value={thumb() ?? position()}
        max={Math.max(1, duration())}
        disabled={duration() === 0}
        onChange={({ value }) => {
          if (typeof value === "number") thumb.set(value);
        }}
        onChangeEnd={({ value }) => {
          if (typeof value === "number") {
            position.set(value);
            surface?.command("seek", value);
          }
          thumb.set(null);
        }}
      />
      <Text style={{ color: "#c8d2e4" }}>{message()}</Text>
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
