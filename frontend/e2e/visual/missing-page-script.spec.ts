import { expect, test } from '@playwright/test';

import { gotoHydrated, waitForHydration } from '../helpers/browser';
import { definesPage } from '../helpers/page-script';

// Use the same synthetic managed page as content-page.spec.ts. Identify the compiled
// component by its selector so the test still blocks its script after a new build.
const pages = [
  ['/en/services', 'bx-managed-page'],
  ['/en/legal-notice', 'bx-legal-page'],
  ['/en/contact', 'bx-contact-page'],
] as const;

for (const width of [390, 1440]) {
  for (const [path, selector] of pages) {
    test(`Missing ${selector} script keeps the server text at ${width}px`, {
      tag: '@starter-demo',
    }, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page
        .context()
        .addCookies([
          { name: 'bx_scheme', value: width === 390 ? 'dark' : 'light', url: 'http://localhost' },
        ]);
      await page.route('**/api/pages/**', async route => {
        const api = process.env['SSR_API_BASE_URL'] ?? '';
        await route.fulfill({
          response: await route.fetch({ url: api + new URL(route.request().url()).pathname }),
        });
      });
      await page.route('**/fixture-media/*.svg', route =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
        }),
      );
      const fromLink = selector === 'bx-legal-page';
      if (fromLink) await gotoHydrated(page, '/en/contact');

      let blocked = 0;
      const chunks = /\/chunk-[\w-]+\.js$/;
      await page.route(chunks, async route => {
        const response = await route.fetch();
        if (definesPage(await response.text(), selector)) {
          blocked++;
          await route.fulfill({ status: 404, contentType: 'text/javascript', body: '' });
        } else {
          await route.fulfill({ response });
        }
      });
      const entry = page.waitForResponse(
        response =>
          response.request().isNavigationRequest() && new URL(response.url()).pathname === path,
      );
      if (fromLink) {
        // The stale tab can reach the document. Its one automatic retry still lacks the script.
        await page.locator(`footer a[href="${path}"]`).click();
      } else {
        await page.goto(path);
      }
      await expect.poll(() => blocked, `Missing script request for ${selector}`).toBeGreaterThan(0);
      const html = await (await entry).text();
      const notice = page.locator('bx-load-failure');
      await expect(notice.getByRole('alert')).toHaveText('This part of the page could not load.');
      expect(blocked).toBe(fromLink ? 2 : 1);
      // the address stays that of the page the visitor reads
      await expect(page).toHaveURL(new RegExp(path + '$'));
      const reload = notice.getByRole('button', { name: 'Reload page' });
      await expect(reload).toBeInViewport();
      await expect(page.locator('bx-public-layout')).toHaveCount(0);
      const main = page.locator(`main ${selector}`);
      await expect(main.locator('h1')).toBeVisible();
      const { original, retained } = await page.evaluate(source => {
        // DOMParser parses noscript as markup while a browser with scripts treats it as text.
        const content = (doc: Document) =>
          Array.from(doc.querySelectorAll('main h1, main h2, main p'))
            .filter(node => !node.closest('noscript'))
            .map(node => node.textContent);
        return {
          original: content(new DOMParser().parseFromString(source, 'text/html')),
          retained: content(document),
        };
      }, html);
      expect(original.length).toBeGreaterThan(1);
      expect(retained).toEqual(original);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );

      await page.unroute(chunks);
      await reload.click();
      await waitForHydration(page);
      await expect(page).toHaveURL(new RegExp(path + '$'));
      await expect(notice).toHaveCount(0);
      await expect(main.locator('h1')).toBeVisible();
    });
  }
}
