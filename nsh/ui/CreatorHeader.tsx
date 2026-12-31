import { cleanup, Clipboard, Image, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, BackButton, color } from "./Controls";
import type { Preview } from "./Gallery";
import { Hint } from "./Hint";
import { LineIcon } from "./HomeIcon";
import { LibraryTool } from "./LibraryRow";
import { UserAvatar } from "./UserAvatar";
import { compactCount } from "./VideoRow";

export type CreatorCard = {
  name: string; avatar?: string | null; banner?: string | null; verified?: string | null; signature: string;
  fans: number | null; followingCount?: number | null; likes?: number | null; archives?: number | null;
  following: boolean | null; blocked: boolean | null;
};

export type SpaceActions = {
  goBack?: () => void;
  manage?: (page: "profile" | "privacy") => void;
  preview: Preview;
  search: () => void;
  relations: (mode: "fans" | "following") => void;
};

const hover = () => ({ backgroundColor: color.surface });
const focus = () => ({ backgroundColor: color.divider });

export function CreatorHeader(props: SpaceActions & { mid: string; card: CreatorCard }) {
  const wide = signal(false);
  const notice = signal("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request = 0;
  cleanup(() => { ++request; clearTimeout(timer); });
  const show = (message: string) => {
    ++request;
    clearTimeout(timer);
    notice.set(message);
    timer = setTimeout(() => notice.set(""), 1800);
  };
  const copy = async (label: string, value: string) => {
    const current = ++request;
    try {
      await Clipboard.writeText(value);
      if (current === request) show("已复制" + label);
    } catch {
      if (current === request) show("复制失败，请重试");
    }
  };
  function Count(p: { label: string; value: number; mode?: "fans" | "following" }) {
    const exact = () => p.label + " " + p.value;
    const reveal = () => show(exact());
    return <View role="button" focusable accessibilityLabel={p.mode ? "查看" + p.label : "查看获赞数"}
      accessibilityDescription={exact()} accessibilityHint={p.mode ? "长按查看完整数字" : undefined}
      onPress={() => p.mode ? props.relations(p.mode) : reveal()}
      onLongPress={reveal} onContextMenu={reveal} tooltip={<Hint label={exact()} />}
      style={{ flex: 1, minWidth: 0, minHeight: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" }}
      hoverStyle={hover()} focusVisibleStyle={focus()} activeStyle={{ opacity: 0.7 }}>
      <Text style={{ color: color.text, fontWeight: "600", fontSize: 14, textAlign: "center" }}>
        {compactCount(p.value) + " " + p.label}
      </Text>
    </View>;
  }
  function Identity() {
    return <View style={{ flex: wide() ? 1 : undefined, minWidth: 0 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Button accessibilityLabel="复制昵称" accessibilityDescription={props.card.name} tooltip={<Hint label="复制昵称" />}
          onPress={() => void copy("昵称", props.card.name)} hoverStyle={hover()} focusVisibleStyle={focus()}
          style={{ minHeight: 44, flexShrink: 1, minWidth: 0, justifyContent: "center", borderRadius: 8 }}>
          <Text style={{ color: color.text, fontSize: 20, fontWeight: "700", numberOfLines: 1 }}>{props.card.name}</Text>
        </Button>
        <View style={{ flexGrow: 1 }} />
        <LibraryTool name="search" label="搜索空间" run={props.search} />
        <Button accessibilityLabel="复制空间链接" tooltip={<Hint label="复制空间链接" />}
          onPress={() => void copy("空间链接", "https://space.bilibili.com/" + props.mid)}
          style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}
          hoverStyle={hover()} focusVisibleStyle={focus()}>
          <LineIcon path="M9 15L15 9 M10 7L12 5A5 5 0 0 1 19 12L17 14 M14 17L12 19A5 5 0 0 1 5 12L7 10" size={20} stroke={color.secondary} />
        </Button>
      </View>
      {!!props.card.verified && <Text style={{ color: color.accent, fontSize: 13, lineHeight: 20 }}>{props.card.verified}</Text>}
      {!!props.card.signature?.trim() && <View selectable>
        <Text style={{ color: color.text, fontSize: 14, lineHeight: 21 }}>
          {props.card.signature.trim().replace(/\n{2,}/g, "\n")}
        </Text>
      </View>}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <Button accessibilityLabel="复制 UID" accessibilityDescription={props.mid} tooltip={<Hint label="复制 UID" />}
          onPress={() => void copy(" UID", props.mid)} hoverStyle={hover()} focusVisibleStyle={focus()}
          style={{ minHeight: 44, justifyContent: "center", borderRadius: 8 }}>
          <Text style={{ color: color.secondary, fontSize: 13 }}>{"UID " + props.mid}</Text>
        </Button>
        {props.manage && <View style={{ flexDirection: "row", gap: 4 }}>
          <Action label="编辑资料" quiet="accent" run={() => props.manage?.("profile")} />
          <Action label="空间设置" quiet="accent" run={() => props.manage?.("privacy")} />
        </View>}
      </View>
    </View>;
  }
  return <View testID="creator-identity" onLayout={({ bounds }) => wide.set(bounds.size.width >= 568)}>
    {!wide() && !!props.card.banner && <Button accessibilityLabel="查看空间头图"
      onPress={() => props.preview([props.card.banner!], 0)} activeStyle={{ opacity: 0.8 }}
      style={{ marginHorizontal: -16, marginTop: -16, marginBottom: -24, aspectRatio: 3.2, maxHeight: 148 }}>
      <Image src={props.card.banner} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
    </Button>}
    {!wide() && props.card.banner && props.goBack &&
      <View style={{ position: "absolute", left: -8, top: -8, backgroundColor: color.background, borderRadius: 22 }}>
        <BackButton run={props.goBack} />
      </View>}
    <View style={{ flexDirection: "row", alignItems: "center", gap: wide() ? 16 : 8 }}>
      {(wide() || !props.card.banner) && props.goBack && <BackButton run={props.goBack} />}
      <View style={{ backgroundColor: color.background, padding: 3, borderRadius: 48 }}>
        {props.card.avatar ? <Button accessibilityLabel="查看头像" tooltip={<Hint label="查看头像" />}
          onPress={() => props.preview([props.card.avatar!], 0)} activeStyle={{ opacity: 0.75 }}>
          <UserAvatar src={props.card.avatar} size={wide() ? 80 : 68} />
        </Button> : <UserAvatar size={wide() ? 80 : 68} />}
      </View>
      {wide() && <Identity />}
      <View style={{ flexDirection: "row", alignItems: "center", flex: wide() ? undefined : 1,
        width: wide() ? 260 : undefined, alignSelf: wide() ? "center" : "flex-end" }}>
        {props.card.fans != null && <Count label="粉丝" mode="fans" value={props.card.fans} />}
        {props.card.followingCount != null && <Count label="关注" mode="following" value={props.card.followingCount} />}
        {props.card.likes != null && <Count label="获赞" value={props.card.likes} />}
      </View>
    </View>
    {!wide() && <Identity />}
    {!!notice() && <Text accessibilityLiveRegion="polite" style={{ position: "absolute", alignSelf: "center", top: 0,
      paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, color: color.onInverseSurface, backgroundColor: color.inverseSurface,
      pointerEvents: "none", fontSize: 14 }}>{notice()}</Text>}
  </View>;
}
