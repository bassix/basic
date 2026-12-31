import { expect } from '@playwright/test';

import { formatTimestamp } from '../../libs/core/i18n/src/formatting';
import { gotoHydrated } from '../helpers/browser';
import { sql } from '../helpers/native';
import { SITE_ORIGIN } from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';
import { drainGuideRoutes, openAgainWhileUnavailable, test } from '../helpers/styleguide';

// Native-only: changes and restores this checkout's isolated persisted settings, never a Docker database.
test.afterEach(drainGuideRoutes);

test('persisted site timezone reaches SSR and hydrated pipes/tables without a repeated site GET', async ({
  page,
  browser,
}) => {
  const date = '2026-10-25T14:04:00Z';
  expect(formatTimestamp(date, 'de', 'datetime', 'Asia/Tokyo')).toBe('25.10.2026, 23:04');
  expect(formatTimestamp(date, 'en', 'datetime', 'Asia/Tokyo')).toBe('25/10/2026, 23:04');

  // The row must exist and hold a usable zone before anything is changed: never coerce a missing value to 'undefined'.
  const stored = sql('SELECT timezone FROM settings WHERE id = 1')[0]?.['timezone'];
  expect(typeof stored, 'the settings row exists and has a timezone').toBe('string');
  const previous = stored as string;
  expect(
    () => new Intl.DateTimeFormat(FIRST_LOCALE, { timeZone: previous }),
    'the stored zone is usable',
  ).not.toThrow();
  const server = await browser.newContext({
    baseURL: SITE_ORIGIN,
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  const serverPage = await server.newPage();
  openAgainWhileUnavailable(serverPage);
  const siteRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/site') siteRequests.push(request.method());
  });

  try {
    // Two distinct persisted values prove each SSR request has its own settings, not process-global state.
    for (const timezone of ['Asia/Tokyo', 'America/New_York']) {
      sql('UPDATE settings SET timezone = ? WHERE id = 1', timezone);
      const site = await page.request.get(`${SITE_ORIGIN}/api/site`);
      expect(site.status()).toBe(200);
      const settings = (await site.json()) as { timezone: string };
      expect(settings.timezone).toBe(timezone);
      const format = (iso: string): string =>
        formatTimestamp(iso, FIRST_LOCALE, 'datetime', timezone);
      const rowDate = '2026-10-20T08:15:00Z';
      await serverPage.goto(`/${FIRST_LOCALE}/styleguide/components/data`);
      await expect(serverPage.getByTestId('live-date')).toHaveText(format(date));
      await expect(serverPage.locator(`bx-table time[datetime="${rowDate}"]`).first()).toHaveText(
        format(rowDate),
      );

      await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/components/data`);
      await expect(page.getByTestId('live-date')).toHaveText(format(date));
      await expect(page.locator(`bx-table time[datetime="${rowDate}"]`).first()).toHaveText(
        format(rowDate),
      );
      expect(
        siteRequests,
        'SSR site settings are transferred, not fetched again during hydration',
      ).toEqual([]);
    }
  } finally {
    sql('UPDATE settings SET timezone = ? WHERE id = 1', previous);
    await server.close();
  }
});
