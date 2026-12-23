import { signal } from "nsh";
import type { PlayerState } from "./Player";

export function createPlaybackRange() {
  const start = signal<number>();
  const end = signal<number>();
  let generation: number | undefined;
  let returning = false;
  const clear = () => {
    generation = undefined;
    returning = false;
    start.set(undefined);
    end.set(undefined);
  };
  const mark = (frame: PlayerState) => {
    clear();
    generation = frame.generation;
    start.set(Math.floor(frame.positionMs));
  };
  const canFinish = (frame: PlayerState) => generation === frame.generation && start() !== undefined &&
    frame.positionMs >= start()! + 1000 && frame.positionMs < frame.durationMs && !frame.ended;
  const finish = (frame: PlayerState) => {
    if (!canFinish(frame)) return;
    end.set(Math.floor(frame.positionMs));
    returning = true;
    return start();
  };
  const manual = (ms: number) => {
    if (end() !== undefined && (ms < start()! || ms >= end()!)) clear();
  };
  // Repeated progress events can describe the same position while the native seek is pending.
  const observe = (frame: PlayerState, jump: (ms: number) => void) => {
    if (generation === undefined) return false;
    if (generation !== frame.generation || frame.failed) { clear(); return false; }
    const b = end();
    if (b === undefined || !frame.ready) return false;
    if (!frame.ended && frame.positionMs < b) { returning = false; return false; }
    if (!frame.ended && !frame.playing) return false;
    if (!returning) {
      returning = true;
      jump(start()!);
    }
    return true;
  };
  return { start, end, clear, mark, canFinish, finish, manual, observe };
}
