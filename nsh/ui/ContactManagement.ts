import { signal } from "nsh";
import type { Contact, Request } from "./DirectSession";

type Setting = "mute" | "contentPush";
type Change = Setting | "remove";
type Receipt = { state: "saved" | "unknown" } | { state: "rejected"; message: string };
type Switch = boolean | null | "loading" | "failed";
type Hooks = {
  sending: (peer: string) => boolean;
  hasDraft: (peer: string) => boolean;
  muted: (peer: string, value: boolean | null) => void;
  removed: (contact: Contact, confirmed: boolean) => void;
};

// Reads and confirmations belong to one panel. A submitted write belongs to the
// account, even when Back has already returned to the session list.
export function createContactManagement(request: Request, hooks: Hooks) {
  const contact = signal<Contact | null>(null);
  const confirm = signal<"contentPush" | "remove" | null>(null);
  const pending = signal<string | null>(null);
  const feedback = signal("");
  const switches = { mute: signal<Switch>("loading"), contentPush: signal<Switch>("loading") };
  let alive = true;
  const read = async (setting: Setting) => {
    const target = contact();
    if (!target || !alive) return;
    const field = switches[setting];
    field.set("loading");
    try {
      const value = await request<boolean | null>({ kind: "contactSetting", peer: target.peer, setting });
      if (contact() !== target) return;
      if (value !== null && typeof value !== "boolean") throw new Error();
      field.set(value);
      if (setting === "mute") hooks.muted(target.peer, value);
    } catch {
      if (contact() === target) field.set("failed");
    }
  };
  const open = (row: Contact) => {
    if (!alive || pending() || contact()) return;
    contact.set({ ...row });
    feedback.set("");
    void read("mute");
    void read("contentPush");
  };
  const back = () => {
    if (!contact()) return false;
    if (confirm()) confirm.set(null);
    else contact.set(null);
    return true;
  };
  const hasDraft = () => !!contact() && hooks.hasDraft(contact()!.peer);
  const busy = () => !!pending() || (!!contact() && hooks.sending(contact()!.peer));
  const change = async (action: Change) => {
    const target = contact();
    if (!alive || !target || pending() || hooks.sending(target.peer)) return;
    const peer = target.peer;
    const current = action === "remove" ? null : switches[action]();
    if (action === "remove" ? hooks.hasDraft(peer) : typeof current !== "boolean") return;
    if (confirm() && confirm() !== action) return;
    feedback.set("");
    if (!confirm() && (action === "remove" || (action === "contentPush" && current))) {
      confirm.set(action);
      return;
    }
    confirm.set(null);
    pending.set(peer);
    let result: Receipt;
    try {
      result = await request<Receipt>(action === "remove" ? { kind: "removeSession", peer }
        : { kind: "setContactSetting", peer, setting: action, enabled: !current });
    } catch {
      result = { state: "unknown" };
    }
    if (!alive) return;
    pending.set(null);
    if (result?.state === "rejected") {
      if (contact() === target) feedback.set(result.message);
      return;
    }
    const saved = result?.state === "saved";
    if (action === "remove") {
      if (contact() === target) contact.set(null);
      hooks.removed(target, saved);
      return;
    }
    if (action === "mute") hooks.muted(peer, saved ? !current : null);
    if (contact() !== target) return;
    if (saved) {
      switches[action].set(!current);
      feedback.set("已保存");
    } else {
      feedback.set("保存结果待确认，请核对重新读取的设置。");
      void read(action);
    }
  };
  return {
    contact, confirm, pending, feedback, switches, open, back, change, hasDraft, busy,
    retry(setting: Setting) {
      if (switches[setting]() === "failed" && !pending()) void read(setting);
    },
    close() { confirm.set(null); contact.set(null); },
    dispose() { alive = false; contact.set(null); },
  };
}
