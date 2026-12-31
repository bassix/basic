import { cutEdges } from './cut-edges';

describe('cut edges of a focused control', () => {
  const box = { left: 16, top: 780.25, right: 304, bottom: 824.25 };

  it('accepts a whole control and the pixel that whole-pixel scrolling leaves outside', () => {
    expect(cutEdges(box, box)).toEqual([]);
    expect(cutEdges(box, { ...box, bottom: box.bottom - 1 })).toEqual([]);
    expect(cutEdges(box, { ...box, top: box.top + 1 })).toEqual([]);
  });

  it('rejects more than one pixel above or below', () => {
    expect(cutEdges(box, { ...box, top: box.top + 1.25 })).toEqual(['top: 1.25 px']);
    expect(cutEdges(box, { ...box, bottom: box.bottom - 12 })).toEqual(['bottom: 12.00 px']);
  });

  it('rejects any clipping at the sides, also where the visible area is above 97 percent', () => {
    expect(cutEdges(box, { ...box, right: box.right - 6 })).toEqual(['right: 6.00 px']);
    expect(cutEdges(box, { ...box, left: box.left + 0.5 })).toEqual(['left: 0.50 px']);
  });

  it('rejects a hidden control, whose two rectangles are empty and therefore equal', () => {
    const none = { left: 0, top: 0, right: 0, bottom: 0 };

    expect(cutEdges(none, none)).toEqual(['the control has no size']);
    expect(cutEdges({ ...box, right: box.left }, { ...box, right: box.left })).toEqual([
      'the control has no size',
    ]);
    expect(cutEdges({ ...box, bottom: box.top }, { ...box, bottom: box.top })).toEqual([
      'the control has no size',
    ]);
  });

  it('rejects a control outside the visible area', () => {
    const none = { left: 0, top: 0, right: 0, bottom: 0 };

    expect(cutEdges(box, none)).toEqual(['no part of the control is visible']);
    // a control of less than one pixel in height would otherwise fit into the tolerance
    expect(cutEdges({ ...box, bottom: box.top + 0.5 }, { ...box, bottom: box.top })).toEqual([
      'no part of the control is visible',
    ]);
  });

  it('rejects rectangles without numbers', () => {
    expect(cutEdges({ ...box, left: NaN }, box)).toEqual(['the control has no size']);
    expect(cutEdges(box, { ...box, top: NaN })).toEqual(['no part of the control is visible']);
  });
});
