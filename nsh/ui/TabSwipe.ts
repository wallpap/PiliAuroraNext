import { batch, reduceMotion, type GestureResponderEvent } from "nsh";

// Capture runs on the parent first. A horizontal strip or text editor below it
// can claim the touch without stopping native scrolling or selection.
let generation = 0;
export function cancelTabSwipe() {
  generation++;
}

// A page moves by its own width, a tab mark by its own (smaller) width.
export function tabSlide(offset: number, dragging: boolean) {
  return {
    translate: `${offset * 100}% 0`,
    transitionProperty: "translate", transitionTimingFunction: "ease-out" as const,
    transitionDuration: dragging || reduceMotion() ? 0 : 200,
  };
}

export function tabSwipe(scope: () => string | undefined | null, move: (step: number) => void,
  preview?: (dx: number | null) => void) {
  let start: { identifier: number; pageX: number; pageY: number; generation: number; scope?: string; horizontal: boolean } | undefined;
  const cancel = () => {
    if (start?.horizontal) preview?.(null);
    start = undefined;
  };
  const current = (id: number) => start && start.identifier === id && start.generation === generation &&
    start.scope === scope() ? start : undefined;
  return {
    onTouchStartCapture({ identifier, pageX, pageY, touches }: GestureResponderEvent) {
      cancel();
      const key = scope();
      if (touches.length === 1 && key !== null) start = { identifier, pageX, pageY, generation, scope: key, horizontal: false };
    },
    // The page moves with the finger, so the original button may still be
    // under it on release. Claim horizontal drags before the button can fire.
    onMoveShouldSetResponderCapture: preview && ((event: GestureResponderEvent) => {
      const from = current(event.identifier);
      if (!from || event.touches.length !== 1) return false;
      return Math.abs(event.pageX - from.pageX) >= Math.max(8, Math.abs(event.pageY - from.pageY) * 2);
    }),
    onResponderGrant: preview && (() => true),
    onResponderTerminate: preview && cancel,
    onTouchMoveCapture: preview && (({ identifier, pageX, pageY, touches }: GestureResponderEvent) => {
      const from = current(identifier);
      if (!from || touches.length !== 1) return cancel();
      const dx = pageX - from.pageX;
      if (!from.horizontal) {
        const dy = pageY - from.pageY;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        if (Math.abs(dx) < Math.abs(dy) * 2) return cancel();
        from.horizontal = true;
      }
      preview(dx);
    }),
    onTouchEndCapture({ identifier, pageX, pageY }: GestureResponderEvent) {
      const from = current(identifier);
      batch(() => {
        cancel();
        if (!from) return;
        const dx = pageX - from.pageX;
        if (Math.abs(dx) >= Math.max(48, Math.abs(pageY - from.pageY) * 2)) move(-Math.sign(dx));
      });
    },
    onTouchCancelCapture: cancel,
  };
}
