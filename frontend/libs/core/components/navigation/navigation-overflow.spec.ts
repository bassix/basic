import { visibleCount } from './navigation-overflow';

describe('visibleCount (priority+ navigation)', () => {
  const widths = [100, 100, 100, 100];

  it('keeps every item when the row fits', () => {
    expect(visibleCount(widths, 430, 60, 10)).toBe(4);
  });

  it('moves the trailing items behind the More button when the row is too narrow', () => {
    // 3 items + 2 gaps + gap + More = 300 + 20 + 10 + 60 = 390 <= 400; 4 items need 430 > 400
    expect(visibleCount(widths, 400, 60, 10)).toBe(3);
    expect(visibleCount(widths, 300, 60, 10)).toBe(2);
  });

  it('never counts the More button when nothing overflows', () => {
    expect(visibleCount(widths, 430, 500, 10)).toBe(4);
  });

  it('leaves only the More button when not even one item fits next to it', () => {
    expect(visibleCount(widths, 150, 60, 10)).toBe(0);
  });

  it('handles an empty list', () => {
    expect(visibleCount([], 0, 60, 10)).toBe(0);
  });
});
