import { nextPaletteIndex } from './palette-selection';

describe('nextPaletteIndex', () => {
  it.each([
    [0, 3, 'ArrowDown', 1],
    [2, 3, 'ArrowDown', 0],
    [2, 3, 'ArrowUp', 1],
    [0, 3, 'ArrowUp', 2],
    [1, 3, 'Home', 0],
    [1, 3, 'End', 2],
    [-1, 3, 'ArrowDown', 0],
    [-1, 3, 'ArrowUp', 2],
    [-1, 3, 'Home', 0],
    [-1, 3, 'End', 2],
    [0, 1, 'ArrowDown', 0],
    [0, 1, 'ArrowUp', 0],
  ])('moves from %i of %i with %s to %i', (current, count, key, expected) => {
    expect(nextPaletteIndex(current, count, key)).toBe(expected);
  });

  it.each(['ArrowDown', 'ArrowUp', 'Home', 'End'])(
    'returns no selection for %s with no results',
    key => {
      expect(nextPaletteIndex(-1, 0, key)).toBe(-1);
    },
  );

  it.each(['Enter', 'Escape', 'Tab', 'ArrowLeft'])(
    'leaves %s unhandled with or without results',
    key => {
      expect(nextPaletteIndex(1, 3, key)).toBeUndefined();
      expect(nextPaletteIndex(-1, 0, key)).toBeUndefined();
    },
  );

  it('returns the same index on repeated calls with identical inputs', () => {
    expect(nextPaletteIndex(2, 3, 'ArrowDown')).toBe(0);
    expect(nextPaletteIndex(2, 3, 'ArrowDown')).toBe(0);
  });
});
