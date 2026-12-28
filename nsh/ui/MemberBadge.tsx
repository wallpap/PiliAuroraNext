import { Canvas, Path2D, View } from "nsh";
import { LineIcon } from "./HomeIcon";
import { color } from "./Paint";

export const vipColor = () => color.isDark ? "#d44e7d" : "#ff6699";

export function VipBadge() {
  const stroke = () => color.isDark ? "#ccd4dc" : "#ffffff";
  return <View accessibilityLabel="大会员" style={{ position: "absolute", right: -1, bottom: -2, width: 19, height: 19,
    borderRadius: 10, borderWidth: 1.5, borderColor: stroke(), backgroundColor: vipColor(), alignItems: "center", justifyContent: "center" }}>
    <LineIcon path="M6 10H18 M12 6C12 12 9 15 6 17 M14 14L17 17" stroke={stroke()} size={19} />
  </View>;
}

// Coordinates and segment masks follow LevelCanvas in level_icon.dart.
const backgrounds = ["#c0c0c0", "#c0c0c0", "#8bd29b", "#7bcdef", "#febb8b", "#ee672a", "#f04c49"];
const masks = [0x7e, 0x30, 0x6d, 0x79, 0x33, 0x5b, 0x5f, 0x70, 0x7f, 0x7b];
const segments = [
  [629, 55, 248, 68], [809, 55, 68, 180], [809, 235, 68, 180], [629, 347, 248, 68],
  [629, 235, 68, 180], [629, 55, 68, 180], [629, 201, 248, 68],
] as const;

export function MemberLevel(props: { level: number; senior?: boolean }) {
  return <Canvas accessibilityLabel={(props.senior ? "硬核" : "") + props.level + "级"}
    style={{ width: props.senior ? 27 : 20, height: 10 }} draw={(cx, { width, height }) => {
      const right = props.senior ? 1250 : 930;
      cx.scale(width / right, height / 466);
      cx.fillStyle = backgrounds[props.level] ?? backgrounds[6];
      cx.fillRect(0, 48, right, 418);
      cx.fillRect(576, 0, right - 576, 49);
      cx.fillStyle = "#ffffff";
      cx.fill(new Path2D("M56 106H123V347H256V415H56Z M296 106H363V282L420 340L476 282V106H543V304L420 415L296 304Z"));
      if (props.senior) cx.fill(new Path2D("M1040 55H1190L1080 203H1200L990 415L1040 260H930Z"));
      if (props.level === 1) {
        cx.fill(new Path2D("M673 55H787V347H833V415H673V347H719V123H673Z"));
      } else {
        segments.forEach(([x, y, w, h], index) => {
          if (masks[props.level] & (64 >> index)) cx.fillRect(x, y, w, h);
        });
      }
    }} />;
}
