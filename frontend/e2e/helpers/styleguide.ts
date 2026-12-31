import {
  type BrowserContextOptions,
  type Page,
  type PlaywrightTestArgs,
  expect,
  test as plainTest,
} from '@playwright/test';

import { test as browserTest } from './browser';
import { apiSession, createAdmin } from './real-admin';

type GuideState = Exclude<BrowserContextOptions['storageState'], string | undefined>;
const base = process.env['E2E_VISUAL'] === '1' ? plainTest : browserTest;

/**
 * The server answers 503 for the guide when its session check takes too long (issue 3053). Only then the page is
 * opened again; the time limit of the test bounds the attempts. Every other answer is the answer of the guide.
 */
export function openAgainWhileUnavailable(page: Page): void {
  const goto = page.goto.bind(page);

  page.goto = async (url, options) => {
    let response = await goto(url, options);

    while (response?.status() === 503 && new URL(response.url()).pathname.includes('/styleguide')) {
      response = await goto(url, options);
    }

    return response;
  };
}

/** The guide is private: its browser and SSR requests use the same authenticated test session. */
export const test = base.extend<object, { guideState: GuideState }>({
  guideState: [
    async ({ browserName: _browserName }, use, workerInfo) => {
      if (process.env['E2E_VISUAL'] === '1') {
        await use({
          cookies: [
            {
              name: 'styleguide-visual',
              value: 'synthetic',
              domain: 'localhost',
              path: '/',
              expires: -1,
              httpOnly: true,
              secure: false,
              sameSite: 'Lax',
            },
          ],
          origins: [],
        });
        return;
      }

      const api = await apiSession(createAdmin(`styleguide-${workerInfo.workerIndex}`));
      const state = await api.storageState();
      const domain = new URL(process.env['E2E_BASE_URL'] ?? 'http://localhost:10252').hostname;

      await use({ ...state, cookies: state.cookies.map(cookie => ({ ...cookie, domain })) });
      await api.dispose();
    },
    { scope: 'worker' },
  ],
  storageState: async ({ guideState }, use) => {
    await use(guideState);
  },
  page: async ({ page }, use) => {
    if (process.env['E2E_VISUAL'] === '1') {
      // Keep the CMS video specimen independent of Vimeo and network availability.
      await page.route('https://player.vimeo.com/**', route =>
        route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>Video placeholder</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#111;color:#ccc;font:16px Arial,sans-serif">Video placeholder</body></html>`,
        }),
      );
      await page.route('**/api/me', route =>
        route.fulfill({ json: { permissions: ['admin.access'] } }),
      );
    } else {
      const backend = process.env['E2E_API_URL'] ?? 'http://127.0.0.1:10201';

      openAgainWhileUnavailable(page);

      await page.route('**/api/me', async route => {
        const response = await route.fetch({ url: `${backend}/api/me` });

        expect(response.status()).toBe(200);
        try {
          await route.fulfill({ response });
        } catch (error) {
          // A cancelled navigation can handle the route while route.fetch is still in flight.
          if (
            !(error instanceof Error) ||
            error.message !== 'route.fulfill: Route is already handled!'
          )
            throw error;
        }
      });
    }
    await use(page);
  },
});

// Register in each spec: hooks belong to a file's suite, while this helper module can be cached across files (#710).
export async function drainGuideRoutes({ page }: Pick<PlaywrightTestArgs, 'page'>): Promise<void> {
  await page.unrouteAll({ behavior: 'wait' });
}
