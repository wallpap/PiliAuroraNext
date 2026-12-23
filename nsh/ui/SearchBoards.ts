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
  return {
    start() {
      if (started || !alive) return;
      started = true;
      void trending?.load();
      void discover?.load();
    },
    trending, discover, ranking, full,
    expand: () => {
      if (!trending || !alive) return;
      full.set(true);
      if (!ranking.items().length) void ranking.load();
    },
    dispose: () => { alive = false; },
  };
}
export type SearchBoards = ReturnType<typeof createSearchBoards>;
