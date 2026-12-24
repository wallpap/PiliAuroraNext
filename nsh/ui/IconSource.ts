import { color } from "./Paint";

export function icon(path: string, stroke = color.text) {
  return { path, stroke };
}
