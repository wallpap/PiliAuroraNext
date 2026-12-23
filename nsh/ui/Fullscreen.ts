import { cleanup, computed, effect, host, signal } from "nsh";
import { currentWindow, isAvailable as desktop } from "nsh/desktop";
import { controlDefaults } from "./PlayerSettings";

// Index order is shared with Flutter's FullScreenMode and its setting backups.
export const fullscreenModes = ["按视频方向", "不改变当前方向", "强制竖屏", "强制横屏", "按屏幕比例", "按重力转屏"];

export function createFullscreen(size: () => { width: number; height: number },
  mode: () => number = () => controlDefaults.fullScreenMode) {
  const window = currentWindow();
  const active = signal(false);
  const portrait = signal(false);
  const inPip = signal(false);
  cleanup(host.on("vod.pip-state", (data) => inPip.set(data === true)));
  const orientation = computed(() => {
    if (!active() || desktop || inPip()) return;
    switch (mode()) {
      case 1: return "keep";
      case 2: return "portrait";
      case 3: return "landscape";
      case 4: {
        const { width, height } = size();
        const square = Math.max(width, height) < 1.2 * Math.min(width, height);
        return portrait() || square ? "portrait" : "landscape";
      }
      case 5: return "sensor";
      default: return portrait() ? "portrait" : "landscape";
    }
  });
  effect(() => {
    const direction = orientation();
    if (direction) host.post("vod.fullscreen", direction);
  });
  const set = (enabled: boolean) => {
    if (enabled === active()) return;
    active.set(enabled);
    if (desktop) window.setMode(enabled ? "fullScreen" : "normal");
    else if (!enabled) host.post("vod.fullscreen", false);
  };
  return { active, set, portrait, inPip };
}
