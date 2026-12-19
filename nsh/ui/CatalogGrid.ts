// Measure the content area, not the window: the same route can sit beside a rail.
export const catalogGap = 10;

export function catalogGrid(width: () => number, minWidth: number, ratio: number, details: number) {
  const columns = () => Math.max(1, Math.floor((width() + catalogGap) / (minWidth + catalogGap)));
  const estimatedHeight = () => ((width() + catalogGap) / columns() - catalogGap) / ratio + details;
  return { columns, estimatedHeight };
}
