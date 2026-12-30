import { cleanup, effect, host, lifecycle, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { ConfirmDialog } from "./ConfirmDialog";
import { Action, color, Loading } from "./Controls";

export const automaticDisplayMode = "#0 0x0 @ 0Hz";
type Modes = { supported: string[]; active: string };

export function DisplayModeSettings(props: {
  saved?: string | null; busy: boolean; error: string; close: () => void; save: (mode: string) => void;
}) {
  const modes = signal<Modes>();
  const failure = signal("");
  const retry = signal(0);
  const saved = () => props.saved ?? automaticDisplayMode;
  const unavailable = () => saved() !== automaticDisplayMode && !modes()?.supported.includes(saved());
  const selected = (mode: string) => mode === (unavailable() ? automaticDisplayMode : saved());
  const label = (mode: string) => mode === automaticDisplayMode ? "自动" : mode;

  let last = saved();
  effect(() => {
    retry();
    if (lifecycle() !== "active") return;
    failure.set("");
    const current = saved();
    // Android may switch modes a few frames after the preference is committed.
    const delay = last === current ? 0 : 100;
    last = current;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const next = await host.call<Modes>("display.modes", null);
        if (active) modes.set(next);
      } catch (error) {
        if (active) failure.set(error instanceof Error ? error.message : "暂时无法读取屏幕帧率");
      }
    }, delay);
    cleanup(() => {
      active = false;
      clearTimeout(timer);
    });
  });

  return <ConfirmDialog title="屏幕帧率设置" confirmLabel="完成" cancelLabel={null}
    disabled={props.busy} cancel={props.close} confirm={props.close}>
    {failure() ? <>
      <Text style={{ color: color.error }}>{failure()}</Text>
      <Action label="重新读取帧率" run={() => retry.set(retry() + 1)} />
    </> : !modes() ? <Loading label="正在读取屏幕帧率" /> : <>
      <Text style={{ color: color.secondary, fontSize: 13, lineHeight: 19 }}>
        实际帧率由系统决定。没有生效？重启应用试试。
      </Text>
      {unavailable() && <Text style={{ color: color.secondary, fontSize: 13 }}>
        当前屏幕不支持已保存的模式，已使用自动。选择自动可清除原偏好。
      </Text>}
      <View>
        <Each of={[automaticDisplayMode, ...modes()!.supported]} key={String}>{(mode) =>
          <Button accessibilityLabel={label(mode())} selected={selected(mode())} disabled={props.busy}
            accessibilityDescription={mode() === modes()?.active ? "系统当前模式" : undefined}
            onPress={() => { if (saved() !== mode()) props.save(mode()); }}
            style={{ flexDirection: "row", alignItems: "center", minHeight: 48, paddingHorizontal: 8, gap: 12, borderRadius: 12 }}
            hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
            <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, padding: 3,
              borderColor: selected(mode()) ? color.accent : color.secondary }}>
              {selected(mode()) && <View style={{ flex: 1, borderRadius: 5, backgroundColor: color.accent }} />}
            </View>
            <Text style={{ flex: 1, fontSize: 15, color: color.text }}>
              {label(mode()) + (mode() === modes()?.active ? "  [系统]" : "")}
            </Text>
          </Button>}
        </Each>
      </View>
    </>}
    {!!props.error && <Text style={{ color: color.error, fontSize: 13 }}>{props.error}</Text>}
  </ConfirmDialog>;
}
