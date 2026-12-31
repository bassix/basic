import { expect } from '@playwright/test';

import { gotoHydrated } from '../helpers/browser';
import { drainGuideRoutes, test } from '../helpers/styleguide';

test.afterEach(drainGuideRoutes);

// Exercise the real editor panel separately from the exact-width CMS specimens.
for (const width of [390, 1024, 1440, 3840]) {
  test(`block examples fill the available width with content height at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    // the disclosure is a server-rendered button until the app hydrates: a click before that is lost, and the
    // panel never opens (#1798)
    await gotoHydrated(page, '/en/styleguide/features');
    const examples = page.locator('#block-examples bx-block-examples');
    await examples.getByRole('button', { name: 'Block examples', exact: true }).click();
    const preview = examples.locator('bx-block-preview-frame');
    await expect(preview).toHaveAttribute('data-width', 'available');
    await expect(preview.locator('bx-text-block')).toBeVisible();
    await expect(preview).toBeVisible();
    const geometry = await preview.evaluate(host => {
      const parent = host.parentElement;
      const stage = host.querySelector('.stage');
      const frame = host.querySelector('.frame');
      const canvas = host.querySelector('.canvas');
      if (parent === null || stage === null || frame === null || canvas === null) {
        throw new Error('Missing block example frame');
      }
      return {
        parentWidth: parent.getBoundingClientRect().width,
        hostWidth: host.getBoundingClientRect().width,
        frameWidth: frame.getBoundingClientRect().width,
        frameHeight: frame.getBoundingClientRect().height,
        canvasHeight: canvas.getBoundingClientRect().height,
        scrolls: stage.scrollWidth > stage.clientWidth,
      };
    });
    expect(geometry.hostWidth).toBeGreaterThan(0);
    expect(geometry.hostWidth).toBeCloseTo(geometry.parentWidth, 0);
    expect(geometry.frameWidth).toBeCloseTo(geometry.parentWidth, 0);
    expect(geometry.frameHeight).toBeGreaterThan(0);
    expect(geometry.frameHeight).toBeCloseTo(geometry.canvasHeight, 0);
    expect(geometry.scrolls).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}
