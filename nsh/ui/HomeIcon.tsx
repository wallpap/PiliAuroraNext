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
  downloads: icon("M2 9V6Q2 4 4 4H9L12 7H20Q22 7 22 9V19Q22 21 20 21H4Q2 21 2 19V11H9L15 17 19 13 M15 17V10", "accent"),
  history: icon("M3 10a9 9 0 1 1 1 7 M3 4V10H9 M12 7V12L16 15", "accent"),
  later: icon("M9 17L3 21V5Q3 3 5 3H14 M8 14a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 10V14L18 16", "accent"),
  subscriptions: icon("M7 2H17 M4 6H20 M4 10H20Q22 10 22 12V20Q22 22 20 22H4Q2 22 2 20V12Q2 10 4 10Z M6 13L10 16 6 19Z M14 16H19 M16.5 13.5V18.5", "accent"),
  favorites: icon("M12 3L15 9 22 10 17 15 18 22 12 18 6 22 7 15 2 10 9 9Z", "accent"),
  following: icon("M3 8H21V21H3Z M6 4H18 M10 12L15 15 10 18Z", "accent"),
};

const incognito = "M2 11H22 M5 11L8 3 12 4 16 3 19 11 M3 17a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0 M14 17a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0 M10 17Q12 15 14 17";

const icons = {
  ...libraryIcons,
  switchAccount: icon("M3 7V21H17 M7 3H21V17H7Z M12 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M10 16a4 3 0 0 1 8 0"),
  incognito: icon(incognito),
  incognitoOff: icon(incognito + " M3 3L21 21"),
  help: icon("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M9 9a3 3 0 1 1 5 2L12 13V14 M12 17V17.1", "secondary"),
  clear: icon("M6 6L18 18 M6 18L18 6", "secondary"),
  home: icon("M6 10L12 5 18 10V19H15V13H9V19H6Z", "accent"),
  dynamics: icon("M7 3H17 M5 6H19 M6 9H18Q21 9 21 12V18Q21 21 18 21H6Q3 21 3 18V12Q3 9 6 9Z M9 12L14 15 9 18Z M17 13V17"),
  notifications: icon("M5 18H19L17 15V10a5 5 0 0 0-10 0V15Z M12 3V5 M10 21H14"),
  mine: icon("M9 8a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M5 19V18C5 14 19 14 19 18V19Z"),
  mail: icon("M3 5H21V19H3Z M3 6L12 13 21 6"),
  scan: icon("M2 6V2H6 M18 2H22V6 M2 18V22H6 M18 22H22V18 M6 6H10V10H6Z M14 6H18V10H14Z M6 14H10V18H6Z M14 14H14.1 M18 14H18.1 M16 16H16.1 M14 18H14.1 M18 18H18.1", "onSurfaceVariant"),
  search: icon("M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 15L21 21", "secondary"),
  refresh: icon("M20 10a8 8 0 1 0 0 5 M20 4V10H14", "secondary"),
  settings: icon("M10 3H14L14.5 5 17 6.5 19 6 21 9 19 11V13L21 15 19 18 17 17.5 14.5 19 14 21H10L9.5 19 7 17.5 5 18 3 15 5 13V11L3 9 5 6 7 6.5 9.5 5Z M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0"),
};

export function HomeIcon(props: { name: keyof typeof icons; stroke?: string }) {
  return <LineIcon path={icons[props.name].path} stroke={props.stroke ?? icons[props.name].stroke} size={21} />;
}

// The active dynamics glyph uses the same cutouts as CustomIcons.motion_photos_on.
const filledIcons = {
  home: "M2 12L12 3 22 12H19V20H14V14H10V20H5V12Z",
  dynamics: "M6 8H18Q22 8 22 12V18Q22 22 18 22H6Q2 22 2 18V12Q2 8 6 8Z M9 12V18L14 15Z M16 12V18H18V12Z M4 5H20V7H4Z M6 2H18V4H6Z",
  mine: "M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M4 20V18C4 12.7 20 12.7 20 18V20Z",
};

export function NavigationIcon(props: { name: keyof typeof filledIcons; selected: boolean; tint?: string }) {
  return <Canvas accessible={false} style={{ width: 24, height: 24, pointerEvents: "none" }}
    draw={(cx, { width, height }) => {
      cx.scale(width / 24, height / 24);
      if (props.selected) {
        cx.fillStyle = props.tint ?? color.onSecondaryContainer;
        cx.fill(new Path2D(filledIcons[props.name]));
      } else {
        cx.strokeStyle = color.secondary;
        cx.lineWidth = 2;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.stroke(new Path2D(icons[props.name].path));
      }
    }} />;
}
