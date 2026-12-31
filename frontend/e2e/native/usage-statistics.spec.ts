import { expect, type Locator } from '@playwright/test';

import { INTL_LOCALES } from '../../libs/core/i18n/src/formatting';
import { LEGAL_SLUGS } from '../../libs/core/i18n/src/legal-slugs';
import { adminText } from '../helpers/admin-text';
import { gotoHydrated, test } from '../helpers/browser';
import { availableModule, readModuleStates, skipUnavailableModule } from '../helpers/modules';
import { resetLimits, runConsole, sql } from '../helpers/native';
import {
  API,
  apiSession,
  createAdmin,
  navigate,
  navigateIn,
  REAL_ADMIN,
  SITE_ORIGIN,
  signIn,
} from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';

interface StatisticsSettings {
  retentionDays: number;
  respectPrivacySignals: boolean;
}

/** Content agnostic: visits a core legal page in the first enabled language; no seeded demo content. */
test('usage settings enable real website counting and disable telemetry without deleting counts', async ({
  page,
  browser,
}) => {
  resetLimits();
  const account = createAdmin('usage-settings');
  const api = await apiSession(account);
  try {
    const statistics = availableModule(await readModuleStates(api, API), test.info(), 'statistics');
    if (statistics === undefined) {
      skipUnavailableModule(test.info(), 'statistics');
      return;
    }
    const moduleActive = statistics.active;
    const endpoint = API + '/api/admin/modules/statistics/settings';
    let restore: StatisticsSettings | undefined;
    const visitor = await browser.newContext({ baseURL: SITE_ORIGIN });
    const site = await visitor.newPage();

    try {
      expect(
        (
          await api.put(API + '/api/admin/modules/statistics', {
            data: { active: false, confirmed: true },
          })
        ).status(),
      ).toBe(200);
      await signIn(page, account);
      await navigate(page, adminText('admin.nav.modules'));
      const card = page.locator('#module-statistics');
      await card
        .getByRole('switch', {
          name: adminText('admin.modules.switchOnFor', {
            name: adminText('admin.moduleNames.statistics'),
          }),
          exact: true,
        })
        .press('Space');
      const dialog = page.getByRole('dialog', {
        name: adminText('admin.modules.dialog.onTitle', {
          name: adminText('admin.moduleNames.statistics'),
        }),
        exact: true,
      });
      await expect(
        dialog.getByRole('button', { name: adminText('admin.contact.cancel'), exact: true }),
      ).toBeFocused();
      await expect(dialog).toContainText(adminText('admin.modules.starter.privacy'));
      await dialog
        .getByRole('button', { name: adminText('admin.modules.switchOn'), exact: true })
        .click();
      await expect(dialog).toBeHidden();
      await expect(card.locator('.state')).toHaveText(adminText('admin.modules.state.on'));
      await navigateIn(
        page,
        adminText('admin.moduleNames.statistics'),
        `${adminText('admin.nav.settings')}, ${adminText('admin.moduleSettings.statistics')}`,
        adminText('admin.moduleSettings.statistics'),
      );
      const form = page.locator('bx-settings-security');
      await expect(
        form.getByRole('switch', {
          name: adminText('admin.settings.security.usage.enabled'),
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(
        form.getByRole('region', {
          name: adminText('admin.settings.security.usage.templateLabel'),
        }),
      ).toContainText('TDDDG');
      restore = (await (await api.get(endpoint)).json()) as StatisticsSettings;
      const days = restore.retentionDays === 90 ? 91 : 90;
      await form.getByRole('spinbutton').fill(String(days));
      await form.getByRole('button', { name: adminText('admin.blog.save'), exact: true }).click();
      await expect(
        form.getByText(adminText('sectionFooter.unchanged'), { exact: true }),
      ).toBeVisible();
      expect(await (await api.get(endpoint)).json()).toEqual({ ...restore, retentionDays: days });
      // The native API sees loopback for every visit; earlier specs may have seen its network today.
      runConsole('cache:pool:clear', 'insights.dedupe');
      const before = (await (await api.get(`${API}/api/admin/insights/summary`)).json()) as {
        pageViews: number;
        visitors: number;
      };
      const received = site.waitForResponse(
        response =>
          new URL(response.url()).pathname === '/api/telemetry' && response.status() === 202,
      );
      await gotoHydrated(site, `/${FIRST_LOCALE}/${LEGAL_SLUGS.privacy[FIRST_LOCALE]}`);
      await received;
      await page.goto(REAL_ADMIN);
      const format = new Intl.NumberFormat(INTL_LOCALES[FIRST_LOCALE]);
      // `before` holds seven days; the tile and the page start with 30 and then agree with it and with each other
      const expectCounts = async (area: Locator): Promise<void> => {
        // Both periods are offered; on a young website the longer one may still be disabled.
        await expect(
          page.getByRole('button', { name: adminText('admin.statistics.range30'), exact: true }),
        ).toBeVisible();
        await page
          .getByRole('button', { name: adminText('admin.statistics.range7'), exact: true })
          .click();
        const numbers = area.locator('bx-usage-key-figures .number');

        await expect(numbers.nth(0)).toHaveText(format.format(before.visitors + 1));
        await expect(numbers.nth(1)).toHaveText(format.format(before.pageViews + 1));
      };
      const tile = page.locator('bx-statistics-tile');

      await expectCounts(tile);
      await tile
        .getByRole('link', { name: adminText('admin.statistics.tile.open'), exact: true })
        .click();
      await expect(page.locator('main h1')).toHaveText(adminText('admin.moduleNames.statistics'));
      const usage = page.locator('bx-statistics-page');

      await expectCounts(usage);
      await usage
        .getByRole('button', { name: adminText('admin.statistics.viewTable'), exact: true })
        .click();
      // the newest counted day comes first; days before the first count have no row
      await expect(usage.locator('bx-trend-chart tbody tr').first()).toBeVisible();
      await usage
        .getByRole('button', { name: adminText('admin.statistics.viewChart'), exact: true })
        .click();
      await expect(usage.getByRole('slider')).toBeVisible();
      const storedCounts = sql(
        'SELECT day, metric, bucket, hits FROM insights_daily ORDER BY day, metric, bucket',
      );
      await navigate(page, adminText('admin.nav.modules'));
      await card
        .getByRole('switch', {
          name: adminText('admin.modules.switchOffFor', {
            name: adminText('admin.moduleNames.statistics'),
          }),
          exact: true,
        })
        .press('Space');
      const offDialog = page.getByRole('dialog', {
        name: adminText('admin.modules.dialog.offTitle', {
          name: adminText('admin.moduleNames.statistics'),
        }),
        exact: true,
      });
      await offDialog
        .getByRole('button', { name: adminText('admin.modules.switchOff'), exact: true })
        .click();
      await expect(offDialog).toBeHidden();
      await expect(card.locator('.state')).toHaveText(adminText('admin.modules.state.off'));
      await page.reload();
      await expect(card.locator('.state')).toHaveText(adminText('admin.modules.state.off'));
      await expect
        .poll(async () =>
          (
            await site.request.post(SITE_ORIGIN + '/api/telemetry', {
              headers: { Origin: SITE_ORIGIN },
              data: { event: 'pageview', path: `/${FIRST_LOCALE}` },
            })
          ).status(),
        )
        .toBe(404);
      expect((await api.get(API + '/api/admin/insights/summary')).status()).toBe(404);
      expect(
        sql('SELECT day, metric, bucket, hits FROM insights_daily ORDER BY day, metric, bucket'),
      ).toEqual(storedCounts);
    } finally {
      try {
        if (restore) {
          expect(
            (
              await api.put(API + '/api/admin/modules/statistics', {
                data: { active: true, confirmed: true },
              })
            ).status(),
          ).toBe(200);
          expect(
            (
              await api.put(endpoint, { data: { ...restore, confirmPrivacySignals: true } })
            ).status(),
          ).toBe(200);
        }
      } finally {
        expect(
          (
            await api.put(API + '/api/admin/modules/statistics', {
              data: { active: moduleActive, confirmed: true },
            })
          ).status(),
        ).toBe(200);
        await visitor.close();
      }
    }
  } finally {
    await api.dispose();
  }
});
