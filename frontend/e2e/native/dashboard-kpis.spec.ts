import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Page } from '@playwright/test';

import { adminText } from '../helpers/admin-text';
import { test } from '../helpers/browser';
import { requireModules, withActiveModule } from '../helpers/modules';
import { resetLimits, sql } from '../helpers/native';
import {
  API,
  apiSession,
  createAdmin,
  navigateIn,
  REAL_ADMIN,
  signIn,
} from '../helpers/real-admin';

// The key figures of the dashboard against the real backend: every role sees its own tiles, a tile link leads to
// the matching filtered list. With DASHBOARD_EVIDENCE_DIR the same journey also saves the screenshots per role, width
// and colour scheme.
const evidence = process.env['DASHBOARD_EVIDENCE_DIR'];
const WIDTHS = [390, 1024, 1440, 3840] as const;

const tile = {
  content: adminText('admin.dashboard.kpi.content.title'),
  media: adminText('admin.dashboard.kpi.media.title'),
  contact: adminText('admin.dashboard.kpi.contact.title'),
  outbox: adminText('admin.dashboard.kpi.outbox.title'),
  mail: adminText('admin.dashboard.kpi.mail.title'),
  health: adminText('admin.dashboard.health.title'),
  recent: adminText('admin.dashboard.kpi.recent.title'),
  usage: adminText('admin.statistics.tile.title'),
};

const ROLES = [
  {
    profile: 'ROLE_ADMIN',
    label: 'admin',
    tiles: [
      tile.content,
      tile.media,
      tile.contact,
      tile.outbox,
      tile.mail,
      tile.health,
      tile.recent,
      tile.usage,
    ],
    link: {
      name: adminText('admin.dashboard.kpi.content.draft'),
      first: true,
      url: /\/content\/pages\?status=draft&page=1&size=\d+$/,
      heading: adminText('admin.nav.pages'),
    },
  },
  {
    profile: 'ROLE_EDITORIAL',
    label: 'editorial',
    tiles: [tile.content, tile.media, tile.outbox, tile.recent, tile.usage],
    link: {
      name: adminText('admin.dashboard.kpi.content.notPlaced'),
      first: true,
      url: /\/content\/pages\?notPlaced=1&page=1&size=\d+$/,
      heading: adminText('admin.nav.pages'),
    },
  },
  {
    profile: 'ROLE_CONTACT',
    label: 'contact',
    tiles: [tile.contact, tile.outbox, tile.recent],
    link: {
      name: adminText('admin.dashboard.kpi.contact.week'),
      first: true,
      url: 'contact/requests',
      heading: adminText('admin.nav.contact'),
    },
  },
] as const;

// The usage statistics card (issue 973) replaced the former placeholder slot and is the last tile of a role that may
// read them (administrator and editorial); a role without that permission ends with its last operational tile.
async function tiles(page: Page, expected: readonly string[]): Promise<string[]> {
  const kpis = page.locator('bx-admin-kpis');

  await expect(kpis.locator('bx-card [role="heading"]').last()).toHaveText(expected.at(-1) ?? '');
  await expect(kpis.locator('bx-skeleton')).toHaveCount(0);

  return kpis.locator('bx-card [role="heading"]').allTextContents();
}

for (const role of ROLES) {
  test(`The ${role.label} sees the key figures of the role and a tile leads to the filtered list`, async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    if (role.tiles.some(label => label === tile.contact)) {
      await requireModules(request, test.info(), ['contact']);
    }
    const now = new Date();
    if (role.label === 'contact') await page.clock.setFixedTime(now);
    resetLimits();
    const account = createAdmin(`kpis-${role.label}`);

    sql(
      'UPDATE app_user SET profiles = ? WHERE email = ?',
      JSON.stringify([role.profile]),
      account.email,
    );
    const requested: string[] = [];

    page.on('request', request => {
      const path = new URL(request.url()).pathname;

      if (
        /^\/api\/admin\/(?:content-summary|media-summary|outbox|mail-account|contact-requests|insights\/summary)$/.test(
          path,
        )
      ) {
        requested.push(path);
      }
    });
    // A separate administrator operates the gate; subject role profiles remain unchanged.
    const operator = await apiSession(createAdmin(`kpis-statistics-${role.label}`));
    try {
      await withActiveModule(operator, API, test.info(), 'statistics', async statistics => {
        const expected = role.tiles.filter(label => label !== tile.usage || statistics);
        await signIn(page, account);
        expect((await tiles(page, expected)).map(heading => heading.trim())).toEqual(expected);
        await expect(
          page.locator('.kpi-section').filter({ has: page.locator('bx-admin-kpi-tile.content') }),
        ).toHaveCount(role.label === 'contact' ? 0 : 1);
        await expect(
          page.getByRole('region', {
            name: adminText('admin.dashboard.messagesTitle'),
            exact: true,
          }),
        ).toHaveCount(1);
        await expect(page.locator('bx-admin-kpis .value').first()).toContainText(/\S/);

        // a role never requests the data of a tile it does not see
        const may = (path: string): boolean => requested.includes(path);

        expect(may('/api/admin/content-summary')).toBe(expected.includes(tile.content));
        expect(may('/api/admin/media-summary')).toBe(expected.includes(tile.media));
        expect(may('/api/admin/mail-account')).toBe(expected.includes(tile.mail));
        expect(may('/api/admin/contact-requests')).toBe(expected.includes(tile.contact));

        expect(may('/api/admin/insights/summary')).toBe(expected.includes(tile.usage));

        // OFF-card absence and zero insights requests remain in module-gating.spec.ts.
        if (expected.includes(tile.usage)) {
          const usageTile = page.locator('bx-statistics-tile');

          // a tile that still loads has no error either
          await expect(usageTile).toBeVisible();
          await expect(usageTile.locator('.bx-pulse')).toHaveCount(0);
          await expect(usageTile.locator('[role="alert"]')).toHaveCount(0);
          await navigateIn(
            page,
            adminText('admin.moduleNames.statistics'),
            adminText('admin.moduleSettings.overview'),
            adminText('admin.moduleNames.statistics'),
          );
          const usage = page.locator('bx-statistics-page');

          // the choices of range and view need a counted visit: usage-statistics.spec.ts makes one and uses them
          await expect(usage.locator('bx-card').first()).toBeVisible();
          await expect(usage.locator('.bx-pulse, bx-skeleton')).toHaveCount(0);
          await expect(usage.locator('[role="alert"]')).toHaveCount(0);
          await page.goBack();
          await tiles(page, expected);
        }

        if (evidence) await shoot(page, role.label);

        await page
          .locator('bx-admin-kpis')
          .getByRole('link', { name: role.link.name })
          .first()
          .click();
        if (role.label === 'contact') {
          const path = new URL(role.link.url, REAL_ADMIN).pathname;
          await expect(page).toHaveURL(url => url.pathname === path);
          await expect
            .poll(() => [...new URL(page.url()).searchParams].sort())
            .toEqual(
              [
                ['status', 'new'],
                ['from', new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10)],
                ['page', '1'],
                ['size', '20'],
              ].sort(),
            );
        } else {
          await expect(page).toHaveURL(role.link.url);
        }
        await expect(page.locator('main h1')).toHaveText(role.link.heading);
      });
    } finally {
      await operator.dispose();
    }
  });
}

async function shoot(page: Page, label: string): Promise<void> {
  mkdirSync(evidence ?? '', { recursive: true });

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 1200 });
      await expect(page.locator('bx-statistics-tile, bx-admin-kpi-tile').first()).toBeVisible();
      await page.screenshot({
        path: join(evidence ?? '', `${label}-${width}-${colorScheme}.png`),
        fullPage: true,
        mask: [page.locator('header [class*="user"], .sidebar footer')],
      });
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1280, height: 720 });
}
