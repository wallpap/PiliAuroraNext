import { Canvas, Path2D } from "nsh";
import { color } from "./Controls";
import { icon } from "./IconSource";

export function LineIcon(props: { path: string; stroke: string; size: number }) {
  return <Canvas accessible={false} style={{ width: props.size, height: props.size, pointerEvents: "none" }}
    draw={(cx, { width, height }) => {
      cx.scale(width / 24, height / 24);
      cx.strokeStyle = props.stroke;
      cx.lineWidth = 2;
      cx.lineCap = "round";
      cx.lineJoin = "round";
      cx.stroke(new Path2D(props.path));
    }} />;
}

export function SymbolIcon(props: { source: ReturnType<typeof icon>; size: number }) {
  return <LineIcon path={props.source.path} stroke={props.source.stroke} size={props.size} />;
}

export const libraryIcons = {
  downloads: icon("M3 19H21V14 M3 19V14 M12 3V15 M7 10L12 15 17 10", color.accent),
  history: icon("M3 10a9 9 0 1 1 1 7 M3 4V10H9 M12 7V12L16 15", color.accent),
  later: icon("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M12 6V12L16 15", color.accent),
  subscriptions: icon("M5 3H19V21L12 16L5 21Z M9 8H15 M12 5V11", color.accent),
  favorites: icon("M12 3L15 9 22 10 17 15 18 22 12 18 6 22 7 15 2 10 9 9Z", color.accent),
  following: icon("M3 8H21V21H3Z M6 4H18 M10 12L15 15 10 18Z", color.accent),
};

const icons = {
  ...libraryIcons,
  switchAccount: icon("M4 8H20L16 4 M20 16H4L8 20"),
  help: icon("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M9 9a3 3 0 1 1 5 2L12 13V14 M12 17V17.1", color.secondary),
  clear: icon("M6 6L18 18 M6 18L18 6", color.secondary),
  home: icon("M3 10 12 3 21 10V20H15V14H9V20H3Z", color.accent),
  dynamics: icon("M5 3H19 M3 6H21 M3 9H21V21H3Z M10 12L15 15 10 18Z"),
  notifications: icon("M5 18H19L17 15V10a5 5 0 0 0-10 0V15Z M12 3V5 M10 21H14"),
  mine: icon("M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M4 21a8 6 0 0 1 16 0"),
  mail: icon("M3 5H21V19H3Z M3 6L12 13 21 6"),
  search: icon("M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 15L21 21", color.secondary),
  refresh: icon("M20 10a8 8 0 1 0 0 5 M20 4V10H14", color.secondary),
  settings: icon("M3 7H6 M12 7H21 M6 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M3 17H12 M18 17H21 M12 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0"),
};

export function HomeIcon(props: { name: keyof typeof icons; stroke?: string }) {
  return <LineIcon path={icons[props.name].path} stroke={props.stroke ?? icons[props.name].stroke} size={21} />;
}
