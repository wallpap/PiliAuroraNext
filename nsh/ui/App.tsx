import { host, mount, nativeComponent, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";

const PreviewSurface = nativeComponent("piliaurora.preview-surface", { props: [] });
const contractVersion = 1;

function App() {
  const status = signal("正在检查宿主连接…");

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
      <PreviewSurface style={{ width: "100%", height: 96 }} />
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
