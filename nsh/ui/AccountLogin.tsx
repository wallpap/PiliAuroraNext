import { Canvas, cleanup, host, signal, Text, View } from "nsh";
import { Action, color } from "./Controls";
import type { AccountStatus } from "./Profile";

type Qr = { width: number; modules: string };
type Scan = "waiting" | "scanned" | "authorised";
let nextLoginId = Date.now() * 1000;

export function AccountLogin(props: {
  uid?: string;
  onClose: () => void;
  onSaving: (value: boolean) => void;
  onSave: (status: AccountStatus) => void;
}) {
  const qr = signal<Qr | null>(null);
  const phase = signal<Scan | "starting" | "failed">("starting");
  const message = signal("");
  const saving = signal(false);
  let active = 0;
  let timer: number | undefined;

  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    if (active) void host.call("profile.command", { action: "cancelLogin", id: active }).catch(() => {});
    active = 0;
  };
  cleanup(cancel);

  const errorText = (error: unknown) => error instanceof Error ? error.message : "登录失败，请重试";
  const poll = async (id: number) => {
    try {
      const next = await host.call<Scan>("profile.command", { action: "pollLogin", id });
      if (active !== id) return;
      phase.set(next);
      if (next !== "authorised") timer = setTimeout(() => void poll(id), 1200);
    } catch (error) {
      if (active !== id) return;
      message.set(errorText(error));
      phase.set("failed");
    }
  };
  const begin = async () => {
    cancel();
    const id = ++nextLoginId;
    active = id;
    phase.set("starting");
    qr.set(null);
    message.set("");
    try {
      const code = await host.call<Qr>("profile.command", { action: "beginLogin", id, uid: props.uid });
      if (active !== id) return;
      qr.set(code);
      phase.set("waiting");
      timer = setTimeout(() => void poll(id), 1200);
    } catch (error) {
      if (active !== id) return;
      message.set(errorText(error));
      phase.set("failed");
    }
  };
  const save = async () => {
    if (saving()) return;
    const id = active;
    saving.set(true);
    props.onSaving(true);
    message.set("");
    try {
      const status = await host.call<AccountStatus>("profile.command", { action: "completeLogin", id });
      props.onSave(status);
    } catch (error) {
      if (active === id) message.set(errorText(error));
    } finally {
      props.onSaving(false);
      if (active === id) saving.set(false);
    }
  };
  void begin();

  return (
    <View style={{ width: "100%", maxWidth: 420, alignSelf: "center", borderRadius: 22, gap: 14,
      alignItems: "center", padding: 18, backgroundColor: color.surface }}>
      <Text style={{ color: color.text, fontSize: 19, textAlign: "center", fontWeight: "700" }}>
        {props.uid ? `更新账号 ${props.uid} 的凭据` : "扫码登录"}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Each of={["扫码", "确认", "保存"]}>
          {(label, index) => (
            <Text style={{ fontSize: 14, fontWeight: "600",
              color: index() === (phase() === "authorised" ? 2 : phase() === "scanned" ? 1 : 0)
                ? color.accent : color.secondary }}>{`${index() + 1}  ${label()}`}</Text>
          )}
        </Each>
      </View>
      {phase() === "waiting" && qr() && (
        <Canvas
          accessibilityLabel="哔哩哔哩登录二维码"
          style={{ width: 216, height: 216, maxWidth: "100%" }}
          draw={(cx, size) => {
            const code = qr();
            if (!code) return;
            const cell = Math.floor(Math.min(size.width, size.height) / (code.width + 8));
            const x = Math.floor((size.width - cell * code.width) / 2);
            const y = Math.floor((size.height - cell * code.width) / 2);
            cx.fillStyle = "#ffffff";
            cx.fillRect(0, 0, size.width, size.height);
            cx.fillStyle = "#000000";
            for (let i = 0; i < code.modules.length; i++) {
              if (code.modules[i] === "1") {
                cx.fillRect(x + (i % code.width) * cell, y + Math.floor(i / code.width) * cell, cell, cell);
              }
            }
          }}
        />
      )}
      <Text style={{ color: message() ? color.accent : color.text, textAlign: "center", fontSize: 15 }}>
        {message() || {
          starting: "正在获取二维码…",
          waiting: "请用哔哩哔哩客户端扫码",
          scanned: "请在手机上确认登录",
          authorised: "扫码已确认，可以保存到本机",
          failed: "请重新获取二维码",
        }[phase()]}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
        {phase() === "failed" &&
          <Action label="重新获取" primary run={() => void begin()} />}
        {phase() === "authorised" &&
          <Action label="保存账号" primary disabled={saving()} run={() => void save()} />}
        <Action label="取消" disabled={saving()} run={props.onClose} />
      </View>
    </View>
  );
}
