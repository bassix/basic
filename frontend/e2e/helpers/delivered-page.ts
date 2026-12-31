import { type Browser, expect, type Route } from '@playwright/test';

import { waitForHydration } from './browser';

/** What a search engine reads: the head and the headings of a document. Runs in the page. */
const readFacts = (html: string | null): Record<string, unknown> => {
  const doc = html === null ? document : new DOMParser().parseFromString(html, 'text/html');
  const all = (selector: string, value: (node: Element) => string | null | undefined): unknown =>
    Array.from(doc.querySelectorAll(selector), value);

  return {
    title: doc.title.trim(),
    robots: all('meta[name="robots"]', node => node.getAttribute('content')),
    canonical: all('link[rel="canonical"]', node => node.getAttribute('href')),
    languages: all('link[rel="alternate"][hreflang]', node => node.getAttribute('href')),
    description: all('meta[name="description"]', node => node.getAttribute('content')),
    heading: all('main h1', node => node.textContent?.trim()),
  };
};

/**
 * NG0500 to NG0509 are the hydration errors of Angular. NG0506 only says that the page was not stable within ten
 * seconds, which a slow machine reaches (issue 3053). Others are advice, such as NG0913 on a lazy first picture.
 */
const HYDRATION_ERROR = /NG050[0-57-9]/;

const FAILURES: Readonly<Record<string, (route: Route) => Promise<void>>> = {
  'no answer': route => route.abort(),
  '503': route => route.fulfill({ status: 503, body: '' }),
};

/**
 * Issue 3054: renderers of search engines often drop the requests of a page. A page the server delivered keeps its
 * head and heading when every API request of the browser fails, and does not ask for its content a second time.
 */
export async function expectDeliveredPageStays(browser: Browser, path: string): Promise<void> {
  const visit = async (name: string, fail: (route: Route) => Promise<void>): Promise<void> => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const asked: string[] = [];
      const mismatches: string[] = [];
      page.on('console', message => {
        const text = message.text();
        if (HYDRATION_ERROR.test(text)) mismatches.push(text);
      });
      await page.route('**/api/**', async route => {
        const { pathname } = new URL(route.request().url());
        if (pathname.replace(/\/$/, '') === '/api/pages' + path.split('?')[0]) asked.push(pathname);
        await fail(route);
      });
      const response = await page.goto(path);
      const html = (await response?.text()) ?? '';
      await waitForHydration(page);

      const delivered = await page.evaluate(readFacts, html);
      expect(delivered['heading'], `${path} is delivered with its heading`).toHaveLength(1);
      expect.soft(await page.evaluate(readFacts, null), `${path}, API: ${name}`).toEqual(delivered);
      expect.soft(asked, `${path}, second request for the content`).toEqual([]);
      expect.soft(mismatches, `${path}, hydration`).toEqual([]);
    } finally {
      await context.close();
    }
  };

  await Promise.all(Object.entries(FAILURES).map(([name, fail]) => visit(name, fail)));
}
