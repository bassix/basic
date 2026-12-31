import { type Locator } from '@playwright/test';

/**
 * The distance between the first baselines of label and value for every row of a contact list, in CSS pixels. The label
 * has the smaller type, so its upper edge is no measure for the line it stands on (issues 3072 and 3086).
 */
export function baselineOffsets(list: Locator): Promise<number[]> {
  return list.evaluate(node => {
    // An empty inline block stands on the baseline of the line it is put in.
    const baseline = (element: Element | null): number => {
      if (element === null) throw new Error('Missing label or value');
      const mark = node.ownerDocument.createElement('span');
      mark.style.display = 'inline-block';
      element.prepend(mark);
      const { bottom } = mark.getBoundingClientRect();
      mark.remove();
      return bottom;
    };

    return [...node.querySelectorAll('.detail')].map(row =>
      Math.abs(baseline(row.querySelector('dt')) - baseline(row.querySelector('dd a'))),
    );
  });
}
