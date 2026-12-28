import { color } from "./Paint";

type IconRole = Exclude<keyof typeof color, "isDark">;

// Module-level icon definitions outlive the active palette.
export function icon(path: string, stroke: string = "text") {
  return {
    path,
    get stroke() {
      return Object.hasOwn(color, stroke) && stroke !== "isDark" ? color[stroke as IconRole] : stroke;
    },
  };
}
