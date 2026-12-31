import { expect } from '@playwright/test';

import { gotoHydrated } from '../helpers/browser';
import { FIRST_LOCALE } from '../helpers/site-languages';
import { drainGuideRoutes, test } from '../helpers/styleguide';
import { styleguideText } from '../helpers/styleguide-text';

test.afterEach(drainGuideRoutes);

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1024, 1440]) {
    test(`contents stays below the header at the end of the long Basics page: ${width}, ${scheme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: scheme });
      await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/basics#basics-layers`);
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      if (width < 1024)
        await page
          .getByRole('button', { name: styleguideText(FIRST_LOCALE, 'toc.button'), exact: true })
          .click();
      // Stacking tokens belong to the starter header; replacements are checked for actual occlusion below.
      if (await page.locator('bx-public-shell > bx-public-header').count()) {
        const layers = await page.getByRole('banner').evaluate(header => {
          const panel = document.querySelector('#styleguide-toc-panel');
          const bar = document.querySelector('bx-styleguide-toc .bar');
          if (!panel || !bar) throw new Error('Missing contents');
          return {
            header: Number(getComputedStyle(header).zIndex),
            panel: Number(getComputedStyle(panel).zIndex),
            bar: Number(getComputedStyle(bar).zIndex),
          };
        });
        expect(layers.header).toBeGreaterThan(layers.panel);
        expect(layers.header).toBeGreaterThan(layers.bar);
      }
      const header = page.getByRole('banner');
      const box = await header.boundingBox();
      expect(box).not.toBeNull();
      const overHeader = await page.evaluate(
        ({ x, y }) =>
          Boolean(
            document
              .elementFromPoint(x, y)
              ?.closest('#styleguide-toc-panel, bx-styleguide-toc .bar'),
          ),
        { x: (box?.x ?? 0) + 10, y: (box?.y ?? 0) + 10 },
      );
      expect(overHeader).toBe(false);
    });
  }
  test(`phone-to-desktop resize keeps the highlighted late section visible in Contents: ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 600 });
    await page.emulateMedia({ colorScheme: scheme });
    await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/basics#basics-layers`);
    await expect(page.locator('#styleguide-toc-panel a[aria-current="location"]')).toHaveAttribute(
      'href',
      /#basics-layers$/,
    );
    await expect(page.locator('#styleguide-toc-panel')).toBeHidden();
    expect(await page.locator('#styleguide-toc-panel').evaluate(panel => panel.scrollTop)).toBe(0);
    await page.setViewportSize({ width: 1440, height: 600 });
    // Desktop reflow exposes the new final Quotes section; its highlighted sidebar link must stay visible.
    await expect(page.locator('#basics-quotes')).toBeInViewport();
    await expect(page.locator('#styleguide-toc-panel a[aria-current="location"]')).toHaveAttribute(
      'href',
      /#basics-quotes$/,
    );
    await expect
      .poll(async () =>
        page.locator('#styleguide-toc-panel').evaluate(
          (panel, headerBottom) => {
            const link = panel.querySelector('a[aria-current="location"]');
            if (!link) return false;
            const list = panel.getBoundingClientRect();
            const current = link.getBoundingClientRect();
            return (
              current.top >= Math.max(list.top, headerBottom) &&
              current.bottom <= Math.min(list.bottom, innerHeight)
            );
          },
          await page.getByRole('banner').evaluate(header => header.getBoundingClientRect().bottom),
        ),
      )
      .toBe(true);
    expect(
      await page.locator('#styleguide-toc-panel').evaluate(panel => panel.scrollTop),
    ).toBeGreaterThan(0);
  });
}

// The page cannot scroll its last section up to the header here; it is the one that is read all the same (issue 3037).
for (const width of [1024, 1440]) {
  for (const footer of [0, 520]) {
    test(`the last section is marked at the end of the page, also with a high footer: ${width} x 600, ${footer} px more`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 600 });
      const sections = page.locator('#styleguide-toc-panel a[href*="#"]');
      const jump = (): Promise<void> =>
        page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight }));
      await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/basics`);
      await page.getByRole('contentinfo').evaluate((element, more) => {
        element.style.paddingBottom = `${more}px`;
      }, footer);
      // the observation starts anew with the higher footer
      await page.evaluate(() => dispatchEvent(new Event('resize')));
      await expect(sections.first()).toHaveAttribute('aria-current', 'location');
      await jump();
      await expect(sections.last()).toHaveAttribute('aria-current', 'location');
      await page.evaluate(() => scrollTo({ top: 0 }));
      await expect(sections.first()).toHaveAttribute('aria-current', 'location');
    });
  }
}
