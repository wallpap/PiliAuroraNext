// Measure the content area, not the window: the same route can sit beside a rail.
export const catalogGap = 10;

// Flutter stores these widths in logical pixels. A sparse profile uses 240 for each slider.
export function cardWidth(value?: number | null) {
  return value != null && value >= 150 && value <= 500 ? value : 240;
}

export function catalogGrid(width: () => number, minWidth: number, ratio: number, details: number) {
  const columns = () => Math.max(1, Math.floor((width() + catalogGap) / (minWidth + catalogGap)));
  const estimatedHeight = () => ((width() + catalogGap) / columns() - catalogGap) / ratio + details;
  return { columns, estimatedHeight };
}
