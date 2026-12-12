import { cleanup, host, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { ConfirmBlock, type ChangeBlock } from "./Blacklist";
import { Action, color } from "./Controls";
import { VideoRow, type Video } from "./VideoRow";

type Followed = { mid: string; name: string; signature: string };
type CreatorCard = {
  name: string; signature: string; fans: number | null; following: boolean | null; blocked: boolean | null;
};
type Page<T> = { items: T[]; hasMore: boolean };
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : "请求失败，请重试";

function pageState<T>(loadPage: (page: number) => Promise<Page<T>>, key: (item: T) => string) {
  const items = signal<T[]>([]);
  const busy = signal(false);
  const error = signal("");
  const more = signal(false);
  let page = 1;
  let generation = 0;
  cleanup(() => { ++generation; });
  const load = async (reset = false) => {
    if (busy() && !reset) return;
    if (reset) {
      ++generation;
      items.set([]);
      more.set(false);
      page = 1;
    }
    const current = generation;
    busy.set(true);
    error.set("");
    try {
      const result = await loadPage(page);
      if (current !== generation) return;
      const merged = new Map(items().map((item) => [key(item), item]));
      for (const item of result.items) merged.set(key(item), item);
      items.set([...merged.values()]);
      more.set(result.hasMore && page < 100);
      ++page;
    } catch (failure) {
      if (current === generation) error.set(errorText(failure));
    } finally {
      if (current === generation) busy.set(false);
    }
  };
  void load();
  return { items, busy, error, more, load };
}

function PageFooter(props: { busy: boolean; error: string; more: boolean; empty: boolean; emptyLabel: string; load: () => void }) {
  return props.error ? (
    <View style={{ gap: 8 }}>
      <Text style={{ color: color.text }}>{props.error}</Text>
      <Action label="重试" run={props.load} />
    </View>
  ) : props.busy ? <Text style={{ color: color.secondary }}>正在加载…</Text>
    : props.more ? <Action label="加载更多" run={props.load} />
    : props.empty ? <Text style={{ color: color.secondary }}>{props.emptyLabel}</Text>
    : null;
}

export function Following(props: { open: (mid: string) => void }) {
  const page = pageState<Followed>(
    (page) => host.call("vod.query", { action: "following", page }),
    (item) => item.mid,
  );
  return (
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      <View style={{ alignItems: "flex-start" }}>
        <Action label="刷新" disabled={page.busy()} run={() => void page.load(true)} />
      </View>
      <List each={page.items()} keyExtractor={(item) => item.mid} estimatedItemSize={72} style={{ flex: 1 }}>
        {(item) => (
          <Button accessibilityLabel={`查看 ${item().name} 的投稿`} onPress={() => props.open(item().mid)}
            style={{
              minHeight: 72, alignItems: "flex-start", justifyContent: "center", gap: 5,
              borderBottomWidth: 1, borderBottomColor: color.divider,
            }}>
            <Text style={{ color: color.text, fontSize: 16, fontWeight: "600" }}>{item().name}</Text>
            <Text style={{ color: color.secondary, numberOfLines: 1 }}>{item().signature}</Text>
          </Button>
        )}
      </List>
      <PageFooter busy={page.busy()} error={page.error()} more={page.more()} empty={!page.items().length}
        emptyLabel="暂无关注" load={() => void page.load()} />
    </View>
  );
}

export function Creator(props: {
  mid: string; revision?: number; open: (bvid: string) => void; currentVideo?: string; changeBlock: ChangeBlock;
}) {
  const card = signal<CreatorCard | null>(null);
  const busy = signal(false);
  const confirming = signal(false);
  const needsRefresh = signal(false);
  const message = signal("");
  let alive = true;
  cleanup(() => { alive = false; });
  const page = pageState<Video>(
    (page) => host.call("vod.query", { action: "creatorVideos", mid: props.mid, page }),
    (item) => item.bvid,
  );
  const load = async () => {
    if (busy()) return;
    busy.set(true);
    message.set("");
    try {
      const result = await host.call<CreatorCard>("vod.query", { action: "creator", mid: props.mid });
      if (alive) {
        card.set(result);
        const missing = result.blocked == null && result.following != null;
        needsRefresh.set(missing);
        if (missing) message.set("暂时无法核对黑名单状态");
      }
    } catch (failure) {
      if (alive) message.set(errorText(failure));
    } finally {
      if (alive) busy.set(false);
    }
  };
  const toggle = async () => {
    const current = card();
    const roleRevision = props.revision;
    if (!current || current.following === null || current.blocked !== false || roleRevision === undefined ||
        busy() || needsRefresh() || confirming()) return;
    busy.set(true);
    message.set("");
    try {
      const following = await host.call<boolean>("vod.query", {
        action: "setFollowing", mid: props.mid, selected: !current.following, roleRevision,
      });
      if (alive) card.set({ ...current, following });
    } catch (failure) {
      if (alive) {
        needsRefresh.set(true);
        message.set(errorText(failure));
      }
    } finally {
      if (alive) busy.set(false);
    }
  };
  const confirmBlock = async () => {
    const current = card();
    const revision = props.revision;
    if (!alive || !confirming() || current?.blocked == null || revision === undefined || busy() || needsRefresh()) return;
    confirming.set(false);
    busy.set(true);
    message.set("");
    const result = await props.changeBlock(props.mid, !current.blocked, revision);
    if (!alive) return;
    busy.set(false);
    if (result.state === "saved") {
      card.set({ ...current, following: false, blocked: !current.blocked });
    } else if (result.state === "rejected") {
      message.set(result.message);
    } else {
      needsRefresh.set(true);
      message.set("操作结果待确认，请刷新名片核对");
    }
  };
  void load();

  return (
    <View style={{ width: "100%", maxWidth: 760, gap: 10 }}>
      {card() && (
        <View style={{ gap: 6 }}>
          <Text style={{ color: color.text, fontSize: 19, fontWeight: "700" }}>{card()?.name}</Text>
          {card()?.fans !== null && <Text style={{ color: color.secondary }}>{`${card()?.fans} 粉丝`}</Text>}
          {!!card()?.signature && <Text style={{ color: color.secondary }}>{card()?.signature}</Text>}
        </View>
      )}
      <View style={{ alignItems: "flex-start", gap: 8 }}>
        {props.revision !== undefined && (confirming() ? (
          <ConfirmBlock mid={props.mid} name={card()!.name} blocked={card()!.blocked!}
            confirm={() => void confirmBlock()} cancel={() => confirming.set(false)} />
        ) : (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {card()?.following != null && !card()?.blocked && (
              <Action label={card()?.following ? "取消关注" : "关注"} primary={!card()?.following}
                disabled={busy() || needsRefresh()} run={() => void toggle()} />
            )}
            {card()?.blocked != null && <Action label={card()?.blocked ? "解除拉黑" : "拉黑"}
              disabled={busy() || needsRefresh()} run={() => { message.set(""); confirming.set(true); }} />}
          </View>
        ))}
        {!!message() && <Text style={{ color: color.text }}>{message()}</Text>}
        {!!message() && <Action label="刷新名片" disabled={busy()} run={() => void load()} />}
      </View>
      <Text style={{ color: color.text, fontSize: 16, fontWeight: "600" }}>投稿</Text>
      <List each={page.items().filter((item) => item.bvid !== props.currentVideo)} keyExtractor={(item) => item.bvid}
        estimatedItemSize={101} viewport="parent">
        {(item) => <VideoRow video={item()} open={() => props.open(item().bvid)} />}
      </List>
      <PageFooter busy={page.busy()} error={page.error()} more={page.more()} empty={!page.items().length}
        emptyLabel="暂无投稿" load={() => void page.load()} />
    </View>
  );
}
