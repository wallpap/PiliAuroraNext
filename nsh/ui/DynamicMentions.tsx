import { cleanup, host, keyboardFrame, List, type ListRef, Overlay, safeArea, Scroll, signal, Text, View, windowSize } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color, Loading } from "./Controls";
import { createRouteList, listViewport } from "./FilteredList";
import { LibraryFooter } from "./LibraryControls";
import { LibraryTool } from "./LibraryRow";
import { LineIcon } from "./HomeIcon";
import { compactCount } from "./VideoRow";
import { UserAvatar } from "./UserAvatar";

type User = { mid: string; name: string };
export type MentionMemory = { keyword: string; selected: User[]; offset: number };
export type Mention = User & { start: number };
export type Range = { start: number; end: number };
type Body = { text: string; mentions?: Mention[] };

// Prefer the old selection when identical names make a prefix/suffix diff ambiguous.
export function editRange(before: string, after: string, selection: Range): Range {
  const delta = after.length - before.length;
  const { start, end } = selection;
  if (end <= before.length && end + delta >= start &&
      after.startsWith(before.slice(0, start)) && after.endsWith(before.slice(end))) {
    return selection;
  }
  let left = 0;
  let right = before.length;
  while (right > end && right + delta > 0 && before[right - 1] === after[right + delta - 1]) right--;
  while (left < Math.min(right, right + delta) && before[left] === after[left]) left++;
  while (right > left && right + delta > left && before[right - 1] === after[right + delta - 1]) right--;
  return { start: left, end: right };
}

export function replaceRange(body: Body, range: Range, text: string, users: User[] = []) {
  const delta = text.length - body.text.length;
  const mentions: Mention[] = [];
  for (const item of body.mentions ?? []) {
    if (item.start + 1 + item.name.length <= range.start) mentions.push(item);
    else if (item.start >= range.end) mentions.push({ ...item, start: item.start + delta });
  }
  let caret = range.start;
  for (const { mid, name } of users) {
    mentions.push({ mid, name, start: caret });
    caret += name.length + 2;
  }
  mentions.sort((a, b) => a.start - b.start);
  return { text, mentions, caret };
}

type Candidate = User & { avatar?: string | null; fans?: number | null };
type Group = { name: string; items: Candidate[] };
type Row = { group: string; user?: never } | { user: Candidate; group?: never };
type Selection = {
  selected: () => User[];
  toggle: (user: User) => void;
  insert: (users: User[]) => void;
};

function CandidateRow(props: Selection & { user: Candidate }) {
  const checked = () => props.selected().some(user => user.mid === props.user.mid);
  const identity = () => props.user.name + "，UID " + props.user.mid;
  return <View style={{ minHeight: 64, flexDirection: "row", alignItems: "center" }}>
    <Button accessibilityLabel={"提及 " + identity()} onPress={() => props.insert([props.user])}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
      style={{ flex: 1, minWidth: 0, minHeight: 64, flexDirection: "row", alignItems: "center", gap: 12 }}>
      <UserAvatar src={props.user.avatar} size={42} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={{ color: color.text, fontSize: 14, numberOfLines: 1 }}>{props.user.name}</Text>
        <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1 }}>
          {props.user.fans == null ? "UID " + props.user.mid : compactCount(props.user.fans) + "粉丝"}
        </Text>
      </View>
    </Button>
    <LibraryTool name={checked() ? "checked" : "select"} label={"选择 " + identity()} run={() => props.toggle(props.user)} />
  </View>;
}

function FollowingResults(props: Selection & { revision: number; keyword: string }) {
  const session = createRouteList<Candidate>(user => user.mid, page => host.call("vod.query", {
    action: "following", page, keyword: props.keyword, roleRevision: props.revision,
  }));
  const { list } = session;
  session.setVisible(true);
  cleanup(session.dispose);
  return <>
    <List {...listViewport(list)} each={list.items()} keyExtractor={user => user.mid}
      keyboardDismissMode="on-drag" estimatedItemSize={64} style={{ flex: 1 }} contentStyle={{ paddingBottom: 76 }}>
      {user => <CandidateRow {...props} user={user()} />}
    </List>
    <LibraryFooter list={list} empty={props.keyword ? "没有找到匹配的关注用户" : "暂无关注"} />
  </>;
}

function GroupedResults(props: Selection & {
  groups: Group[]; memory: MentionMemory; compact: boolean;
}) {
  const rows: Row[] = [];
  const headers: number[] = [];
  for (const group of props.groups) {
    if (!group.items.length) continue;
    if (group.name) {
      headers.push(rows.length);
      rows.push({ group: group.name });
    }
    for (const user of group.items) rows.push({ user });
  }
  let list: ListRef | undefined;
  let restore = props.memory.offset;
  return <List testID="mention-results" ref={node => { list = node; }} each={rows}
    stickyHeaderIndices={props.compact ? [] : headers} keyboardDismissMode="on-drag"
    estimatedItemSize={64} style={{ flex: 1 }} contentStyle={{ paddingBottom: props.compact ? 0 : 76 }}
    onLayout={() => {
      if (restore && list) {
        list.scrollToOffset({ offset: restore, animated: false });
        restore = 0;
      }
    }}
    onScroll={({ offset }) => { props.memory.offset = Math.max(0, offset.y); }}>
    {row => row().user ? <CandidateRow {...props} user={row().user!} />
      : <Text style={{ backgroundColor: color.background, paddingVertical: 10,
        color: color.secondary, fontSize: 14, numberOfLines: 1 }}>{row().group}</Text>}
  </List>;
}

export function MentionPicker(props: {
  revision: number; memory: MentionMemory; cancel: () => void; insert: (users: User[]) => void;
}) {
  const { memory, revision } = props;
  const input = signal(memory.keyword);
  const selected = signal(memory.selected);
  const results = signal<Group[] | null>(null);
  const failure = signal("");
  const fallback = signal<{ keyword: string } | null>(null);
  let owner = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    ++owner;
    clearTimeout(timer);
    memory.keyword = input();
    memory.selected = selected();
  });
  const request = async (keyword: string, current: number) => {
    try {
      const response = await host.call<{ groups: Group[] }>("vod.query", {
        action: "dynamicMentions", keyword, roleRevision: revision,
      });
      if (current === owner) results.set(response.groups.filter(group => group.items.length));
    } catch (error) {
      if (current === owner) failure.set(error instanceof Error ? error.message : "读取提及用户失败");
    }
  };
  const search = (value: string, debounce = false, following = false) => {
    clearTimeout(timer);
    const current = ++owner;
    if (value !== input() || following || fallback()) {
      selected.set([]);
      memory.offset = 0;
    }
    input.set(value);
    results.set(null);
    failure.set("");
    fallback.set(null);
    const keyword = value.trim();
    const run = () => {
      if (current !== owner) return;
      if (following) fallback.set({ keyword });
      else void request(keyword, current);
    };
    if (debounce && keyword) timer = setTimeout(run, 250);
    else run();
  };
  search(input());
  const insert = (users: User[]) => {
    selected.set([]);
    props.insert(users);
  };
  const confirm = () => "确定 (" + selected().length + ")";
  const toggle = (user: User) => {
    const others = selected().filter(item => item.mid !== user.mid);
    selected.set(others.length === selected().length ? [...others, user] : others);
  };
  const selection = { selected, insert, toggle };
  const available = () => Math.max(0, windowSize().height - safeArea().top - Math.max(safeArea().bottom, keyboardFrame().height));
  const compact = () => available() < 340;
  const expanded = signal(memory.offset > 0);
  const full = () => expanded() || available() < 480 || keyboardFrame().height > 0;
  const height = () => full() ? available() : Math.round(available() * 0.65);
  const drag = signal(0);
  let start = 0;
  const release = () => {
    if (drag() > 64 && !expanded()) props.cancel();
    else if (Math.abs(drag()) > 32) expanded.set(drag() < 0);
    drag.set(0);
  };
  return (
    <Overlay onCancel={props.cancel} style={{ left: 0, right: 0, top: 0, bottom: 0, alignItems: "center",
      justifyContent: "flex-end", paddingBottom: Math.max(safeArea().bottom, keyboardFrame().height), backgroundColor: "#05060a99" }}>
      <Button accessible={false} focusable={false} onPress={props.cancel}
        style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />
      <View testID="mention-sheet" style={{ width: "100%", maxWidth: 600,
        height: Math.min(available(), Math.max(120, height() - drag())), backgroundColor: color.background,
        borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 12, paddingBottom: compact() ? 0 : 12 }}>
        {!compact() && <View testID="mention-handle" style={{ height: 35, alignItems: "center", justifyContent: "center" }}
          onTouchStartCapture={event => { start = event.pageY; }}
          onTouchMoveCapture={event => drag.set(event.pageY - start)} onTouchEndCapture={release}
          onTouchCancelCapture={() => drag.set(0)}>
          <View style={{ height: 3, width: 32, borderRadius: 2, backgroundColor: color.secondary }} />
        </View>}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 }}>
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", backgroundColor: color.surface, borderRadius: 24 }}>
            <LibraryTool name="search" label="搜索" run={() => search(input())} />
            <Input accessibilityLabel="搜索提及用户" placeholder="输入你想@的人" returnKeyType="search"
              value={input()} onChange={({ value }) => search(value, true)} onSubmit={({ text }) => search(text)}
              style={{ flex: 1, minWidth: 0, minHeight: 44, fontSize: 14,
                color: color.text, backgroundColor: "transparent", placeholderColor: color.secondary }} />
            {!!input() && <Button accessibilityLabel="清空搜索" onPress={() => search("")}
              style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <LineIcon path="M6 6L18 18 M6 18L18 6" stroke={color.secondary} size={18} />
            </Button>}
          </View>
          <Action quiet label="取消" run={props.cancel} />
          {compact() && !!selected().length && <Action compact label={confirm()} primary run={() => insert(selected())} />}
        </View>
        <Each of={fallback() ? [fallback()!] : []}>{query => (
          <FollowingResults {...selection} revision={revision} keyword={query().keyword} />
        )}</Each>
        {!fallback() && (failure() || results()?.length === 0 ? (
          <Scroll style={{ flex: 1 }} contentStyle={{ gap: 8, alignItems: "center", paddingVertical: 8 }} keyboardDismissMode="on-drag">
            <Text style={{ color: color.secondary }}>{failure() || "没有找到可提及的用户"}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
              <Action label="重试" run={() => search(input())} />
              <Action label="从关注中选择" run={() => search(input(), false, true)} />
            </View>
          </Scroll>
        ) : results() ? <GroupedResults {...selection} groups={results()!} memory={memory} compact={compact()} />
          : <Loading label="正在查找用户…" />)}
        {!compact() && !!selected().length && <Button accessibilityLabel={confirm()} onPress={() => insert(selected())}
          activeStyle={{ opacity: 0.75 }} focusVisibleStyle={{ borderColor: color.text }}
          style={{ position: "absolute", bottom: 16, right: 16, borderRadius: 16, width: 56, height: 56,
            borderWidth: 2, borderColor: "transparent", backgroundColor: color.accent, alignItems: "center", justifyContent: "center" }}>
          <LineIcon path="M4 12L10 18L20 6" size={24} stroke={color.background} />
        </Button>}
      </View>
    </Overlay>
  );
}
