import { expect } from '@playwright/test';

import { drainGuideRoutes, test } from '../helpers/styleguide';

test.afterEach(drainGuideRoutes);

// The navigation specimens of the style guide (issue 2070) at 200% text: the page does not scroll sideways at any of
// the widths, and a specimen keeps the width of its navigation (it scrolls inside its own focusable frame instead).
for (const width of [390, 768, 1024, 1440]) {
  test(`the style guide navigation specimens do not widen the page at ${width} px and 200% text`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      const sheet = new CSSStyleSheet();

      sheet.replaceSync('html{font-size:200% !important}');
      document.adoptedStyleSheets = [sheet];
    });
    await page.goto('/en/styleguide/templates');
    const frames = page.locator('[data-visual="admin-sidebarEntry"] .nav-full');

    await expect(frames.first()).toBeVisible();
    expect(await page.locator('html').evaluate(root => root.scrollWidth - root.clientWidth)).toBe(
      0,
    );
    for (const frame of await frames.all()) {
      const state = await frame.evaluate(element => {
        const nav = element.querySelector('bx-admin-nav');

        return {
          navigationSqueezed: (nav?.scrollWidth ?? 0) > (nav?.clientWidth ?? 0),
          scrolls: element.scrollWidth > element.clientWidth,
          focusable: element.getAttribute('tabindex') === '0',
        };
      });

      expect(state.navigationSqueezed, 'the navigation keeps its width').toBe(false);
      if (state.scrolls) expect(state.focusable, 'a scrolling frame is focusable').toBe(true);
    }
  });
}
