export interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * The browser scrolls to a focused control in whole pixels while its text gives it a fractional position. So up to one
 * pixel of its upper or lower edge may stay outside (issue 2599). Nothing scrolls sideways here: no tolerance.
 */
const SCROLL_ROUNDING = 1;

const empty = ({ left, top, right, bottom }: Edges): boolean => !(right > left && bottom > top);

/**
 * What keeps a control from being visible as a whole, given its box and the part of it that nothing cuts off: no size,
 * no visible part, or the edges that lie outside, each with the missing pixels. The list is empty when it is whole.
 */
export function cutEdges(box: Edges, visible: Edges): string[] {
  if (empty(box)) return ['the control has no size'];
  if (empty(visible)) return ['no part of the control is visible'];

  const cut: [string, number, number][] = [
    ['left', visible.left - box.left, 0],
    ['right', box.right - visible.right, 0],
    ['top', visible.top - box.top, SCROLL_ROUNDING],
    ['bottom', box.bottom - visible.bottom, SCROLL_ROUNDING],
  ];

  return cut
    .filter(([, pixels, tolerance]) => !(pixels <= tolerance))
    .map(([edge, pixels]) => `${edge}: ${pixels.toFixed(2)} px`);
}
