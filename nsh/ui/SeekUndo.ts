import { signal } from "nsh";
import type { PlayerState } from "./Player";

export function createSeekUndo() {
  type Jump = { generation: number; from: number; target: number };
  const offer = signal<Jump>();
  let pending: Jump | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(timer);
    pending = undefined;
    offer.set(undefined);
  };
  const begin = (frame: PlayerState, target: number) => {
    clear();
    if (Math.abs(frame.positionMs - target) <= 30000) return;
    pending = { generation: frame.generation, from: frame.positionMs, target };
    // Bound the wait so ordinary playback cannot confirm an ignored command later.
    timer = setTimeout(clear, 5000);
  };
  const observe = (frame: PlayerState) => {
    const jump = pending ?? offer();
    if (!jump) return;
    if (frame.generation !== jump.generation || frame.failed || !frame.ready) return clear();
    // Neither host acknowledges seeks. Allow for playback between position samples.
    if (!pending || frame.buffering || Math.abs(frame.positionMs - jump.target) > 1500) return;
    pending = undefined;
    clearTimeout(timer);
    timer = setTimeout(clear, 4000);
    offer.set(jump);
  };
  return { begin, observe, offer, clear };
}
