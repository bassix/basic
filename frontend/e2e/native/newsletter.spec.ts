/// <reference types="node" />
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  type APIRequestContext,
  type BrowserContext,
  expect,
  type Page,
  type Route,
} from '@playwright/test';

import { type AdminAccount } from '../helpers/admin';
import { adminText, labelPattern } from '../helpers/admin-text';
import { test, withNewsletterLimit } from '../helpers/browser';
import { requireModules } from '../helpers/modules';
import { ROOT, sql } from '../helpers/native';
import { qaAccount, signInQa } from '../helpers/qa-account';
import {
  API,
  address,
  apiSession,
  createAdmin,
  REAL_ADMIN,
  RUN,
  remember,
} from '../helpers/real-admin';
import { ENABLED_LOCALES, FIRST_LOCALE } from '../helpers/site-languages';
import { mailPart, mailsTo, waitForMailsTo } from '../helpers/smtp4dev';

// Real API and local sink only. The dedicated registry never falls back to the real root .accounts.json.
// Passwords/session cookies must not enter traces, screenshots, video or failure ARIA snapshots.
test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.describe.configure({ mode: 'serial' });

const previousAccounts = process.env['QA_ACCOUNTS_FILE'];
const previousEnvironment = process.env['UX_EVIDENCE_ENV'];
const registry =
  previousAccounts ?? join(ROOT, 'frontend', 'tmp', 'e2e', `newsletter-${RUN}-accounts.json`);
const reader = address('newsletter-reader');
const erased = address('newsletter-erased');
let createdRegistry = false;
let admin: AdminAccount;
let api: APIRequestContext;
let campaignId = '';
const audienceName = `Newsletter audience ${RUN}`;

const route = (path: string): string => new URL(path, REAL_ADMIN).href;

test.beforeAll(async ({ request }) => {
  await requireModules(request, test.info(), ['newsletter']);
  process.env['PLAYWRIGHT_NO_COPY_PROMPT'] = '1';
  process.env['QA_ACCOUNTS_FILE'] = registry;
  process.env['UX_EVIDENCE_ENV'] = 'local-native';
  if (!existsSync(registry)) {
    const synthetic = createAdmin('newsletter');
    mkdirSync(dirname(registry), { recursive: true });
    writeFileSync(
      registry,
      JSON.stringify({
        version: 1,
        accounts: [
          {
            environment: 'local-native',
            role: 'admin',
            username: synthetic.email,
            password: synthetic.password,
          },
        ],
      }),
      { mode: 0o600, flag: 'wx' },
    );
    createdRegistry = true;
  }
  admin = qaAccount();
  api = await apiSession(admin);
});

test.afterAll(async () => {
  formCookies = undefined;
  await api?.dispose();
  if (createdRegistry) rmSync(registry);
  if (previousAccounts === undefined) delete process.env['QA_ACCOUNTS_FILE'];
  else process.env['QA_ACCOUNTS_FILE'] = previousAccounts;
  if (previousEnvironment === undefined) delete process.env['UX_EVIDENCE_ENV'];
  else process.env['UX_EVIDENCE_ENV'] = previousEnvironment;
});

test('N1 imports, filters, exports, blocks and deletes synthetic subscribers through trash', {
  tag: '@smoke',
}, async ({ page }) => {
  await signInQa(page, admin);
  await page.goto(route('newsletter/subscribers'));
  await page
    .getByRole('button', { name: adminText('admin.newsletter.import'), exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: adminText('admin.newsletter.importTitle'),
    exact: true,
  });
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'synthetic-newsletter.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      `email,locale,consented_at,source,evidence\n${reader},${FIRST_LOCALE},2026-11-01T10:00:00Z,synthetic-local,Synthetic local fixture\n${erased},${FIRST_LOCALE},2026-11-01T10:00:00Z,synthetic-local,Synthetic local fixture\n`,
    ),
  });
  await dialog
    .getByLabel(adminText('admin.newsletter.mode'), { exact: true })
    .selectOption('confirmed');
  await dialog
    .getByLabel(adminText('admin.newsletter.attestation'))
    .fill('Synthetic local newsletter journey; no real person or consent claim.');
  let pending: Route | undefined;
  let attempts = 0;
  const importApi = '**/api/admin/newsletter/imports';
  await page.route(importApi, route => {
    if (route.request().method() === 'POST') {
      attempts += 1;
      pending = route;
      return;
    }
    return route.continue();
  });
  await page.clock.install();
  try {
    const submit = dialog.locator('form.import-form button[type="submit"]');
    await submit.click();
    await expect.poll(() => pending !== undefined).toBe(true);
    await expect(submit).toHaveAttribute('aria-busy', 'true');
    await page.clock.fastForward(30_000);
    await expect(dialog.getByRole('alert')).toHaveCount(1);
    await expect(dialog.getByRole('alert')).toContainText(adminText('admin.operator.saveUnknown'));
    await expect(dialog.getByText('synthetic-newsletter.csv', { exact: true })).toBeVisible();
    await expect(
      dialog.getByLabel(adminText('admin.newsletter.mode'), { exact: true }),
    ).toHaveValue('confirmed');
    await expect(dialog.getByLabel(adminText('admin.newsletter.attestation'))).toHaveValue(
      'Synthetic local newsletter journey; no real person or consent claim.',
    );
    await expect(submit).toBeEnabled();
    await expect(submit).not.toHaveAttribute('aria-busy');
    await expect(
      dialog.getByRole('button', { name: adminText('admin.operator.retrySave'), exact: true }),
    ).toBeEnabled();
    await expect(
      dialog.getByRole('button', { name: adminText('admin.operator.reloadSaved'), exact: true }),
    ).toBeEnabled();
    expect(attempts).toBe(1);
  } finally {
    await pending?.abort();
    await page.unroute(importApi);
    await page.clock.resume();
  }
  const imported = page.waitForResponse(
    response =>
      response.url().endsWith('/api/admin/newsletter/imports') &&
      response.request().method() === 'POST',
  );
  await dialog
    .getByRole('button', { name: adminText('admin.operator.retrySave'), exact: true })
    .click();
  expect(((await (await imported).json()) as { created: number }).created).toBe(2);
  await expect(page.getByRole('dialog')).toContainText(
    adminText('admin.newsletter.importFinished'),
  );
  await page
    .getByRole('dialog')
    .getByRole('button', { name: adminText('dialog.close'), exact: true })
    .last()
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByText(adminText('admin.newsletter.signups.publicWaiting', { limit: 300 }), {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: erased, exact: true })).toBeVisible();
  await page.locator('bx-search-field input').fill(erased);
  await expect(page.locator('bx-search-field input')).toHaveValue(erased);
  await page.locator('bx-search-field button[type=submit]').click();
  await expect(page).toHaveURL(new RegExp('search='));
  const row = page.getByRole('link', { name: erased, exact: true });
  await expect(row).toBeVisible();
  await expect(page.getByRole('link', { name: reader, exact: true })).toHaveCount(0);
  const exported = page.waitForEvent('download');
  await page
    .getByRole('button', { name: adminText('admin.newsletter.export'), exact: true })
    .click();
  const csv = readFileSync((await (await exported).path()) ?? '', 'utf8');
  expect(csv).toContain(erased);
  expect(csv).not.toContain(reader);
  await row.click();
  const access = page.waitForEvent('download');
  await page
    .getByRole('button', { name: adminText('admin.newsletter.accessExport'), exact: true })
    .click();
  expect(readFileSync((await (await access).path()) ?? '', 'utf8')).toContain(erased);
  await page
    .getByRole('button', { name: adminText('admin.newsletter.block'), exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByLabel(adminText('admin.newsletter.reason'), { exact: true })
    .fill('Synthetic block feedback check');
  await page
    .getByRole('button', { name: adminText('admin.newsletter.blockConfirm'), exact: true })
    .click();
  await expect(page.locator('.page-header bx-badge')).toHaveText(
    adminText('admin.newsletter.statusLabel.blocked'),
  );
  await page.getByRole('button', { name: adminText('admin.trash.move'), exact: true }).click();
  await page
    .getByRole('dialog', {
      name: adminText('admin.trash.confirmMoveTitle', { title: erased }),
      exact: true,
    })
    .getByRole('button', { name: adminText('admin.trash.move'), exact: true })
    .click();
  await expect(page.locator('.page-header bx-badge')).toHaveText(adminText('admin.trash.label'));
  await page.getByRole('link', { name: adminText('admin.newsletter.back'), exact: true }).click();
  const subscribersView = page.getByRole('tab', {
    name: labelPattern(adminText('admin.newsletter.tabs.subscribers'), ' \\(\\d+\\)$'),
  });
  const trashView = page.getByRole('tab', {
    name: labelPattern(adminText('admin.trash.label'), ' \\(\\d+\\)$'),
  });
  await expect(subscribersView).toHaveAttribute('aria-selected', 'true');
  const noMatches = page.getByRole('heading', {
    name: adminText('admin.newsletter.filteredEmpty'),
    exact: true,
  });
  await expect(noMatches).toBeVisible();
  await expect(row).toHaveCount(0);
  await trashView.click();
  await expect(trashView).toHaveAttribute('aria-selected', 'true');
  await expect(row).toBeVisible();
  expect(
    sql('SELECT status FROM newsletter_subscriber WHERE email = ?', erased)[0]?.['status'],
  ).toBe('trash');
  await row.click();
  await page.getByRole('button', { name: adminText('admin.trash.purge'), exact: true }).click();
  await page
    .getByRole('dialog', {
      name: adminText('admin.trash.confirmPurgeTitle', { title: erased }),
      exact: true,
    })
    .getByRole('button', { name: adminText('admin.trash.purge'), exact: true })
    .click();
  await expect(page).toHaveURL(/newsletter\/subscribers(?:\?|$)/);
  await expect(trashView).toHaveAttribute('aria-selected', 'true');
  await expect(noMatches).toBeVisible();
  await expect(row).toHaveCount(0);
  await subscribersView.click();
  await expect(subscribersView).toHaveAttribute('aria-selected', 'true');
  await expect(noMatches).toBeVisible();
  await expect(page.getByRole('link', { name: erased, exact: true })).toHaveCount(0);
  expect(sql('SELECT id FROM newsletter_subscriber WHERE email = ?', erased)).toEqual([]);
  expect(
    sql('SELECT status FROM newsletter_subscriber WHERE email = ?', reader)[0]?.['status'],
  ).toBe('confirmed');
  const list = await api.post(`${API}/api/admin/newsletter/lists`, {
    data: { key: `qa-newsletter-${RUN}`, names: { [FIRST_LOCALE]: audienceName }, public: false },
  });
  await expect(list).toBeOK();
  const listId = ((await list.json()) as { id: string }).id;
  const subscriberId = String(
    sql('SELECT id FROM newsletter_subscriber WHERE email = ?', reader)[0]?.['id'],
  );
  await expect(
    await api.put(`${API}/api/admin/newsletter/subscribers/${subscriberId}/lists`, {
      data: { lists: [listId] },
    }),
  ).toBeOK();
});

test('N2 writes a campaign, saves it and checks the preview', {
  tag: '@smoke',
}, async ({ page }) => {
  await signInQa(page, admin);
  await page.goto(route('newsletter/campaigns'));
  await page
    .getByRole('button', { name: adminText('admin.campaign.list.new'), exact: true })
    .click();
  await page
    .getByLabel(adminText('admin.campaign.name'), { exact: true })
    .fill(`Newsletter journey ${RUN}`);
  await page.getByRole('checkbox', { name: new RegExp(audienceName) }).check();
  await page
    .getByLabel(adminText('admin.campaign.subject'), { exact: true })
    .fill(`Newsletter subject ${RUN}`);
  await page
    .locator('bx-markdown-editor textarea')
    .fill('A synthetic newsletter message.\n\n[Unsubscribe]({{unsubscribeUrl}})');
  // The measuring probe of bxMailFit is a second, transient, hidden iframe in the same box: address the frame itself.
  const previewFrame = '.inline-preview iframe[data-testid="email-frame"]';
  await expect(page.locator(previewFrame)).toBeVisible();
  await expect(
    page.frameLocator(previewFrame).getByText('A synthetic newsletter message.', { exact: true }),
  ).toBeVisible();
  const saved = page.waitForResponse(
    response =>
      new URL(response.url()).pathname === '/api/admin/newsletter/campaigns' &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: adminText('admin.campaign.save'), exact: true }).click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  campaignId = ((await response.json()) as { id: string }).id;
  expect(campaignId).toMatch(/^[0-9a-f-]+$/);
  await expect(page).toHaveURL(
    url => url.pathname === new URL(route(`newsletter/campaigns/${campaignId}`)).pathname,
  );
  expect([...new URL(page.url()).searchParams.entries()].sort()).toEqual([
    ['page', '1'],
    ['size', '25'],
  ]);
});

// The native CI origin is HTTP. This delivery case explicitly requires the separately served local HTTPS fixture;
// N1/N2 contain no SMTP operation. E2E_NEWSLETTER_HTTPS=1 also requires an actually served HTTPS canonical backend base;
// both test and campaign mail carry the protected RFC 8058 headers. This opt-in case is not stock HTTP CI coverage.
test('N3 tests and sends a campaign over HTTPS, pauses/resumes and follows real one-click unsubscribe', async ({
  page,
}) => {
  test.skip(
    process.env['E2E_NEWSLETTER_HTTPS'] !== '1' || new URL(API).protocol !== 'https:',
    'Run with the isolated HTTPS origin to exercise RFC 8058 delivery.',
  );
  test.setTimeout(180_000);
  await signInQa(page, admin);
  await page.goto(route(`newsletter/campaigns/${campaignId}`));
  await page
    .getByRole('button', { name: adminText('admin.campaign.test.open'), exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: adminText('admin.campaign.test.title'),
    exact: true,
  });
  const recipient = dialog.getByRole('checkbox').first();
  const recipientAddress =
    (await recipient.getAttribute('aria-label')) ??
    (await recipient.locator('..').textContent())?.trim() ??
    '';
  expect(recipientAddress).toMatch(/@/);
  const before = (await mailsTo(recipientAddress)).length;
  await recipient.check();
  await dialog
    .getByRole('button', { name: adminText('admin.campaign.test.open'), exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const messages = await waitForMailsTo(recipientAddress, before + 1);
  const testMail = messages.find(mail => mail.subject.includes(`Newsletter subject ${RUN}`));
  expect(testMail).toBeDefined();
  if (!testMail) throw new Error('The synthetic campaign test did not reach the local sink.');
  expect(await mailPart(testMail.id, 'plaintext')).toContain('A synthetic newsletter message.');
  expect(testMail.subject).toContain('[Test]');
  await expect(
    await api.get(
      `${API}/api/admin/newsletter/campaigns/${new URL(page.url()).pathname.split('/').at(-1)}`,
    ),
  ).toBeOK();
  await page
    .getByRole('button', { name: adminText('admin.campaign.schedule'), exact: true })
    .click();
  const send = page.getByRole('dialog', {
    name: adminText('admin.campaign.send.title'),
    exact: true,
  });
  await expect(send).toContainText(adminText('admin.campaign.send.recipients', { count: 1 }));
  await send
    .getByRole('radio', { name: adminText('admin.campaign.send.now'), exact: true })
    .check();
  await expect(
    send.getByRole('button', {
      name: adminText('admin.campaign.confirm.send', { count: 1 }),
      exact: true,
    }),
  ).toBeEnabled();
  await send
    .getByRole('button', {
      name: adminText('admin.campaign.confirm.send', { count: 1 }),
      exact: true,
    })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const state = async (): Promise<string> =>
    (
      (await (await api.get(`${API}/api/admin/newsletter/campaigns/${campaignId}`)).json()) as {
        status: string;
      }
    ).status;
  await expect.poll(state, { timeout: 90_000, intervals: [500, 1000] }).toBe('sending');
  await page.reload();
  await page.getByRole('button', { name: adminText('admin.campaign.pause'), exact: true }).click();
  await expect.poll(state).toBe('paused');
  await page.getByRole('button', { name: adminText('admin.campaign.resume'), exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: adminText('admin.campaign.resumeDialog.confirm'), exact: true })
    .click();
  await expect.poll(state).toBe('sending');
  const [sent] = await waitForMailsTo(reader, 1);
  if (!sent) throw new Error('The selected synthetic subscriber did not receive the campaign.');
  expect(sent.subject).toBe(`Newsletter subject ${RUN}`);
  expect(await mailPart(sent.id, 'plaintext')).toContain('A synthetic newsletter message.');
  expect(sent.headers['list-unsubscribe-post']).toBe('List-Unsubscribe=One-Click');
  const header = sent.headers['list-unsubscribe'] ?? '';
  expect(header.startsWith('<https://')).toBe(true);
  const unsubscribe = new URL(header.slice(1, -1));
  remember(unsubscribe.pathname.split('/').at(-1) ?? '');
  expect(unsubscribe.origin).toBe(new URL(API).origin);
  const scan = await page.request.get(unsubscribe.href, { maxRedirects: 0 });
  expect(scan.status()).toBe(303);
  expect(
    sql('SELECT status FROM newsletter_subscriber WHERE email = ?', reader)[0]?.['status'],
  ).toBe('confirmed');
  const left = await page.request.post(unsubscribe.href, {
    form: { 'List-Unsubscribe': 'One-Click' },
  });
  expect(left.status()).toBe(200);
  expect(left.headers()['cache-control']).toContain('no-store');
  expect(
    sql('SELECT status FROM newsletter_subscriber WHERE email = ?', reader)[0]?.['status'],
  ).toBe('unsubscribed');
  expect((await mailsTo(reader)).length).toBe(1);
});

// The API and browser sign-ins share five attempts per minute. Keep the last
// three serial cases in one real session, including when run on their own.
let formCookies: Awaited<ReturnType<BrowserContext['cookies']>> | undefined;

async function signInForForms(page: Page): Promise<void> {
  if (formCookies) {
    await page.context().addCookies(formCookies);
    return;
  }
  await signInQa(page, admin);
  formCookies = await page.context().cookies(new URL('/api/me', REAL_ADMIN).href);
  expect(formCookies.length).toBeGreaterThan(0);
}

// Read-only API fixtures isolate responsive rendering; enforcement is covered by the real functional journeys above.
test('N4 translated feedback labels and hidden table actions stay inside their containers', {
  tag: '@smoke',
}, async ({ page }) => {
  await signInForForms(page);
  const now = new Date().toISOString();
  await page.route('**/api/admin/newsletter/signup-protection', async route => {
    await route.fulfill({
      json: {
        resetsAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        mails: { used: 100, limit: 100 },
        refused: 37,
        waiting: { rows: 4, limit: 600 },
        publicWaiting: { rows: 3, limit: 300 },
      },
    });
  });
  await page.route('**/api/admin/mail/suppressions?*', async route => {
    await route.fulfill({
      json: {
        newsletterHeld: true,
        total: 1,
        page: 1,
        pages: 1,
        size: 25,
        items: [
          {
            id: '019a1281-0000-7000-8000-000000000901',
            address: null,
            reason: 'hard_bounce',
            statusCode: '5.1.1',
            createdAt: now,
          },
        ],
      },
    });
  });
  await page.route('**/api/admin/mail/diagnostics', async route => {
    await route.fulfill({
      json: {
        domain: 'newsletter.example',
        selector: '',
        checks: [{ name: 'dkim', state: 'syntax_error', code: 'dkim.invalid_selector' }],
        warnings: ['dkim_list_unsubscribe', 'dmarc_alignment'],
        note: 'presence_is_no_proof',
      },
    });
  });
  for (const [preferred, width, scheme] of [
    ['pl', 390, 'light'],
    ['de', 390, 'dark'],
    ['nl', 390, 'light'],
    ['nl', 1440, 'dark'],
  ] as const) {
    const locale = ENABLED_LOCALES.includes(preferred) ? preferred : FIRST_LOCALE;
    const liftLabel = adminText('mail.deliverability.suppressions.lift', {}, locale);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(route(`newsletter/subscribers?lang=${locale}`));
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    const tile = page.locator('bx-admin-kpi-tile').nth(1);
    await expect(tile.locator('dt.label')).toHaveCount(4);
    await page.evaluate(() => document.fonts.ready);
    const geometry = await tile.evaluate(element => {
      const card = element.getBoundingClientRect();
      return {
        documentFits: document.documentElement.scrollWidth <= window.innerWidth + 1,
        labelsFit: [...element.querySelectorAll('dt.label')].every(label => {
          const rect = label.getBoundingClientRect();
          return rect.left >= card.left - 1 && rect.right <= card.right + 1;
        }),
      };
    });
    expect(geometry, `${locale}/${width}/${scheme} sign-up card`).toEqual({
      documentFits: true,
      labelsFit: true,
    });
    await page.goto(route(`email/delivery?lang=${locale}`));
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    const table = page.locator('bx-table .scroll');
    const actionHeader = table.locator('thead th').last();
    await expect(actionHeader).toHaveText(liftLabel);
    await expect(table.locator('thead .sr-only')).toHaveCount(0);
    if (width === 1440) await expect(actionHeader).toBeVisible();
    expect(
      await table.evaluate(element => ({
        documentFits: document.documentElement.scrollWidth <= window.innerWidth + 1,
        localScroll: getComputedStyle(element).overflowX === 'auto',
      })),
      `${locale}/${width}/${scheme} delivery table`,
    ).toEqual({ documentFits: true, localScroll: true });
    const action = page.locator('bx-table button:visible');
    await expect(action).toHaveCount(1);
    await action.scrollIntoViewIfNeeded();
    await action.focus();
    expect(
      await action.evaluate(button => {
        const label = button.querySelector('.text');
        const rect = button.getBoundingClientRect();
        return {
          labelOneLine:
            !!label &&
            label.getBoundingClientRect().height <=
              Number.parseFloat(getComputedStyle(label).lineHeight) + 1,
          actionInViewport: rect.left >= -1 && rect.right <= window.innerWidth + 1,
          documentFits: document.documentElement.scrollWidth <= window.innerWidth + 1,
        };
      }),
      `${locale}/${width}/${scheme} focused lift label`,
    ).toEqual({ labelOneLine: true, actionInViewport: true, documentFits: true });
  }
});

for (const action of ['add', 'import'] as const) {
  test(`Newsletter ${action} replaces the wait after a 429 when a required field is cleared`, async ({
    page,
  }) => {
    await signInForForms(page);
    await page.goto(route('newsletter/subscribers'));
    const adding = action === 'add';
    const endpoint = adding ? 'subscribers' : 'imports';
    let attempts = 0;
    await page.route(`**/api/admin/newsletter/${endpoint}`, intercept => {
      if (intercept.request().method() !== 'POST') return intercept.continue();
      attempts += 1;
      return intercept.fulfill({
        status: 429,
        headers: { 'Retry-After': '120', 'Content-Type': 'application/problem+json' },
        json: { status: 429, code: 'rate_limited' },
      });
    });

    await page
      .getByRole('button', { name: adminText(`admin.newsletter.${action}`), exact: true })
      .click();
    const dialog = page.getByRole('dialog', {
      name: adminText(`admin.newsletter.${action}Title`),
      exact: true,
    });
    if (!adding) {
      await dialog.locator('input[type=file]').setInputFiles({
        name: 'proof.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(`email\n${reader}\n`),
      });
      await expect(dialog.getByText('proof.csv', { exact: true })).toBeVisible();
      await dialog
        .getByLabel(adminText('admin.newsletter.mode'), { exact: true })
        .selectOption('confirmed');
    }
    const field = dialog.locator(adding ? 'input[name="email"]' : 'textarea[name="attestation"]');
    await field.fill(adding ? reader : 'Synthetic consent record');
    const submit = dialog.locator('button[type="submit"]');
    const wait = dialog.locator('bx-rate-limit-notice');
    await withNewsletterLimit(page, endpoint, async () => {
      await submit.click();
      await expect(wait).toBeVisible();
    });
    await field.clear();
    await expect(wait).toBeVisible();
    await submit.click();
    await expect(wait).toHaveCount(0);
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toBeFocused();
    expect(attempts).toBe(1);
  });
}
