import { Image, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color } from "./Paint";
import { SymbolIcon } from "./HomeIcon";
import { icon } from "./IconSource";
import type { createDiscoverySession } from "./DiscoverySession";

const links = [
  { id: "ranking", label: "排行榜", image: "a3f11218aaf4521b4967db2ae164ecd3052586b9",
    fallback: icon("M3 20V10H9V20 M9 20V4H15V20 M15 20V13H21V20H3", "secondaryColor") },
  { id: "weekly", label: "每周必看", image: "552ebe8c4794aeef30ebd1568b59ad35f15e21ad",
    fallback: icon("M3 6H21V21H3Z M7 3V8 M17 3V8 M3 11H21 M9 16L11 18 15 14", "accent") },
  { id: "precious", label: "入站必刷", image: "3693ec9335b78ca57353ac0734f36a46f3d179a9",
    fallback: icon("M12 3L15 9 22 10 17 15 18 22 12 18 6 22 7 15 2 10 9 9Z", "tertiary") },
] as const;

export function PopularLinks(props: { select: ReturnType<typeof createDiscoverySession>["selectFeed"] }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-evenly", paddingTop: 12, paddingBottom: 7 }}>
      {links.map(link => {
        const loaded = signal(false);
        return <Button accessibilityLabel={`打开${link.label}`} onPress={() => props.select(link.id)}
          style={{ minWidth: 48, alignItems: "center", justifyContent: "center", borderRadius: 12, gap: 4 }}
          hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
          activeStyle={{ opacity: 0.75 }}>
          <View style={{ width: 35, height: 35, alignItems: "center", justifyContent: "center" }}>
            {!loaded() && <SymbolIcon source={link.fallback} size={26} />}
            <Image src={`https://i0.hdslb.com/bfs/archive/${link.image}.png`} onLoad={() => loaded.set(true)}
              style={{ position: "absolute", width: 35, height: 35, objectFit: "contain" }} />
          </View>
          <Text style={{ fontSize: 12, lineHeight: 17, color: color.onSurface, numberOfLines: 1 }}>{link.label}</Text>
        </Button>;
      })}
    </View>
  );
}
