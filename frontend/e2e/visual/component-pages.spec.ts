import { type Page, expect, test } from '@playwright/test';

import { alignedSection } from '../helpers/aligned-section';

// The public component pages on the editorial design as a visitor sees them: contact with its form, the legal notice
// with its section index, and the not-found page, at 390 and 1440 px, light and dark. The legal text comes from the
// synthetic API of e2e/server/styleguide-api.mjs. References are taken in the pinned container of bin/e2e-visual.sh only.
const PAGES = [
  { name: 'contact', path: '/en/contact', title: 'Contact' },
  { name: 'legal', path: '/en/legal-notice', title: 'Legal notice' },
  { name: 'not-found', path: '/en/not-a-page', title: 'Page not found' },
] as const;

async function open(page: Page, path: string, scheme: 'light' | 'dark'): Promise<void> {
  await page.context().addCookies([
    { name: 'bx_theme', value: 'basic', url: 'http://localhost' },
    { name: 'bx_scheme', value: scheme, url: 'http://localhost' },
  ]);
  // the browser may ask again after hydration: the same fixture server answers it
  await page.route('**/api/legal/**', async route => {
    const api = process.env['SSR_API_BASE_URL'] ?? '';
    const response = await route.fetch({ url: api + new URL(route.request().url()).pathname });

    await route.fulfill({ response });
  });
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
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
      test(`${scheme} ${name} page at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, path, scheme);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
        // the legal text and its section index render after the heading (issue 1278): capture them, not the half page
        if (name === 'legal') {
          await expect(page.locator('article.legal.with-index .text h2').first()).toBeVisible();
        }
        await expect(await alignedSection(page.locator('main'))).toHaveScreenshot(
          `component-page-${name}-${width}-${scheme}.png`,
        );
      });
    }
  }
}
