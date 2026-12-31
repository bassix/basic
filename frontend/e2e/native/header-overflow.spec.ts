import { randomUUID } from 'node:crypto';

import { expect, type Locator, type Page } from '@playwright/test';

import { type AdminAccount } from '../helpers/admin';
import { test as base, gotoHydrated } from '../helpers/browser';
import { visitWithEarlyInput } from '../helpers/early-form';
import {
  type HeaderFixture,
  headerSlugs,
  removeHeaderFixture,
  withHeaderAdmin,
} from '../helpers/header-admin';
import { publishedPage, state } from '../helpers/managed-pages';
import { count, database, runConsole, sql } from '../helpers/native';
import { API, formFields, RUN, SITE_ORIGIN } from '../helpers/real-admin';

// Separate teardown keeps account removal independent of browser and Page cleanup.
const test = base.extend<{
  account: AdminAccount;
  publish: (title: string) => Promise<void>;
}>({
  account: [
    async ({ request }, use) => {
      if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(API))
        throw new Error('Expected the native loopback API.');
      const email = 'header-' + randomUUID() + '@example.org';
      const accounts = (): number => count('SELECT COUNT(*) FROM app_user WHERE email = ?', email);
      expect(accounts()).toBe(0);
      // The usual admin helpers persist passwords and cookies for the log sweep.
      await withHeaderAdmin(
        email,
        address => runConsole('app:admin:create', address),
        async account => {
          expect(accounts()).toBe(1);
          await use(account);
        },
        async address => {
          sql('DELETE FROM app_user WHERE email = ?', address);
          expect(accounts()).toBe(0);
          expect((await request.get(API + '/api/me')).status()).toBe(401);
        },
      );
    },
    { timeout: 60_000 },
  ],
  publish: async ({ account, request }, use) => {
    const login = await request.post(API + '/api/login', {
      headers: { Origin: SITE_ORIGIN },
      maxRedirects: 0,
      data: { ...account, ...(await formFields(request, 'login')) },
    });
    expect(login.status()).toBe(200);
    const entries: HeaderFixture[] = [];
    await use(async title => {
      const id = await publishedPage(
        request,
        title,
        null,
        undefined,
        (id, contentId) => {
          if (!contentId) throw new Error('Missing header content receipt.');
          entries.push({ id, contentId, published: false });
        },
        () => headerSlugs(randomUUID(), count),
      );
      const fixture = entries.at(-1);
      if (fixture?.id !== id) throw new Error('Missing header Page receipt.');
      fixture.published = true;
    });
    const failures: unknown[] = [];
    for (const fixture of entries.reverse()) {
      try {
        const current = await state(request);
        const db = database();
        try {
          await removeHeaderFixture(db, fixture, async () => {
            const removed = await request.delete(API + '/api/admin/pages/' + fixture.id, {
              headers: { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' },
              params: {
                revision: String(current.revision),
                routesRevision: current.routesRevision ?? '',
                confirm: 'true',
                confirmPaths: 'true',
              },
            });
            expect(removed.status(), await removed.text()).toBe(204);
          });
        } finally {
          db.close();
        }
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw new AggregateError(failures, 'Header fixture cleanup failed.');
  },
});

test.use({ trace: 'off' });

const header = (page: Page) => page.locator('bx-public-header');
const list = (page: Page) => header(page).locator('bx-navigation.nav ul.items');
const rootLinks = (row: Locator) => row.locator(':scope > li > a, :scope > li > .parent > a');
const roots = (page: Page) => rootLinks(list(page));

async function reachable(links: Locator, expected: string[]): Promise<void> {
  await expect(links).toHaveText(expected);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute('href', /.+/);
    await link.focus();
    await expect(link).toBeFocused();
    await expect(link).toBeInViewport({ ratio: 1 });
    await link.click({ trial: true });
  }
}

/** An entry that the keyboard reaches stands beside its neighbours, never over them (issue 3036). */
async function besideNeighbours(link: Locator): Promise<void> {
  await expect
    .poll(() =>
      link.evaluate(element => {
        const item = element.closest('li');
        const box = element.getBoundingClientRect();
        const before = item?.previousElementSibling?.querySelector('a')?.getBoundingClientRect();
        const after = item?.nextElementSibling?.querySelector('a')?.getBoundingClientRect();

        return Math.round(
          Math.max(
            0,
            (before?.right ?? box.left) - box.left,
            box.right - (after?.left ?? box.right),
          ),
        );
      }),
    )
    .toBe(0);
}

async function contained(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

// SITE_HEADER is a build option. Change only its reflected alignment, keeping the real grid and server links.
async function center(page: Page): Promise<void> {
  await header(page).evaluate(element => element.setAttribute('data-nav', 'center'));
}

test('crowded header keeps every root reachable before and after measurement', {
  tag: '@starter-demo',
}, async ({ browser, page, publish, request }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const visitor = await context.newPage();
    await visitor.goto(SITE_ORIGIN + '/en');
    // Four introductions need three Pages. A shorter seed needs more to exercise the same seven links.
    const count = Math.max(3, 7 - (await roots(visitor).count()));
    const titles = Array.from({ length: count }, (_, i) => `Veranstaltungskalender ${i} ${RUN}`);
    for (const title of titles) await publish(title);

    let labels: string[] = [];
    for (const scheme of ['light', 'dark']) {
      await context.addCookies([{ name: 'bx_scheme', value: scheme, url: SITE_ORIGIN }]);
      await visitor.setViewportSize({ width: 1440, height: 900 });
      await visitor.goto(SITE_ORIGIN + '/en');
      await expect(visitor.locator('html')).toHaveAttribute('data-scheme', scheme);
      await expect(header(visitor)).toHaveAttribute('data-nav', 'start');
      await contained(visitor);
      await center(visitor);
      const links = roots(visitor);
      await expect(list(visitor)).not.toHaveAttribute('data-measured', '');
      labels = (await links.allTextContents()).map(text => text.trim());
      expect(labels).toEqual(expect.arrayContaining(titles));
      expect(await links.count()).toBeGreaterThanOrEqual(7);
      for (const width of [1440, 390]) {
        await visitor.setViewportSize({ width, height: 900 });
        await contained(visitor);
        const host = header(visitor).locator('bx-navigation.nav');
        expect(await list(visitor).evaluate(row => row.clientWidth)).toBeLessThanOrEqual(
          await host.evaluate(element => element.clientWidth),
        );
        expect(await list(visitor).evaluate(row => row.scrollWidth > row.clientWidth)).toBe(true);
        await expect(list(visitor)).toHaveCSS('scrollbar-width', 'auto');
        await reachable(links, labels);
        await visitor.keyboard.press('Shift+Tab');
        await expect(list(visitor).locator(':focus-visible')).toHaveCSS('outline-offset', '-2px');
        // Both ways through the row without a trial click or scripted scrolling.
        await header(visitor).locator('a.brand').focus();
        for (const link of [...(await links.all()), ...(await links.all()).reverse()]) {
          await link.focus();
          await expect(link).toBeFocused();
          await expect(link).toBeInViewport({ ratio: 1 });
          await besideNeighbours(link);
        }
        // The visitor scrolls on with the mouse: every turn of the wheel counts, nothing holds or pulls back the row, and the
        // focused link stays whole.
        const row = list(visitor);
        const left = (): Promise<number> => row.evaluate(element => Math.round(element.scrollLeft));
        const end = await row.evaluate(element => element.scrollWidth - element.clientWidth);
        expect(end).toBeGreaterThan(0);
        // From the far end the very first turn after the keyboard has reached the last link goes all the way back (issue 3021).
        // The way there is no part of that case, so the focus rests outside the row.
        await header(visitor).locator('a.brand').focus();
        await row.hover();
        await visitor.mouse.wheel(end, 0);
        await expect.poll(left).toBeGreaterThanOrEqual(end - 1);
        await links.last().focus();
        await visitor.mouse.wheel(-end, 0);
        await expect.poll(left).toBe(0);
        await expect(links.last()).toBeInViewport({ ratio: 1 });
        for (const [turn, position] of [
          [100, 100],
          [100, 200],
          [-100, 100],
          [-100, 0],
        ] as const) {
          await visitor.mouse.wheel(turn, 0);
          await expect.poll(left).toBe(position);
          await expect(links.last()).toBeInViewport({ ratio: 1 });
        }
        await visitor.mouse.move(0, 800);
        await expect(links.last()).toBeFocused();
        expect(await left()).toBe(0);
        await contained(visitor);
      }
      const last = links.filter({ hasText: titles.at(-1) ?? '' });
      const destination = await last.evaluate(link => (link as HTMLAnchorElement).href);
      await last.press('Enter');
      await expect(visitor).toHaveURL(destination);
      await visitor.goto(SITE_ORIGIN + '/de');
      await center(visitor);
      await expect(roots(visitor).first()).toBeVisible();
      await contained(visitor);
      await visitor.setViewportSize({ width: 1440, height: 900 });
      await contained(visitor);
    }

    await visitor.setViewportSize({ width: 390, height: 900 });
    const language = visitor.locator('bx-public-footer bx-language-switch a[hreflang="en"]');
    await expect(language).toBeVisible();
    await expect(language).toHaveAttribute('href', /\/en/);

    // Only the private guide needs the publishing session. As in helpers/styleguide,
    // map the native API host to the local SSR host after all anonymous visits.
    const domain = new URL(SITE_ORIGIN).hostname;
    expect(['localhost', '127.0.0.1']).toContain(domain);
    const { cookies } = await request.storageState();
    await context.addCookies(cookies.map(cookie => ({ ...cookie, domain })));
    const guide = await visitor.goto(SITE_ORIGIN + '/en/styleguide/templates');
    expect(guide?.status()).toBe(200);
    // The compact example replaces Contact with a CTA. Switch its preview to the live layout.
    const example = visitor.locator('#site-header-compact-phone');
    await example
      .locator('bx-public-header[data-bar="phone"]')
      .evaluate(element => element.setAttribute('data-bar', 'responsive'));
    const action = example.locator('bx-public-header[data-bar="responsive"] .tools .cta');
    await expect(action).toBeVisible();
    await expect(action).toHaveAttribute('href', /contact/);

    await page.setViewportSize({ width: 1440, height: 900 });
    await visitWithEarlyInput(page, SITE_ORIGIN + '/en', async () => {
      await center(page);
      const row = list(page);
      await expect(row).toBeVisible();
      await expect(row).not.toHaveAttribute('data-measured', '');
      await expect(row).toHaveCSS('scrollbar-width', 'auto');
      expect(await row.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
      for (const link of await roots(page).all()) {
        await link.focus();
        // This row has no padding at its ends, so a fraction of a pixel of the last link can be rounded away.
        await expect(link).toBeInViewport({ ratio: 0.99 });
      }
      await roots(page).first().focus();
      await page.keyboard.press('Tab');
      await expect(row.locator(':focus-visible')).toHaveCSS('outline-offset', '-2px');
    });
    await gotoHydrated(page, '/en');
    await center(page);
    await expect(list(page)).toHaveAttribute('data-measured', '');
    const more = list(page).locator('.more > .parent > button');
    await expect(more).toBeVisible();
    // The centred row is narrower: count once it has moved what no longer fits behind More.
    await expect
      .poll(() => list(page).evaluate(row => row.scrollWidth <= row.clientWidth))
      .toBe(true);
    const visible = roots(page).filter({ visible: true });
    const split = await visible.count();
    await reachable(visible, labels.slice(0, split));
    await more.press('Enter');
    await expect(list(page).locator('.more-menu a').last()).toBeVisible();
    await reachable(rootLinks(list(page).locator('.more-menu')), labels.slice(split));
    await contained(page);
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await page.setViewportSize({ width: 390, height: 900 });
    await header(page).locator('.menu-button button').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await reachable(rootLinks(page.getByRole('dialog').locator('bx-navigation ul.items')), labels);
    await expect(
      page.getByRole('dialog').getByText(titles[0] ?? '', { exact: true }),
    ).toBeVisible();
    await contained(page);
  } finally {
    await context.close();
  }
});
