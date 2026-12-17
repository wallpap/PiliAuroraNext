import { Image } from "nsh";
import { color } from "./Controls";

// Inline the small monochrome artwork so embedded hosts need no asset directory.
function icon(path: string, stroke = color.text) {
  return "data:image/svg+xml;base64," + btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">` +
    `<path d="${path}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  );
}

const icons = {
  home: icon("M3 10 12 3 21 10V20H15V14H9V20H3Z", color.accent),
  dynamics: icon("M3 5H21V18H13L8 21V18H3Z M7 10H17 M7 14H13"),
  mine: icon("M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M4 21a8 6 0 0 1 16 0"),
  mail: icon("M3 5H21V19H3Z M3 6L12 13 21 6"),
  search: icon("M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 15L21 21", color.secondary),
  refresh: icon("M20 10a8 8 0 1 0 0 5 M20 4V10H14", color.secondary),
  settings: icon("M3 7H6 M12 7H21 M6 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M3 17H12 M18 17H21 M12 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0"),
};

export function HomeIcon(props: { name: keyof typeof icons }) {
  return <Image src={icons[props.name]} style={{ width: 24, height: 24 }} />;
}
