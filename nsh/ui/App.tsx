import { cleanup, host, mount, nativeComponent, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { createFullscreen } from "./Fullscreen";
import { color } from "./Paint";
import { Player } from "./Player";
import { Vod } from "./Vod";

const PreviewSurface = nativeComponent("piliaurora.preview-surface", { props: [] });
const contractVersion = 1;

function App() {
  const status = signal("正在检查宿主连接…");
  const size = signal({ width: 0, height: 0 });
  const screen = createFullscreen(size);
  const fill = () => screen.active() || screen.inPip();
  const fixtureVideoWidth = () => fill() ? size().width :
    Math.max(0, Math.min(size().width - 48, (size().height - 180) * 16 / 9));
  let playerBack: (() => void) | null = null;
  const toggle = () => {
    screen.set(!screen.active());
    host.post("vod.has-back", screen.active());
  };
  const enterPip = () => {
    host.call("vod.pip", true).catch((error: Error) => status.set(error.message));
  };
  cleanup(host.on("vod.back", () => {
    if (playerBack) playerBack();
    else if (screen.active()) toggle();
  }));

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
      onLayout={({ bounds }) => size.set(bounds.size)}
      style={{
        flex: 1,
        backgroundColor: color.background,
        padding: fill() ? 0 : 24,
        paddingTop: fill() ? 0 : "calc(env(safe-area-inset-top) + 24px)",
        gap: fill() ? 0 : 16,
      }}
    >
      {!fill() && <Text style={{ color: color.text, fontSize: 24 }}>PiliAurora NSH 预览</Text>}
      {!fill() && <Text style={{ color: color.secondary, fontSize: 16 }}>{status()}</Text>}
      {host.params.fixturePlayer === true
        ? <Player width={fixtureVideoWidth()} height={fill() ? size().height : undefined} fixture
            compact={screen.inPip()} enterPip={host.params.androidPip === true ? enterPip : undefined}
            fullScreen={screen.active()} toggleFullscreen={toggle} onPortrait={(value) => screen.portrait.set(value)}
            registerBack={(handler) => { playerBack = handler; }} />
        : <PreviewSurface style={{ width: "100%", height: 96 }} />}
    </View>
  );
}

mount(() => (
  <Window
    id="main"
    title={host.params.fixturePlayer || host.params.smoke ? "PiliAurora NSH Preview" : "PiliAurora NSH"}
    defaultSize={{ width: 960, height: 640 }}
  >
    {host.params.fixturePlayer || host.params.smoke ? <App /> : <Vod />}
  </Window>
));
