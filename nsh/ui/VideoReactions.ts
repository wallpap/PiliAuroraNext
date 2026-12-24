import { signal } from "nsh";

export type Reactions = { like: boolean; dislike?: boolean; coin: number; favorite: boolean };
type Spending = { expected: Reactions; limit: number };
export type Change =
  | { kind: "dislike"; disliked: boolean }
  | { kind: "like"; liked: boolean }
  | ({ kind: "coin"; amount: number; withLike: boolean } & Spending)
  | ({ kind: "triple" } & Spending);
export type ReactionRequest = Change | { kind: "read" };
export type Receipt =
  | { state: "current" | "confirmed" | "partial" | "changed"; snapshot: Reactions }
  | { state: "rejected"; message: string }
  | { state: "unknown" };

type Phase = "loading" | "ready" | "writing" | "failed" | "checking" | "unchecked" | "review";
export const complete = (s: Reactions) => s.like && s.coin > 0 && s.favorite;

function valid(s: Reactions | undefined) {
  return s && typeof s.like === "boolean" && typeof s.favorite === "boolean" &&
    (s.dislike === undefined || typeof s.dislike === "boolean") && !(s.like && s.dislike) &&
    Number.isInteger(s.coin) && s.coin >= 0 && s.coin <= 2;
}

function feedback(change: Change, receipt: Extract<Receipt, { snapshot: Reactions }>) {
  if (receipt.state === "changed") return "互动状态已变化，本次没有提交。请重新确认。";
  if (change.kind === "like") return change.liked ? "点赞成功" : "已取消点赞";
  if (change.kind === "dislike") return change.disliked ? "点踩成功" : "已取消点踩";
  const spent = receipt.snapshot.coin - change.expected.coin;
  if (change.kind === "coin") {
    return `已投 ${spent} 枚硬币${receipt.state === "partial" ? "，点赞未确认" : ""}`;
  }
  return `${receipt.state === "partial" ? "三连未全部完成" : "三连成功"}，本次投币 ${spent} 枚`;
}

// The view owns one instance for a single (main account revision, aid). A read
// after a lost receipt can reopen review, but can never resubmit the mutation.
export function createReactions(request: (data: ReactionRequest) => Promise<Receipt>) {
  const snapshot = signal<Reactions | null>(null);
  const initial = signal<Reactions | null>(null);
  const phase = signal<Phase>("loading");
  const message = signal("");
  let alive = true;
  const read = async (checking: boolean) => {
    phase.set(checking ? "checking" : "loading");
    message.set("");
    try {
      const result = await request({ kind: "read" });
      if (!alive) return;
      if (result?.state !== "current" || !valid(result.snapshot)) throw new Error("互动状态不完整");
      if (!initial()) initial.set(result.snapshot);
      snapshot.set(result.snapshot);
      phase.set(checking ? "review" : "ready");
    } catch (error) {
      if (!alive) return;
      phase.set(checking ? "unchecked" : "failed");
      message.set(error instanceof Error ? error.message : "互动状态读取失败");
    }
  };
  const submit = async (change: Change) => {
    if (!alive || phase() !== "ready" || !snapshot()) return;
    if ("expected" in change && change.expected !== snapshot()) return;
    phase.set("writing");
    message.set("");
    let receipt: Receipt;
    try {
      receipt = await request(change);
    } catch {
      receipt = { state: "unknown" };
    }
    if (!alive) return;
    if (receipt?.state === "rejected") {
      message.set(receipt.message);
    } else if ((receipt?.state === "confirmed" || receipt?.state === "partial" || receipt?.state === "changed") &&
        valid(receipt.snapshot)) {
      snapshot.set(receipt.snapshot);
      message.set(feedback(change, receipt));
    } else {
      await read(true);
      return;
    }
    phase.set("ready");
  };
  void read(false);
  return {
    snapshot, initial, phase, message, submit,
    retry() {
      if (alive && (phase() === "failed" || phase() === "unchecked")) void read(phase() === "unchecked");
    },
    review() { if (phase() === "review") phase.set("ready"); },
    membership(favorite: boolean) {
      const state = snapshot();
      if (alive && state && state.favorite !== favorite && phase() === "ready") {
        snapshot.set({ ...state, favorite });
        message.set("");
      }
    },
    dispose() { alive = false; },
  };
}
