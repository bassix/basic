import { type Page, expect, test } from '@playwright/test';

import { alignedSection } from '../helpers/aligned-section';

// The content page template (#990) as a visitor sees it: a Page with a hero, steps and subpage cards, a Group overview
// and a post, at 390 and 1440 px, light and dark. The pages come from the synthetic API of e2e/server/styleguide-api.mjs
// (the server render calls it); the images are answered here by a browser route, so
// no media is stored. References are taken in the pinned container of bin/e2e-visual.sh only.
const PAGES = [
  { name: 'page', path: '/en/services', title: 'Web design, hosting and SEO' },
  { name: 'group', path: '/en/guides', title: 'Guides' },
  { name: 'post', path: '/en/journal/launch-notes', title: 'Relaunch for a regional bakery' },
] as const;

const SVG = (hue: number): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
  `<stop offset="0" stop-color="hsl(${hue} 60% 55%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360} 55% 35%)"/></linearGradient></defs>` +
  `<rect width="1600" height="900" fill="url(#g)"/><circle cx="1180" cy="300" r="190" fill="white" fill-opacity="0.18"/>` +
  `<circle cx="420" cy="640" r="260" fill="white" fill-opacity="0.12"/></svg>`;

async function open(page: Page, path: string, scheme: 'light' | 'dark'): Promise<void> {
  await page.context().addCookies([
    { name: 'bx_theme', value: 'basic', url: 'http://localhost' },
    { name: 'bx_scheme', value: scheme, url: 'http://localhost' },
  ]);
  // the browser asks for the page again after hydration: the same fixture server answers it
  await page.route('**/api/pages/**', async route => {
    const api = process.env['SSR_API_BASE_URL'] ?? '';
    const response = await route.fetch({ url: api + new URL(route.request().url()).pathname });

    await route.fulfill({ response });
  });
  await page.route('**/fixture-media/*.svg', route => {
    const name = /([a-z-]+)\.svg$/.exec(route.request().url())?.[1] ?? 'hero';
    const hue =
      ({ hero: 28, 'web-design': 200, hosting: 160 } as Record<string, number>)[name] ?? 40;

    return route.fulfill({ contentType: 'image/svg+xml', body: SVG(hue) });
  });
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    Array.from(document.images).every(image => image.complete && image.naturalWidth > 0),
  );
  // as in components.spec.ts: the header does not stick and the texture (noise) is left out of the capture
  await page.getByRole('banner').evaluate(header => {
    header.style.setProperty('position', 'static', 'important');
  });
  await page.addStyleTag({
    content: `
      body::before { display: none !important; }
    `,
  });
  await page.mouse.move(0, 0);
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1440] as const) {
    for (const { name, path, title } of PAGES) {
      test(`${scheme} ${name} at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, path, scheme);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
        // the head, the text or cards and the contact band belong to every template
        await expect(page.locator('bx-managed-page bx-contact-cta')).toBeVisible();
        await expect(await alignedSection(page.locator('main'))).toHaveScreenshot(
          `content-page-${name}-${width}-${scheme}.png`,
        );
      });
    }
  }
}
