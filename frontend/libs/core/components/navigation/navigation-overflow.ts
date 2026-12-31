/**
 * Priority+ layout: how many of the leading items of a navigation row fit next to a "More" button. All items fit
 * (and no "More" button is needed) when their widths plus gaps stay within the available width; otherwise the result
 * is the largest count whose items, gaps and "More" button fit, possibly 0.
 */
export function visibleCount(
  widths: readonly number[],
  available: number,
  moreWidth: number,
  gap: number,
): number {
  const used = (count: number, extra: number): number => {
    const sum = widths.slice(0, count).reduce((total, width) => total + width, 0);
    const gaps = Math.max(count - 1, 0) * gap;

    return sum + gaps + extra;
  };

  if (used(widths.length, 0) <= available) {
    return widths.length;
  }

  for (let count = widths.length - 1; count > 0; count -= 1) {
    if (used(count, gap + moreWidth) <= available) {
      return count;
    }
  }

  return 0;
}
