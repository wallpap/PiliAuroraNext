import { batch, effect, signal, type ScrollRef } from "nsh";

export type VideoHeader = {
  inset: () => number;
  limit: () => number;
  covered: () => boolean;
  move: (offset: number) => void;
};

// Each native scroller contains the folded part of the player as top padding.
// On a tab switch or resume, shift both the padding and the native offset by
// the same amount. The first visible row stays put and a pull can unfold the
// player before reaching the list's refresh gesture.
export function createHeaderScroll(header: VideoHeader | undefined, visible: () => boolean) {
  const inset = signal(0);
  const height = signal(0);
  let offset = 0;
  let ref: Pick<ScrollRef, "scrollTo"> | undefined;
  if (header) effect(() => {
    if (!height() || !visible() || !ref) return;
    const next = header.inset();
    if (next === inset()) return;
    offset = Math.max(0, offset - inset()) + next;
    inset.set(next);
    ref.scrollTo({ y: offset, animated: false });
  });

  const scroll = (y: number) => {
    const previous = offset;
    offset = Math.max(0, y);
    if (!header || !visible() || header.covered()) return;
    // A paused player can gain more travel while the reader is already deep
    // in a list. Only new upward motion may consume that extra distance.
    const next = Math.min(header.limit(), offset, inset() + Math.max(0, offset - previous));
    batch(() => {
      inset.set(next);
      header.move(next);
    });
  };
  // Keep the scroller's origin fixed behind the clipped player while it
  // moves. Android measures a drag relative to that origin, so moving the
  // scroller with the tabs would consume part of the same drag twice.
  const travel = () => header ? header.limit() - header.inset() : 0;
  return {
    inset, height, scroll,
    bind: (node: Pick<ScrollRef, "scrollTo">) => { ref = node; },
    margin: () => -travel(),
    padding: () => travel() + inset(),
  };
}
