/**
 * `count` is a non-negative integer, normally the selectable array's length.
 * `current` is -1 for no selection, or a valid index in that array.
 * Invalid numeric inputs are outside this helper's contract.
 */
export function nextPaletteIndex(current: number, count: number, key: string): number | undefined {
  if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') {
    return undefined;
  }
  if (count === 0) return -1;

  switch (key) {
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    case 'ArrowDown':
      return (current + 1) % count;
    default:
      return current === -1 ? count - 1 : (current + count - 1) % count;
  }
}
