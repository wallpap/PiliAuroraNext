import { cleanup, host, List, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";
import { createFilteredList } from "./FilteredList";
import { UserAvatar } from "./UserAvatar";

export type DynamicAuthor = { mid: string; name: string; avatar: string | null; updated: boolean };
type Page = { items: DynamicAuthor[]; offset: string | null };

export function createDynamicAuthors(revision: number) {
  const list = createFilteredList<DynamicAuthor, string | null, Page>({
    first: null, key: item => item.mid, next: page => page.offset,
  });
  cleanup(list.dispose);
  const refresh = () => list.load(offset => host.call<Page>("vod.query", {
    action: "dynamicAuthors", roleRevision: revision, offset,
  }));
  void refresh();
  return { list, refresh };
}

export function DynamicAuthors(props: {
  authors: ReturnType<typeof createDynamicAuthors>;
  selected?: string;
  select: (author: DynamicAuthor) => void;
}) {
  const { list } = props.authors;
  return (
    <>
      {!!list.items().length && (
        <List horizontal each={list.items()} keyExtractor={item => item.mid} estimatedItemSize={66}
          style={{ height: 72 }} onLoadMore={list.prefetch}
          footer={() => list.more() && !list.error() && (
            <Action compact label="更多作者" disabled={list.loading()} run={() => void list.load()} />
          )}>
          {item => (
            <Button accessibilityLabel={`筛选${item().name}的动态`} selected={props.selected === item().mid}
              onPress={() => props.select(item())} style={{ width: 66, alignItems: "center", gap: 3 }}>
              <View style={{ padding: 2, borderWidth: 2, borderRadius: 24,
                borderColor: props.selected === item().mid ? color.accent : "transparent" }}>
                <UserAvatar src={item().avatar} size={40} />
                {item().updated && props.selected !== item().mid && (
                  <View style={{ position: "absolute", right: 1, top: 1, width: 9, height: 9,
                    borderRadius: 5, backgroundColor: color.accent }} />
                )}
              </View>
              <Text style={{ maxWidth: 62, numberOfLines: 1, fontSize: 12,
                color: props.selected === item().mid ? color.accent : color.secondary }}>{item().name}</Text>
            </Button>
          )}
        </List>
      )}
      {!!list.error() && (
        <Action compact quiet label="重新加载关注作者" run={() => void list.load()} />
      )}
    </>
  );
}
