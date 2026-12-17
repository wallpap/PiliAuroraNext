import { color } from "./Controls";

// Inline the small monochrome artwork so embedded hosts need no asset directory.
export function icon(path: string, stroke = color.text) {
  return "data:image/svg+xml;base64," + btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">` +
    `<path d="${path}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  );
}
