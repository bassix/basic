import { expect } from '@playwright/test';

import { waitForHydratedPicture } from '../helpers/browser';
import { drainGuideRoutes, test } from '../helpers/styleguide';

test.afterEach(drainGuideRoutes);

// #987: every top-level label of a navigation row (plain item, linked parent, parent without a page) sits on one
// baseline with one item height, so no parent is drawn lower than its neighbours. Measured on the style guide's header
// navigation example in the pinned image (the same fonts as the references); equal within half a pixel.
for (const width of [1024, 1440, 3840]) {
  test(`header navigation labels share one baseline at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/en/styleguide/components/navigation');
    await waitForHydratedPicture(page);
    await page.evaluate(() => document.fonts.ready);

    const nav = page.locator('[data-visual="navigation"] .tall bx-navigation').first();
    const boxes = await nav.evaluate(element =>
      Array.from(element.querySelectorAll<HTMLElement>('ul.items > li')).map(item => {
        const label = item.querySelector<HTMLElement>(
          ':scope > .parent > a, :scope > a, :scope > .parent > .toggle, :scope > .group',
        );
        const box = (label ?? item).getBoundingClientRect();
        const chevron = item.querySelector<HTMLElement>(':scope > .parent > .toggle bx-icon');
        const range = document.createRange();

        range.selectNodeContents(label ?? item);

        return {
          chevron: chevron?.getBoundingClientRect().top ?? null,
          height: box.height,
          label: range.getBoundingClientRect().top,
          top: box.top,
        };
      }),
    );

    expect(boxes.length).toBeGreaterThanOrEqual(4);
    // at least one parent with a chevron is part of the comparison
    expect(boxes.some(box => box.chevron !== null)).toBe(true);
    for (const box of boxes) {
      expect(Math.abs(box.top - (boxes[0]?.top ?? 0))).toBeLessThanOrEqual(0.5);
      expect(Math.abs(box.height - (boxes[0]?.height ?? 0))).toBeLessThanOrEqual(0.5);
      expect(Math.abs(box.label - (boxes[0]?.label ?? 0))).toBeLessThanOrEqual(0.5);
    }
  });
}
