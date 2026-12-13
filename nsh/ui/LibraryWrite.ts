import { signal } from "nsh";

export type Receipt = { state: "saved" | "unknown" };

// The route owns the draft. An uncertain receipt can only be resolved by
// leaving the draft and re-reading the affected data.
export function createLibraryWrite<Change>(
  write: (change: Change) => Promise<Receipt>,
  saved: (change: Change) => void,
) {
  const saving = signal(false);
  const review = signal(false);
  const failure = signal("");
  let alive = true;

  const submit = async (change: Change) => {
    if (!alive || saving() || review()) return;
    saving.set(true);
    failure.set("");
    let receipt: Receipt;
    try {
      receipt = await write(change);
    } catch (error) {
      if (alive) failure.set(error instanceof Error ? error.message : "操作失败，请重试");
      return;
    } finally {
      if (alive) saving.set(false);
    }
    if (!alive) return;
    if (receipt?.state === "saved") saved(change);
    else review.set(true);
  };
  return {
    saving, review, failure, submit,
    reset() { review.set(false); failure.set(""); },
    dispose() { alive = false; },
  };
}

export function createSelection() {
  const selection = signal(new Set<string>());
  const toggle = (key: string) => {
    const next = new Set(selection());
    if (!next.delete(key)) next.add(key);
    selection.set(next);
  };
  return { selection, toggle };
}
