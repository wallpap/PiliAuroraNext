import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { color, Surface } from "./Paint";
import { SymbolIcon } from "./HomeIcon";
import { icon } from "./IconSource";
import type { createDiscoverySession } from "./DiscoverySession";

const links = [
  { id: "ranking", label: "排行榜", src: icon("M3 20V10H9V20 M9 20V4H15V20 M15 20V13H21V20H3", "secondaryColor") },
  { id: "weekly", label: "每周必看", src: icon("M3 6H21V21H3Z M7 3V8 M17 3V8 M3 11H21 M9 16L11 18 15 14", "accent") },
  { id: "precious", label: "入站必刷", src: icon("M12 3L15 9 22 10 17 15 18 22 12 18 6 22 7 15 2 10 9 9Z", "tertiary") },
] as const;

export function PopularLinks(props: { select: ReturnType<typeof createDiscoverySession>["selectFeed"] }) {
  return (
    <View style={{ flexDirection: "row", gap: 8, paddingTop: 10, paddingBottom: 4 }}>
      {links.map((link) => (
        <Button accessibilityLabel={`打开${link.label}`} onPress={() => props.select(link.id)}
          style={{ flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", height: 66,
            borderRadius: 16, gap: 4, borderWidth: 2, borderColor: "transparent" }}
          hoverStyle={{ borderColor: color.divider }} focusVisibleStyle={{ borderColor: color.accent }}
          activeStyle={{ opacity: 0.75 }}>
          <Surface kind="tonal" />
          <SymbolIcon source={link.src} size={24} />
          <Text style={{ fontSize: 13, color: color.onSecondaryContainer, numberOfLines: 1 }}>{link.label}</Text>
        </Button>
      ))}
    </View>
  );
}
