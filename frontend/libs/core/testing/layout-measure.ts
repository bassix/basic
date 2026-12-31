/** Geometry captured by the browser; validation stays independent of Playwright and the DOM. */
export interface Frame {
  readonly left: number;
  readonly right: number;
}

export interface PublicMeasure {
  readonly width: number;
  readonly scrollWidth: number;
  readonly header: Frame | null;
  readonly main: Frame | null;
  readonly footer: Frame | null;
  readonly placed: readonly (Frame & {
    readonly where: string;
    readonly kind: 'full' | 'content' | 'reading';
  })[];
  readonly insets: readonly (Frame & { readonly where: string; readonly padding: number })[];
}

export function publicFrameFailures(
  measure: PublicMeasure,
  expected: { readonly content: number; readonly minGutter: number },
  width: number,
): string[] {
  const failures: string[] = [];
  const check = (valid: boolean, label: string): void => {
    if (!valid) failures.push(label);
  };
  for (const [name, frame] of [
    ['header', measure.header],
    ['main', measure.main],
    ['footer', measure.footer],
  ] as const) {
    check(frame !== null, `${name}: missing frame`);
    if (frame === null) continue;
    check(Math.abs(frame.left - (width - frame.right)) < 0.5, `${name}: mirrored edges`);
    check(frame.left >= expected.minGutter - 1, `${name}: minimum gutter`);
    check(frame.right - frame.left > expected.content - 1, `${name}: content too narrow`);
    check(frame.right - frame.left < expected.content + 1, `${name}: content too wide`);
  }
  const edge = measure.main;
  if (edge !== null) {
    for (const [name, frame] of [
      ['header', measure.header],
      ['footer', measure.footer],
    ] as const) {
      if (frame === null) continue;
      check(Math.abs(frame.left - edge.left) <= 1, `${name}: shared left edge`);
      check(Math.abs(frame.right - edge.right) <= 1, `${name}: shared right edge`);
    }
  }
  for (const inset of measure.insets) {
    check(inset.padding <= 1, `${inset.where}: own gutter`);
    if (edge === null) continue;
    check(Math.abs(inset.left - edge.left) <= 1, `${inset.where}: left edge`);
    check(Math.abs(inset.right - edge.right) <= 1, `${inset.where}: right edge`);
  }
  for (const item of measure.placed) {
    if (item.kind === 'full') {
      check(item.left >= -1, `${item.where}: outside viewport left`);
      check(item.right <= width + 1, `${item.where}: outside viewport right`);
    } else if (edge !== null) {
      check(Math.abs(item.left - edge.left) <= 1, `${item.where}: left edge`);
      const right =
        item.kind === 'content' ? Math.abs(item.right - edge.right) : item.right - edge.right;
      check(right <= 1, `${item.where}: right edge`);
    }
  }
  return failures;
}

export function legalFrameFailures(
  main: Frame,
  blocks: readonly Frame[],
  expected: Frame,
): string[] {
  return [main, ...blocks].flatMap((frame, index) => [
    ...(Math.abs(frame.left - expected.left) <= 1 ? [] : [`legal ${index}: left edge`]),
    ...(Math.abs(frame.right - expected.right) <= 1 ? [] : [`legal ${index}: right edge`]),
  ]);
}
