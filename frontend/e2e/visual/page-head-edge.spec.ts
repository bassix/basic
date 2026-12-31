import { expect, test } from '@playwright/test';

import { contrastRatio } from '../../libs/core/basics/contrast';
import { setScheme } from '../helpers/axe';
import { gotoHydrated } from '../helpers/browser';

// The head text of a page with `head.media: 'beside'` and `head.align: 'content'` (issue 1328) sits on the content edge
// with and without a page picture. The starter runs with the default options, so the options are set on the rendered
// head as its own host attributes (what the bindings of bx-page-head set), on the synthetic page of
// e2e/server/styleguide-api.mjs; a layout assertion on x positions, no screenshot. The edge is the left edge of the
// subpage cards below the head.

test.beforeEach(async ({ page }) => {
  // The fixture pictures are not files of the build: a missing asset is a 404 now, so the picture is answered here.
  await page.route('**/fixture-media/*.svg', route =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="gray"/></svg>',
    }),
  );
  await page.route('**/api/pages/**', async route => {
    const api = process.env['SSR_API_BASE_URL'] ?? '';

    await route.fulfill({
      response: await route.fetch({ url: api + new URL(route.request().url()).pathname }),
    });
  });
});

for (const width of [390, 1440] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`projected post dates meet AA on both dark head tones at ${width}px in ${scheme}`, {
      tag: '@starter-demo',
    }, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await gotoHydrated(page, '/en/journal/launch-notes');
      await setScheme(page, scheme);
      const head = page.locator('bx-managed-page bx-page-head');
      const date = head.locator('time');
      await expect(date).toHaveAttribute('datetime', '2026-11-04T09:00:00+00:00');

      for (const tone of ['dark', 'dark-gradient'] as const) {
        // As in the layout case below, apply the host attributes after hydration. The component and managed-page
        // Jest specs verify that the tone input emits these attributes; here the real projected date keeps its
        // caller's encapsulated stylesheet, and the browser resolves the shared surface roles and contrast.
        await head.evaluate((node, tone) => {
          node.setAttribute('data-tone', tone);
          node.setAttribute('data-surface', 'band-dark');
        }, tone);
        await expect(date).toBeVisible();
        const colors = await head.evaluate(node => {
          const date = node.querySelector('time');
          if (!date) throw new Error('Missing projected post date');
          const probe = document.createElement('span');
          node.append(probe);
          const hex = (color: string): string => {
            const channels = color.match(/[\d.]+/g);
            if (!color.startsWith('rgb(') || channels?.length !== 3) {
              throw new Error(`Expected an opaque RGB colour: ${color}`);
            }
            return `#${channels.map(value => Math.round(Number(value)).toString(16).padStart(2, '0')).join('')}`;
          };
          const role = (name: string): string => {
            probe.style.color = `var(--bx-${name})`;
            return hex(getComputedStyle(probe).color);
          };
          const colors = {
            date: hex(getComputedStyle(date).color),
            expected: role('on-band-dark-variant'),
            start: role('band-dark'),
            end: role('band-dark-end'),
            background: hex(getComputedStyle(node).backgroundColor),
            image: getComputedStyle(node).backgroundImage,
          };
          probe.remove();
          return colors;
        });
        expect(colors.date).toBe(colors.expected);
        expect(contrastRatio(colors.date, colors.start)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(colors.date, colors.end)).toBeGreaterThanOrEqual(4.5);
        expect(colors.background).toBe(colors.start);
        if (tone === 'dark') {
          expect(colors.image).toBe('none');
        } else {
          expect(colors.image).toContain('linear-gradient(120deg');
        }
      }
    });
  }
}

for (const width of [390, 1024, 1440] as const) {
  test(`beside and content: the head text is on the content edge with and without a picture at ${width}px`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    // the host bindings of bx-page-head reset the attributes set below when the app hydrates after the server render:
    // set them only once the app is hydrated, otherwise the check races the hydration (issue 1345)
    await gotoHydrated(page, '/en/services');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => {
      const head = document.querySelector('bx-page-head');
      head?.setAttribute('data-media', 'beside');
      head?.setAttribute('data-align', 'content');
    });

    const edges = (): Promise<{ title: number; trail: number; cards: number }> =>
      page.evaluate(() => {
        const left = (selector: string): number => {
          const element = document.querySelector(selector);
          if (!element) throw new Error(`Missing ${selector}`);
          return element.getBoundingClientRect().left;
        };
        return {
          title: left('bx-page-head h1'),
          trail: left('bx-page-head bx-breadcrumbs a'),
          cards: left('bx-managed-page .cards'),
        };
      });

    // a later re-render that drops the options must fail here, not measure the default layout
    await expect(page.locator('bx-page-head')).toHaveAttribute('data-media', 'beside');
    await expect(page.locator('bx-page-head')).toHaveAttribute('data-align', 'content');
    const withPicture = await edges();
    expect(withPicture.title).toBeCloseTo(withPicture.cards, 1);

    await page.evaluate(() =>
      document.querySelector('bx-page-head .hero .wide')?.replaceChildren(),
    );
    await expect(page.locator('bx-page-head')).toHaveAttribute('data-media', 'beside');
    await expect(page.locator('bx-page-head')).toHaveAttribute('data-align', 'content');
    const withoutPicture = await edges();
    expect(withoutPicture.title).toBeCloseTo(withPicture.title, 1);
    expect(withoutPicture.trail).toBeCloseTo(withoutPicture.title, 1);
    expect(withoutPicture.title).toBeCloseTo(withoutPicture.cards, 1);
  });
}
