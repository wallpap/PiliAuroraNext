import { signal } from "nsh";
import type { AccountStatus } from "./Profile";

export type Board = "trending" | "discover" | "ranking";
export type Word = {
  keyword: string; title: string; icon: string | null; live: boolean; reason: string | null; pinned: boolean;
};

type Query = { action: "searchBoard"; board: Board; revision: number };
type Read = (query: Query) => Promise<Word[]>;

// The three readers belong to one visit, including trips to results and back.
// No input text goes to a board, and only the full ranking asks for pinned rows.
export function createSearchBoards(status: AccountStatus | null, read: Read) {
  let alive = true;
  const full = signal(false);
  const landing = { offset: 0 };
  const reader = (board: Board) => {
    const items = signal<Word[]>([]);
    const loading = signal(false);
    const failed = signal(false);
    const position = signal({ firstVisible: 0 });
    const load = async () => {
      if (!alive || !status || loading()) return;
      loading.set(true);
      failed.set(false);
      try {
        const words = await read({ action: "searchBoard", board, revision: status.revision });
        if (!Array.isArray(words)) throw new Error("搜索榜单格式错误");
        if (alive) {
          items.set(words);
          position.set({ firstVisible: 0 });
        }
      } catch {
        if (alive) failed.set(true);
      } finally {
        if (alive) loading.set(false);
      }
    };
    return { board, items, loading, failed, load, position };
  };
  const trending = status && status.preferences.enableHotKey !== false ? reader("trending") : null;
  const discover = status && status.preferences.enableSearchRcmd !== false ? reader("discover") : null;
  const ranking = reader("ranking");
  let started = false;
  let rankingStarted = false;
  return {
    // Reuse completed boards when toggling recording. In-flight reads
    // belong to their original profile revision and must be discarded.
    updateProfile(next: AccountStatus) {
      if (!alive || !status || !!status.incognito !== !!next.incognito ||
          status.preferences.recordSearchHistory === next.preferences.recordSearchHistory ||
          status.roleRevisions[2] !== next.roleRevisions[2] || status.roles[2] !== next.roles[2] ||
          !!trending !== (next.preferences.enableHotKey !== false) ||
          !!discover !== (next.preferences.enableSearchRcmd !== false) ||
          trending?.loading() || discover?.loading() || ranking.loading()) return false;
      status = next;
      return true;
    },
    start() {
      if (started || !alive) return;
      started = true;
      void trending?.load();
      void discover?.load();
    },
    trending, discover, ranking, full, landing,
    expand: () => {
      if (!trending || !alive) return;
      full.set(true);
      if (!rankingStarted) {
        rankingStarted = true;
        void ranking.load();
      }
    },
    dispose: () => { alive = false; },
  };
}
export type SearchBoards = ReturnType<typeof createSearchBoards>;
