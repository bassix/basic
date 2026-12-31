import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Page } from '@playwright/test';

import { adminText, messagePattern } from '../helpers/admin-text';
import { gotoDisabledContact, gotoHydrated, test } from '../helpers/browser';
import {
  availableModule,
  readModuleStates,
  setModuleActive,
  skipUnavailableModule,
} from '../helpers/modules';
import { resetLimits, sql } from '../helpers/native';
import {
  API,
  apiSession,
  createAdmin,
  navigate,
  navigateIn,
  REAL_ADMIN,
  signIn,
} from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';

test('inactive modules disappear from the website and admin; activation restores their entries', {
  tag: '@starter-demo',
}, async ({ page }) => {
  test.setTimeout(120_000);
  resetLimits();
  const account = createAdmin('module-gating');
  const api = await apiSession(account);
  try {
    const catalogue = await readModuleStates(api, API);
    const info = test.info();
    const newsletter = availableModule(catalogue, info, 'newsletter');
    const statistics = availableModule(catalogue, info, 'statistics');
    const contact = availableModule(catalogue, info, 'contact');
    const modules = [newsletter, statistics, contact].filter(module => module !== undefined);
    if (modules.length === 0) {
      skipUnavailableModule(info, 'newsletter, statistics and contact');
      return;
    }
    const change = (id: string, active: boolean): Promise<void> =>
      setModuleActive(api, API, id, active);
    const requests: string[] = [];
    page.on('request', request => requests.push(new URL(request.url()).pathname));

    try {
      for (const module of modules) await change(module.id, false);
      const home = await gotoHydrated(page, '/en');
      expect(home?.status()).toBe(200);
      expect(await home?.text()).not.toContain('id="newsletter-title"');
      await expect(
        page.locator('bx-newsletter-section section, bx-newsletter-signup form'),
      ).toHaveCount(0);
      expect(requests.filter(path => /^\/api\/(newsletter|telemetry)/.test(path))).toEqual([]);

      if (contact) {
        const slots = page.locator(
          'bx-public-footer .form-link, bx-contact-cta a[href*="/contact"], bx-not-found-page a[href="/en/contact"]',
        );
        await expect(slots).toHaveCount(0);
        const missing = await gotoDisabledContact(page);
        expect(missing?.status()).toBe(404);
        await expect(page.locator('bx-not-found-page')).toBeVisible();
        await expect(slots).toHaveCount(0);
        expect(requests.filter(path => /^\/api\/(forms\/token|contact)/.test(path))).toEqual([]);
      }

      await signIn(page, account);
      const nav = page.locator('.sidebar nav');
      await expect(nav.getByRole('button', { name: 'Newsletter', exact: true })).toHaveCount(0);
      await expect(nav.getByRole('button', { name: 'Contact', exact: true })).toHaveCount(0);
      // the tiles of the dashboard load after its heading: without this no tile would be there yet
      await expect(page.locator('bx-admin-kpis bx-card').first()).toBeVisible();
      await expect(page.locator('bx-statistics-tile')).toHaveCount(0);
      expect(
        requests.filter(path => /^\/api\/admin\/(newsletter|contact-requests|insights)/.test(path)),
      ).toEqual([]);
      expect(requests).not.toContain('/api/newsletter/lists');

      if (newsletter) {
        await page.goto(`${REAL_ADMIN}newsletter/subscribers`);
        await expect(page.locator('main h1')).toHaveText('Newsletter');
        await expect(page.locator('bx-admin-newsletter-subscribers bx-search-field')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Export CSV', exact: true })).toHaveCount(0);
        expect(requests).not.toContain('/api/admin/newsletter/lists');
        expect(requests).not.toContain('/api/admin/newsletter/signup-protection');
        await page.goto(`${REAL_ADMIN}newsletter/settings`);
        await expect(page.locator('main h1')).toHaveText('Not available');
        expect(requests).not.toContain('/api/admin/modules/newsletter/settings');
        await page.goto(`${REAL_ADMIN}newsletter/campaigns`);
        await expect(page.locator('main h1')).toHaveText('Not available');
        await expect(page.locator('bx-admin-unavailable .note')).toHaveText(
          'The module Newsletter is switched off.',
        );
        expect(page.url()).toContain('/newsletter/campaigns');
        await expect(page.getByRole('button', { name: 'Open Modules', exact: true })).toHaveCount(
          0,
        );
        await page.getByRole('button', { name: 'Back to the dashboard', exact: true }).click();
        await expect(page.locator('main h1')).toHaveText('Dashboard');
        expect(requests.filter(path => path.startsWith('/api/admin/newsletter/campaigns'))).toEqual(
          [],
        );
      }

      const capture = process.env['E2E_MODULE_EVIDENCE'] && newsletter && contact && statistics;
      if (capture) {
        await dashboardShots(page, 'both-off');
        await change('newsletter', true);
        await dashboardShots(page, 'contact-off');
        await change('contact', true);
        await change('newsletter', false);
        await dashboardShots(page, 'newsletter-off');
      }

      for (const module of modules) await change(module.id, true);
      if (capture) await dashboardShots(page, 'all-on');
      if (contact) {
        const restored = await gotoHydrated(page, '/en/contact');
        expect(restored?.status()).toBe(200);
        await expect(page.locator('bx-contact-form form')).toBeVisible();
      }
      // A fresh load adopts the session's new snapshot, as another tab does after a switch.
      await page.goto(REAL_ADMIN);
      if (statistics) {
        await expect(page.locator('bx-statistics-tile')).toBeVisible();
        await expect
          .poll(() => requests.some(path => path.startsWith('/api/admin/insights/')))
          .toBe(true);
      }
      if (newsletter) {
        await navigateIn(page, 'Newsletter', 'Subscribers');
        await expect(nav.getByRole('button', { name: 'Newsletter', exact: true })).toBeVisible();
        expect(requests.some(path => path.startsWith('/api/admin/newsletter'))).toBe(true);
      } else if (contact) {
        await navigateIn(page, 'Contact', 'Contact requests');
      }
      if (contact) {
        await expect(nav.getByRole('button', { name: 'Contact', exact: true })).toBeVisible();
      }
      if (newsletter && statistics) {
        const availability = (await (await api.get(`${API}/api/newsletter/lists`)).json()) as {
          available: boolean;
        };
        // Statistics does not affect the server's newsletter offer (module, sending and public list).
        await change('statistics', false);
        await gotoHydrated(page, '/en');
        await expect(page.locator('bx-newsletter-section section')).toHaveCount(
          availability.available ? 1 : 0,
        );
      }
    } finally {
      for (const module of modules) await change(module.id, module.active);
    }
  } finally {
    await api.dispose();
  }
});

test('an administrator retains contact lookup and individual access while contact is off', async ({
  page,
}) => {
  resetLimits();
  // The starter has no separate privacy profile; Admin holds contact.delete and the retained read grant.
  const account = createAdmin('contact-privacy');
  const api = await apiSession(account);
  const contact = availableModule(await readModuleStates(api, API), test.info(), 'contact');
  if (contact === undefined) {
    await api.dispose();
    skipUnavailableModule(test.info(), 'contact');
    return;
  }
  const active = contact.active;
  const id = randomUUID();
  const email = `privacy-${id}@example.org`;
  const requests: string[] = [];
  sql(
    `INSERT INTO contact_request (id, name, email, subject, message, locale, status, ip_hash, content_hash, extra, created_at)
     VALUES (?, 'Privacy Visitor', ?, 'Access request', 'Individual access canary', '${FIRST_LOCALE}', 'new', 'privacy', ?, '{}', ?)`,
    id,
    email,
    id,
    new Date().toISOString().slice(0, 19).replace('T', ' '),
  );
  try {
    expect(
      (
        await api.put(`${API}/api/admin/modules/contact`, {
          data: { active: false, confirmed: true },
        })
      ).status(),
    ).toBe(200);
    page.on('request', request => requests.push(new URL(request.url()).pathname));
    await signIn(page, account);
    await expect(
      page
        .locator('.sidebar nav')
        .getByRole('button', { name: adminText('admin.moduleNames.contact'), exact: true }),
    ).toHaveCount(0);
    await page.goto(`${REAL_ADMIN}contact/requests?search=${encodeURIComponent(email)}`);
    await expect(page.locator('main h1')).toHaveText(adminText('admin.nav.contact'));
    await page.locator(`a[href*="contact/requests/${id}"]`).first().click();
    await expect(page.locator('bx-admin-contact-detail')).toContainText('Individual access canary');
    await expect(page.locator('bx-admin-contact-detail textarea')).toHaveCount(0);
    // Contact's documented individual access/export is the detail and conversation read, not a separate export route.
    const detail = await api.get(`${API}/api/admin/contact-requests/${id}`);
    expect(detail.status()).toBe(200);
    expect(await detail.json()).toMatchObject({ id, email, message: 'Individual access canary' });
    expect((await api.get(`${API}/api/admin/contact-requests/${id}/conversation`)).status()).toBe(
      200,
    );
    expect(requests).not.toContain('/api/admin/contact-import-status');
    expect(requests).not.toContain('/api/admin/contact-staff');
    await expect
      .poll(() => requests.includes(`/api/admin/contact-requests/${id}/conversation`))
      .toBe(true);
  } finally {
    sql('DELETE FROM contact_request WHERE id = ?', id);
    expect(
      (
        await api.put(`${API}/api/admin/modules/contact`, { data: { active, confirmed: true } })
      ).status(),
    ).toBe(200);
    await api.dispose();
  }
});

test('a Contact-profile account cannot use data-protection access while contact is off', async ({
  page,
}) => {
  resetLimits();
  const administrator = await apiSession(createAdmin('contact-gate-admin'));
  const account = createAdmin('contact-gate-staff');
  // Match the role-account setup in dashboard-kpis.spec.ts; Contact has no erase right.
  sql(
    'UPDATE app_user SET profiles = ? WHERE email = ?',
    JSON.stringify(['ROLE_CONTACT']),
    account.email,
  );
  const api = await apiSession(account);
  const me = (await (await api.get(`${API}/api/me`)).json()) as {
    profiles: string[];
    permissions: string[];
  };
  expect(me.profiles).toEqual(['ROLE_CONTACT']);
  expect(me.permissions).not.toContain('contact.delete');
  const contact = availableModule(
    await readModuleStates(administrator, API),
    test.info(),
    'contact',
  );
  if (contact === undefined) {
    await api.dispose();
    await administrator.dispose();
    skipUnavailableModule(test.info(), 'contact');
    return;
  }
  const active = contact.active;
  const id = randomUUID();
  const email = `private-contact-${id}@example.org`;
  sql(
    `INSERT INTO contact_request (id, name, email, subject, message, locale, status, ip_hash, content_hash, extra, created_at)
     VALUES (?, 'Private Visitor', ?, 'Access request', 'Restricted contact canary', '${FIRST_LOCALE}', 'new', 'privacy', ?, '{}', ?)`,
    id,
    email,
    id,
    new Date().toISOString().slice(0, 19).replace('T', ' '),
  );
  try {
    expect(
      (
        await administrator.put(`${API}/api/admin/modules/contact`, {
          data: { active: false, confirmed: true },
        })
      ).status(),
    ).toBe(200);
    const off = (await (await api.get(`${API}/api/me`)).json()) as { permissions: string[] };
    expect(off.permissions).not.toContain('contact.read');
    expect(off.permissions).not.toContain('contact.delete');
    const requests: string[] = [];
    page.on('request', request => requests.push(new URL(request.url()).pathname));
    await signIn(page, account);
    // Lookup and individual detail/conversation are also the documented personal-data export path.
    for (const path of [
      `contact/requests?search=${encodeURIComponent(email)}`,
      `contact/requests/${id}`,
    ]) {
      await page.goto(`${REAL_ADMIN}${path}`);
      await expect(page).toHaveURL(`${REAL_ADMIN}${path}`);
      await expect(page.locator('main h1')).toHaveText(adminText('admin.unavailable.title'));
      await expect(page.locator('bx-admin-unavailable .note')).toHaveText(
        adminText('admin.unavailable.admin', { name: adminText('admin.moduleNames.contact') }),
      );
      await expect(page.locator('bx-admin-contact-inbox, bx-admin-contact-detail')).toHaveCount(0);
    }
    expect(requests.filter(path => path.startsWith('/api/admin/contact-requests'))).toEqual([]);
    for (const path of [
      `/api/admin/contact-requests?search=${encodeURIComponent(email)}`,
      `/api/admin/contact-requests/${id}`,
      `/api/admin/contact-requests/${id}/conversation`,
    ]) {
      const response = await api.get(`${API}${path}`);
      expect(response.status()).toBe(403);
      expect(await response.text()).not.toContain('Restricted contact canary');
    }
    expect((await api.delete(`${API}/api/admin/contact-requests/${id}`)).status()).toBe(403);
    expect(sql('SELECT message FROM contact_request WHERE id = ?', id)).toEqual([
      { message: 'Restricted contact canary' },
    ]);
  } finally {
    sql('DELETE FROM contact_request WHERE id = ?', id);
    expect(
      (
        await administrator.put(`${API}/api/admin/modules/contact`, {
          data: { active, confirmed: true },
        })
      ).status(),
    ).toBe(200);
    await api.dispose();
    await administrator.dispose();
  }
});

/** Opt-in evidence capture for the review; the lead supplies the evidence directory outside the checkout. */
async function dashboardShots(page: Page, state: string): Promise<void> {
  const evidence = process.env['E2E_MODULE_EVIDENCE'];
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [1024, 1440]) {
      await page.setViewportSize({ width, height: 1200 });
      await page.goto(REAL_ADMIN);
      await expect(page.locator('bx-admin-kpi-tile').first()).toBeVisible();
      await expect(page.locator('bx-admin-dashboard bx-skeleton')).toHaveCount(0);
      const bounds = await page.locator('bx-admin-kpi-tile').evaluateAll(tiles =>
        tiles.map(tile => {
          const rect = tile.getBoundingClientRect();
          return { top: rect.top, right: rect.right };
        }),
      );
      const grid = await page.locator('bx-admin-dashboard').boundingBox();
      expect(grid).not.toBeNull();
      for (const top of new Set(bounds.map(rect => rect.top))) {
        const right = Math.max(...bounds.filter(rect => rect.top === top).map(rect => rect.right));
        expect(Math.abs(right - ((grid?.x ?? 0) + (grid?.width ?? 0)))).toBeLessThan(2);
      }
      await page.screenshot({
        path: join(evidence, `${state}-${width}-${scheme}.png`),
        fullPage: true,
        mask: [page.locator('header [class*="user"], .sidebar footer')],
      });
    }
  }
}

// Content-agnostic: the modules come from the installation's own manifest, so a build-out runs this journey over its
// modules as well (R-42-13). The starter has no module of a build-out and checks the list only.
test('Modules shows every optional module with its state and switches a module of the build-out', async ({
  page,
}) => {
  resetLimits();
  const account = createAdmin('modules-page');
  const api = await apiSession(account);
  const optional = (
    (await (await api.get(`${API}/api/admin/modules`)).json()) as {
      id: string;
      core: boolean;
      available: boolean;
      active: boolean;
      origin: 'starter' | 'project';
    }[]
  ).filter(module => module.available && !module.core);
  const own = optional.find(module => module.origin === 'project' && !module.active);

  try {
    const coreRefusal = await api.put(`${API}/api/admin/modules/website`, {
      data: { active: false, confirmed: true },
    });
    expect(coreRefusal.status()).toBe(409);
    expect(await coreRefusal.json()).toMatchObject({ code: 'module_core' });
    await signIn(page, account);
    await navigate(page, adminText('admin.nav.modules'));
    await expect(page.locator('bx-admin-modules section:not(.platform) .modules > li')).toHaveCount(
      optional.length,
    );

    for (const module of optional) {
      const card = page.locator(`[id="module-${module.id}"]`);

      await expect(card.locator('.state')).toHaveText(
        module.active ? adminText('admin.modules.state.on') : adminText('admin.modules.state.off'),
      );
      await expect(
        card.getByRole('switch', {
          name: messagePattern(
            module.active ? 'admin.modules.switchOffFor' : 'admin.modules.switchOnFor',
            'name',
          ),
        }),
      ).toHaveCount(1);
    }

    const blog = page.locator('#module-blog');
    const comments = page.locator('#module-comments');
    if (['blog', 'comments'].every(id => optional.some(item => item.id === id))) {
      await expect(
        blog.getByRole('link', { name: adminText('admin.moduleNames.comments') }),
      ).toHaveAttribute('href', '#m-comments');
      await expect(comments.getByRole('link', { name: /Blog/ })).toHaveAttribute('href', '#m-blog');
      if (!optional.some(item => item.id === 'blog' && item.active)) {
        await expect(comments.getByRole('switch')).toBeDisabled();
      } else if (
        optional.some(item => item.id === 'comments' && item.active) &&
        !optional.some(item => item.origin === 'project')
      ) {
        await blog.getByRole('switch').press('Space');
        const confirmation = page.getByRole('dialog', {
          name: adminText('admin.modules.dialog.offTitle', {
            name: new Intl.ListFormat(FIRST_LOCALE).format([
              adminText('admin.moduleNames.blog'),
              adminText('admin.moduleNames.comments'),
            ]),
          }),
        });
        await expect(
          confirmation.getByRole('button', {
            name: adminText('admin.modules.switchCount', { count: 2 }),
          }),
        ).toBeVisible();
        await confirmation.getByRole('button', { name: adminText('admin.modules.cancel') }).click();
        await expect(blog.getByRole('switch')).toBeChecked();
        await expect(comments.getByRole('switch')).toBeChecked();
      }
    }

    // Statistics retains a useful link to its subordinate privacy and retention preferences.
    if (optional.some(module => module.id === 'statistics' && module.active)) {
      await expect(
        page
          .locator('[id="module-statistics"]')
          .getByRole('link', { name: adminText('admin.nav.settings') }),
      ).toHaveAttribute('href', /\/statistics\/settings$/);
    }

    // The settings of the customers are those of the customer area, so the card names them only while it is on.
    if (optional.some(module => module.id === 'customers' && module.active)) {
      const link = page
        .locator('[id="module-customers"]')
        .getByRole('link', { name: adminText('admin.nav.settings') });
      if (optional.some(module => module.id === 'customer_account' && module.active))
        await expect(link).toHaveAttribute('href', /\/customers\/settings$/);
      else await expect(link).toHaveCount(0);
    }

    if (own === undefined) return;

    const card = page.locator(`[id="module-${own.id}"]`);
    const entries = page.locator('.sidebar nav a');
    const before = await entries.count();

    await card
      .getByRole('switch', { name: messagePattern('admin.modules.switchOnFor', 'name') })
      .press('Space');
    const dialog = page.getByRole('dialog');

    await expect(dialog).toContainText(adminText('admin.modules.dialog.onLead'));
    await dialog
      .getByRole('button', { name: adminText('admin.modules.switchOn'), exact: true })
      .click();
    await expect(card.locator('.state')).toHaveText(adminText('admin.modules.state.on'));
    await expect(entries).toHaveCount(before + 1);
    await card.getByRole('button', { name: messagePattern('admin.modules.open', 'name') }).click();
    await expect(page).toHaveURL(/\/project\/[a-z0-9]+$/);
    await expect(page.locator('main h1')).not.toBeEmpty();
  } finally {
    if (own !== undefined) {
      const restored = await api.put(`${API}/api/admin/modules/${own.id}`, {
        data: { active: false, confirmed: true },
      });

      expect(restored.status()).toBe(200);
    }
    await api.dispose();
  }
});
