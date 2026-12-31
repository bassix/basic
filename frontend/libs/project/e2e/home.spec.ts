import { expect } from '@playwright/test';

import { expectNoAxeViolations } from '../../../e2e/helpers/axe';
import { gotoHydrated, test } from '../../../e2e/helpers/browser';
import { SITE_DEFAULT_LOCALE } from '../../../e2e/helpers/site-languages';

// Build-out example and canary (#1023): this folder is a build-out path, picked up by the Playwright project `project`
// without any change to the starter config or CI. A build-out replaces this file with its own journeys.
for (const width of [390, 1440]) {
  test(`the home page renders and passes axe at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await gotoHydrated(page, `/${SITE_DEFAULT_LOCALE}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoAxeViolations(page, `home ${width}`);
  });
}
