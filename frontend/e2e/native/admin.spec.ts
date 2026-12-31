/// <reference types="node" />
import { type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type StaffAccount } from '@basic/api';
import {
  expect,
  type Locator,
  type Page,
  type Request,
  type Response,
  type Route,
  request,
} from '@playwright/test';

import { measureReflow } from '../../libs/core/testing/reflow-measure';
import { declaredSegments as declaredSegmentsOf } from '../../tools/admin-routes-source.mjs';
import { type AdminAccount } from '../helpers/admin';
import { adminText, labelPattern, messagePattern } from '../helpers/admin-text';
import { AXE_TEST_TIMEOUT_MS, expectNoAxeViolations } from '../helpers/axe';
import { blogRouteSample } from '../helpers/blog-route-sample';
import {
  clickIntoNewTab,
  gotoHydrated,
  siteLanguageLink,
  test,
  withStaleChunks,
} from '../helpers/browser';
import { bulkAction } from '../helpers/bulk-bar';
import { contactBody, formToken, postContact, ripe, visitor } from '../helpers/contact';
import { customerRouteSample } from '../helpers/customer-route-sample';
import { settled } from '../helpers/layout';
import { includeAdminModuleRoute, requireModules, withActiveModule } from '../helpers/modules';
import {
  type Budgets,
  consumeOne,
  holdWorkers,
  personas,
  ROOT,
  resetLimits,
  setBudgets,
  sql,
  startWorker,
  stopWorker,
} from '../helpers/native';
import { OPERATOR_FIXTURE } from '../helpers/operator';
import { publicTranslation } from '../helpers/public-translations';
import {
  ADMIN_ORIGIN,
  API,
  address,
  apiSession,
  createAdmin,
  enterFromWebsite,
  expectAdminCsp,
  expectNavigation,
  formFields,
  joinApps,
  monitoredPage,
  navigate,
  navigateIn,
  REAL_ADMIN,
  RUN,
  remember,
  remembered,
  SITE_ORIGIN,
  signIn,
  submitSignIn,
  withAdminSweepModules,
} from '../helpers/real-admin';
import { ENABLED_LOCALES, FIRST_LOCALE } from '../helpers/site-languages';
import {
  imapGreets,
  locate,
  mailPart,
  mailsTo,
  SINK,
  setSinkRunning,
  waitForMailsTo,
} from '../helpers/smtp4dev';

import { expectAdminEmailEntry } from './admin-email-entry';

// The page sweep and mailbox journey open the sender account. Even network-only traces retain credentials.
test.use({ trace: 'off', video: 'off', screenshot: 'off' });

// The admin journeys A1 to A11 (issues #390, #510) on the production build against the real API (REAL_ADMIN, behind the
// CSP of server/admin-static.ts), with mails in smtp4dev. Accounts come from `app:admin:create` (R-35-52). One test
// after the other: they share the stack, its limits and its worker. Operator and settings rows are restored afterwards.
test.describe.configure({ mode: 'serial' });

/** The full navigation of the contact service (issue 2070): the Contact home with its requests and the outbox of E-mail. */
const CONTACT_NAVIGATION = [
  adminText('admin.nav.dashboard'),
  adminText('admin.moduleNames.contact'),
  adminText('admin.nav.contact'),
  adminText('admin.moduleNames.email'),
  adminText('mail.title'),
];

const FORBIDDEN = {
  type: 'about:blank',
  title: 'Forbidden',
  status: 403,
  detail: 'Access to this resource is not allowed.',
};
const REFUSED = {
  type: 'about:blank',
  title: 'Unauthorized',
  status: 401,
  detail: 'The sign-in was refused.',
  code: 'invalid_credentials',
};
const member = {
  name: `Conny ${RUN}`,
  email: address('member-contact'),
  profile: adminText('admin.users.profile.ROLE_CONTACT'),
};
const late = {
  name: `Lou ${RUN}`,
  email: address('member-late'),
  profile: adminText('admin.users.profile.ROLE_EDITORIAL'),
};

let admin: AdminAccount;
let memberPassword = '';
let operator: Record<string, unknown>;
let settings: Record<string, unknown>;
/** The installation mail account row: A15 configures IMAP and copying, afterAll puts the row back. */
let mailAccount: Record<string, unknown> | undefined;
let budgets: Budgets;
let worker: ChildProcess | undefined;
/** Set while A15 holds the workers or has stopped the mail sink, so that a timed-out journey still gives both back. */
let releaseWorkers: (() => void) | undefined;
let sinkStopped = false;

const newPassword = (): string => {
  const password = `E2e-${randomBytes(15).toString('base64url')}`;

  remember(password);

  return password;
};

function restore(table: string, row: Record<string, unknown>): void {
  const columns = Object.keys(row).filter(column => column !== 'id');

  sql(
    `UPDATE ${table} SET ${columns.map(column => `${column} = ?`).join(', ')}`,
    ...columns.map(column => row[column] as string | number | null),
  );
}

test.beforeAll(() => {
  admin = createAdmin('journeys');
  operator = sql('SELECT * FROM operators')[0] ?? {};
  settings =
    sql(
      'SELECT theme_primary, theme_secondary, theme_tertiary, font_preset, legal_terms FROM settings',
    )[0] ?? {};
  mailAccount = sql('SELECT * FROM mail_account')[0];
  // the mail budgets are PHPUnit's subject; here they must not hold back the mails of the run
  budgets = setBudgets({ budget_intake_per_hour: 1000, budget_mails_per_hour: 1000 });
  // a worker of our own: the stack's may be stopped
  worker = startWorker();
});

test.afterAll(async () => {
  releaseWorkers?.();
  if (sinkStopped) await setSinkRunning(true);
  restore('operators', operator);
  restore('settings', settings);
  if (mailAccount) restore('mail_account', mailAccount);
  setBudgets(budgets);
  await stopWorker(worker);
});

test.beforeEach(() => {
  resetLimits();
});

/**
 * Save a settings form and wait for the PATCH answer itself. The "settings were saved" notice of an earlier save stays
 * visible while the form is opened again, so the notice alone is not proof that this save has landed (#999).
 */
async function saveSettings(page: Page): Promise<void> {
  const saved = page.waitForResponse(
    response =>
      response.request().method() === 'PATCH' && response.url().includes('/api/admin/settings/'),
  );

  await page
    .locator('bx-section-footer')
    .getByRole('button', { name: adminText('admin.settings.save'), exact: true, disabled: false })
    .click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByText(adminText('admin.settings.saved'))).toBeVisible();
}

/**
 * The link of the given kind in the one mail to the address, from the text part and from the HTML part. The complete
 * URL is what the product promises: the public base URL, the admin path of the kind and exactly one token. Only then
 * is the origin adapted to the admin build of the native stack (port 10244); path and query stay as mailed.
 */
async function mailLink(email: string, kind: 'reset-password' | 'invitation'): Promise<string> {
  const [mail] = await waitForMailsTo(email, 1);
  const text = await mailPart(mail?.id ?? '', 'plaintext');
  const html = await mailPart(mail?.id ?? '', 'html');
  const links = (body: string): string[] => [
    ...new Set(
      [...body.replaceAll('&amp;', '&').matchAll(/https?:\/\/[^\s"'<>]+/g)]
        .map(match => match[0].replace(/[.,;)]+$/, ''))
        .filter(url => url.includes(`/${kind}?`)),
    ),
  ];

  expect(links(text), `${kind} link in the text part`).toHaveLength(1);
  expect(links(html), `${kind} link in the HTML part`).toEqual(links(text));
  // No password in a mail: a "password:" label followed by a value on the same line. The call to action is
  // "Choose a new password: <link>" in the text part (#1366), so a link after the label is the one allowed value.
  for (const body of [text, html])
    expect(body.toLowerCase()).not.toMatch(/password:[ \t]*(?!https?:\/\/)\S/);

  const url = new URL(links(text)[0] ?? '');

  expect(url.origin, 'host of the mailed link').toBe(SITE_ORIGIN);
  expect(url.pathname, 'path of the mailed link').toBe(`/admin/${kind}`);
  expect(url.search, 'query of the mailed link').toMatch(/^\?token=[A-Za-z0-9_-]{43}$/);
  remember(url.searchParams.get('token') ?? '');

  return `${ADMIN_ORIGIN}${url.pathname}${url.search}`;
}

const card = (page: Page, name: string) =>
  page.locator('bx-card').filter({ has: page.getByRole('heading', { name, exact: true }) });

/**
 * Types a term into the search box of the Users list and returns once the server answered the list request that carries
 * it. The list reloads from the server and shows no rows while a new request is in flight, so a card seen before the
 * answer belongs to the previous request and may vanish under a click.
 */
async function searchUsers(page: Page, term: string): Promise<void> {
  const answered = page.waitForResponse(response => {
    const url = new URL(response.url());

    return (
      response.request().method() === 'GET' &&
      url.pathname === '/api/admin/users' &&
      url.searchParams.get('q') === term
    );
  });

  await page.getByRole('searchbox', { name: adminText('admin.users.search') }).fill(term);
  expect((await answered).ok(), term).toBe(true);
}

/** Sends the invitation of the open dialog and returns once the server created it and the dialog closed. */
async function sendInvitation(page: Page, dialog: Locator): Promise<void> {
  const created = page.waitForResponse(
    response =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/admin/users/invitations',
  );

  await dialog.getByRole('button', { name: adminText('admin.users.invite.submit') }).click();
  expect((await created).ok()).toBe(true);
  await expect(dialog).toBeHidden();
}

/**
 * Clicks the confirm button of a dialog and returns once the server answered the change of the account `id`. The list
 * reloads from the server (#1866) and its card can leave the list while the change is still in flight (a search reload
 * that was started before the confirmation replaces the rows), so a vanished card is no sign that the change committed.
 */
async function confirmChange(
  page: Page,
  button: Locator,
  method: 'POST' | 'DELETE',
  id: string,
  action = '',
): Promise<void> {
  const path = `/api/admin/users/${id}${action}`;
  const answered = page.waitForResponse(
    response => response.request().method() === method && new URL(response.url()).pathname === path,
  );

  await button.click();
  expect((await answered).ok(), path).toBe(true);
}

/** Where the next `count` Tab presses land, from the start of the page: skip link, sidebar entries, menu button, main. */
async function tabOrder(page: Page, count: number): Promise<string[]> {
  // focus on the body also resets the starting point of the next Tab, which stays where it was after a click
  await page.evaluate(() => {
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');
  });

  const places: string[] = [];

  for (let press = 0; press < count; press += 1) {
    await page.keyboard.press('Tab');
    places.push(
      await page.evaluate(() => {
        const at = document.activeElement;

        return at === null
          ? 'none'
          : at.closest('bx-skip-link') !== null
            ? 'skip'
            : at.closest('.sidebar nav') !== null
              ? 'sidebar'
              : at.matches('button.menu')
                ? 'menu'
                : at.closest('main') !== null
                  ? 'main'
                  : 'other';
      }),
    );
  }

  return places;
}

test('A1 sign in and out: a wrong password and an unknown address give the same neutral message', {
  tag: ['@smoke', '@starter-demo'],
}, async ({ page }) => {
  const anonymous = await request.newContext({ extraHTTPHeaders: { Origin: SITE_ORIGIN } });
  const account = createAdmin('a1');
  // the deliberate failures go against a second account, so they never spend the budgets of the account that signs in
  // at the end (R-95-12: per account and client, per account, per client); no limit is lowered or bypassed
  const decoy = createAdmin('a1-decoy');

  await enterFromWebsite(page);
  await expect(page.locator('bx-admin-login h1')).toHaveText('Sign in');
  const form = page.locator('bx-admin-login');

  for (const email of [decoy.email, address('nobody')]) {
    await form.locator('input[type="email"]').fill(email);
    await form.locator('input[type="password"]').fill('not-the-password-1');
    await form.locator('button[type="submit"]').click();
    await expect(page.getByRole('alert')).toContainText('Sign-in failed');
  }

  // a bot's filled honeypot is refused exactly like a wrong password
  const trapped = await anonymous.post(`${API}/api/login`, {
    data: { ...account, ...(await formFields(anonymous, 'login')), hp: 'filled' },
  });

  expect(trapped.status()).toBe(401);
  expect(await trapped.json()).toEqual(REFUSED);
  await anonymous.dispose();

  // a refused attempt spends the form token: a reload brings a fresh one
  await page.reload();
  // other specs of the project sign in from the same client at the same time: start the real sign-in with empty windows
  resetLimits();
  // a password manager finds the fields by their autocomplete attribute and fills only those; the honeypot stays empty
  const credentials = page.locator('bx-admin-login form');

  await credentials.locator('input[autocomplete="username"]').fill(account.email);
  await credentials.locator('input[autocomplete="current-password"]').fill(account.password);
  await expect(credentials.locator('input[name="site_ref"]')).toHaveValue('');
  await credentials.locator('button[type="submit"]').click();
  await expect(page.locator('main h1')).toHaveText('Dashboard');

  // Tab order of the admin frame: the sidebar entries come before the main content at 1440 px; at 390 px the sidebar
  // is a drawer, so its button is the first stop and no sidebar entry can be reached
  await page.setViewportSize({ width: 1440, height: 900 });
  const wide = await tabOrder(page, 12);

  expect(wide[0]).toBe('skip');
  expect(wide).toContain('sidebar');
  expect(wide.indexOf('sidebar')).toBeLessThan(wide.includes('main') ? wide.indexOf('main') : 99);
  await page.setViewportSize({ width: 390, height: 844 });
  const narrow = await tabOrder(page, 8);

  expect(narrow).not.toContain('sidebar');
  expect(narrow.indexOf('menu')).toBeGreaterThan(-1);
  expect(narrow.indexOf('menu')).toBeLessThan(
    narrow.includes('main') ? narrow.indexOf('main') : 99,
  );

  // the rail between lg and xl (#406): an entry shows its name beside the rail, above the sticky header, on hover and
  // on keyboard focus; the label stays the name of the link, and Escape hides it
  await page.setViewportSize({ width: 1100, height: 900 });
  const entry = page.locator('.sidebar nav').getByRole('link', { name: 'Dashboard', exact: true });
  const tip = page.locator('.bx-admin-rail-pop .tip');
  // the name is really seen: beside its entry and inside the window (not clipped by the rail), and the element at its
  // centre is the name itself (not covered by the sticky header or the rail)
  const shown = async (): Promise<boolean> =>
    entry
      .evaluate(link => {
        const name = document.querySelector('.bx-admin-rail-pop .tip');

        if (name === null) return false;
        const box = name.getBoundingClientRect();
        const from = link.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);

        return (
          box.width > 40 &&
          box.left >= from.right &&
          box.right <= window.innerWidth &&
          box.top >= 0 &&
          box.bottom <= window.innerHeight &&
          name.contains(hit)
        );
      })
      .catch(() => false);

  await expect(entry).toHaveAccessibleName('Dashboard');
  await expect(tip).toHaveCount(0);
  // the focused skip link must not cover the entry (the Tab runs above can end on it, depending on how much of the page has loaded)
  await page.locator('bx-skip-link a').focus();
  await entry.hover();
  await expect(tip, 'the name shows on hover').toHaveText('Dashboard');
  await expect
    .poll(shown, { message: 'the name on hover is beside the rail and on top' })
    .toBe(true);
  await expect(entry).toHaveAccessibleName('Dashboard');
  await page.keyboard.press('Escape');
  await expect(tip, 'Escape hides the name').toHaveCount(0);
  await page.mouse.move(700, 600);
  // the logo link of the rail comes first, then the entry
  expect(await tabOrder(page, 3)).toEqual(['skip', 'other', 'sidebar']);
  await expect(entry).toBeFocused();
  await expect(tip, 'the name shows on keyboard focus').toHaveText('Dashboard');
  await expect
    .poll(shown, { message: 'the name on focus is beside the rail and on top' })
    .toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.locator('bx-admin-login h1')).toBeVisible();
  // the admin is closed again: the attempt to reach it without a session leads back to the sign-in
  await page.goto(new URL('contact/requests', REAL_ADMIN).href);
  await expect(page.locator('bx-admin-login h1')).toBeVisible();
});

test('A1 stale-build sign-in reloads once and opens the dashboard (issue 2807)', async ({
  page,
}) => {
  const account = createAdmin('a1-stale');
  const login = new URL('login', REAL_ADMIN);

  login.searchParams.set('lang', FIRST_LOCALE);
  await page.goto(login.href);
  await expect(page.locator('bx-admin-login h1')).toBeVisible();
  await page.waitForLoadState('networkidle');

  let old = true;
  let loads = 0;
  const onRequest = (incoming: Request): void => {
    if (incoming.isNavigationRequest() && incoming.frame() === page.mainFrame()) {
      old = false;
      loads += 1;
    }
  };
  const routeChunks = async (route: Route): Promise<void> => {
    if (old) {
      await route.fulfill({ status: 404 });
      return;
    }
    await route.continue();
  };

  page.on('request', onRequest);
  await page.route(/\/chunk-[\w-]+\.js$/, routeChunks);
  try {
    await withStaleChunks(page, async () => {
      const form = page.locator('bx-admin-login');

      await form.locator('input[type="email"]').fill(account.email);
      await form.locator('input[type="password"]').fill(account.password);
      await form.locator('button[type="submit"]').click();

      await expect(page).toHaveURL(url => url.pathname === new URL(REAL_ADMIN).pathname, {
        timeout: 30_000,
      });
      await expect(page.locator('main h1')).toHaveText(adminText('admin.nav.dashboard'));
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(loads).toBe(1);
    });
  } finally {
    await page.unroute(/\/chunk-[\w-]+\.js$/, routeChunks);
    page.off('request', onRequest);
  }
  remember(...(await page.context().cookies()).map(cookie => cookie.value));
});

test('A2 forgotten password: request, mail link, new password; the new password signs in, the old one does not', {
  tag: '@starter-demo',
}, async ({ page, browser }) => {
  const account = createAdmin('a2');
  const fresh = newPassword();

  await enterFromWebsite(page);
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(page.locator('h1')).toHaveText('Forgot password');

  // an unknown address gets the same answer: no account is revealed
  await page.getByLabel('E-mail address').fill(address('nobody-a2'));
  await page.getByRole('button', { name: 'Send link' }).click();
  await expect(page.getByText('Check your inbox')).toBeVisible();
  await page.reload();
  await page.getByLabel('E-mail address').fill(account.email);
  await page.getByRole('button', { name: 'Send link' }).click();
  await expect(page.getByText('Check your inbox')).toBeVisible();

  const link = await mailLink(account.email, 'reset-password');
  const visited = await monitoredPage(browser);
  const visitorPage = visited.page;

  await visitorPage.goto(link);
  await expect(visitorPage).not.toHaveURL(/token=/);
  await visitorPage.getByLabel('New password').fill(fresh);
  await visitorPage.getByRole('button', { name: 'Save password' }).click();
  await expect(visitorPage.locator('bx-admin-login h1')).toBeVisible();

  // the link is used now: it says so at once, without a form to fill in (#465)
  await visitorPage.goto(link);
  await expect(visitorPage.getByText('Link invalid or expired').first()).toBeVisible();
  await expect(visitorPage.getByLabel('New password')).toHaveCount(0);
  await visited.finish();

  await signIn(page, { email: account.email, password: fresh });
  const old = await request.newContext({ extraHTTPHeaders: { Origin: SITE_ORIGIN } });
  const refused = await old.post(`${API}/api/login`, {
    data: { ...account, ...(await formFields(old, 'login')) },
  });

  expect(refused.status()).toBe(401);
  await old.dispose();
});

test('A3 invitation: the administrator invites, the mail link sets a password, the member signs in with the profile’s rights', async ({
  page,
  request,
  browser,
}) => {
  await requireModules(request, test.info(), ['contact']);
  test.setTimeout(120_000);
  await signIn(page, admin);
  await navigate(page, adminText('admin.nav.users'));
  await page.getByRole('button', { name: adminText('admin.users.invite.action') }).click();
  const dialog = page.getByRole('dialog', { name: adminText('admin.users.invite.title') });

  await dialog.getByLabel(adminText('admin.users.field.email')).fill(member.email);
  await dialog.getByLabel(adminText('admin.users.field.displayName')).fill(member.name);
  await dialog.getByRole('checkbox', { name: member.profile }).check();
  await sendInvitation(page, dialog);
  await searchUsers(page, member.email);
  await expect(card(page, member.name).locator('bx-badge').first()).toHaveText(
    adminText('admin.users.state.pending'),
  );

  const link = await mailLink(member.email, 'invitation');
  const invitedPage = await monitoredPage(browser);
  const invited = invitedPage.page;

  memberPassword = newPassword();
  await invited.goto(link);
  await expect(invited.locator('h1').first()).toHaveText(adminText('auth.link.invite.title'));
  await expect(invited).not.toHaveURL(/token=/);
  await invited.getByLabel(adminText('auth.password.new')).fill(memberPassword);
  await invited.getByRole('button', { name: adminText('auth.link.invite.submit') }).click();
  await expect(invited.locator('bx-admin-login h1')).toBeVisible();

  await submitSignIn(invited, { email: member.email, password: memberPassword });
  await expectNavigation(invited.locator('.sidebar nav'), CONTACT_NAVIGATION);
  await invitedPage.finish();
});

test('A4 mailbox warning opens only unresolved requests and preserves a newer answer', {
  tag: '@starter-demo',
}, async ({ page, request }) => {
  await requireModules(request, test.info(), ['contact']);
  await signIn(page, admin);
  const id = '00000000-0000-4000-9000-000000002617';
  const seenAt = '2031-03-02T12:00:00.123456Z';
  const item = {
    id,
    name: 'Mailbox visitor',
    email: 'visitor@example.invalid',
    subject: 'Mailbox question',
    message: 'Question',
    createdAt: seenAt,
    status: 'read',
    locale: 'en',
    mailLanguage: 'en',
    greeting: 'Hello',
    extra: {},
    replyUpdatedAt: seenAt,
    replyWarning: true,
  };
  let changed = false;
  await page.route('**/api/admin/contact-import-status*', route =>
    route.fulfill({
      json: {
        state: 'recovering',
        importedCount: 1,
        unmatchedCount: 1,
        page: 1,
        pages: 1,
        requestIds: [id],
        lastCheckedAt: seenAt,
      },
    }),
  );
  await page.route('**/api/admin/contact-requests/' + id, async route => {
    if (route.request().method() === 'PATCH') {
      expect(route.request().postDataJSON()).toEqual({ status: 'done', seenAt });
      changed = true;
    }
    await route.fulfill({
      json: changed
        ? { ...item, status: 'done', replyUpdatedAt: '2031-03-02T12:00:00.123457Z' }
        : item,
    });
  });
  await page.route('**/api/admin/contact-requests/' + id + '/conversation*', route =>
    route.fulfill({
      json: {
        page: 1,
        pages: 1,
        total: 1,
        items: [
          {
            id: 'answer',
            kind: 'customerReply',
            message: changed ? 'New answer' : 'Partial answer',
            textState: 'shortened',
            reportedFrom: 'other@example.invalid',
            status: null,
            author: null,
            createdAt: seenAt,
            attachments: [
              {
                name: 'a'.repeat(220) + '.pdf',
                type: 'application/pdf',
                part: '2',
                bytes: 3250586,
              },
            ],
          },
        ],
      },
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(new URL('contact/requests?search=absent', REAL_ADMIN).href);
  const show = page.getByRole('button', { name: 'Show these requests' });
  await show.press('Enter');
  await expect(page).toHaveURL(/answers=unmatched/);
  await page
    .getByRole('link', { name: /Mailbox question/ })
    .first()
    .click();
  await expect(
    page.getByText('Compare the sender in the mailbox before you reply.', { exact: false }),
  ).toBeVisible();
  await expect(page.locator('.attachment-list')).toContainText('about 3 MB');
  await expect(page.locator('.attachment-list a')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Mark as done', exact: true }).first().click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'A newer answer has arrived.' }),
  ).toBeVisible();
  await expect(page.getByText('New answer', { exact: true })).toBeVisible();
});

test('A4 contact requests: a request sent on the website appears in the list, opens, and changes status', {
  tag: '@starter-demo',
}, async ({ page, request }) => {
  await requireModules(request, test.info(), ['contact']);
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const api = await apiSession(admin);
  const previousResponse = await api.get(API + '/api/admin/operator');
  expect(previousResponse.status()).toBe(200);
  const previousOperator = (await previousResponse.json()) as Record<string, unknown>;
  const visitorAddress = visitor('a4');
  const cleanupStatuses: { status: number; expected: number; action: string }[] = [];
  try {
    const saved = await api.put(API + '/api/admin/operator', {
      data: {
        ...OPERATOR_FIXTURE,
        publicEmail: 'a4-contact.'.padEnd(60, 'x') + '@example.org',
        website: 'https://example.org/'.padEnd(160, 'a'),
      },
    });
    expect(saved.status(), await saved.text()).toBe(200);
    const name = `Visitor ${RUN}`;
    const originalMessage = [
      `A question about the offer, sent by the journey ${RUN}.`,
      'Reference: ' + 'unbroken'.repeat(30),
      ...Array.from(
        { length: 12 },
        (_, index) =>
          `Detail ${index + 1}: please retain this information in our enquiry and your reply.`,
      ),
    ].join('\n\n');

    await gotoHydrated(page, '/en');
    await page.getByRole('banner').getByRole('link', { name: 'Contact' }).click();
    await expect(page).toHaveURL(/\/en\/contact$/);
    const contactForm = page.locator('bx-contact-form form');
    await contactForm.getByLabel('Name').fill(name);
    await contactForm.getByLabel('E-mail address').fill(visitorAddress);
    await contactForm.getByLabel('Message').fill(originalMessage);
    await expect(contactForm.locator('input[name="consent"]')).toHaveCount(0);
    await expect(contactForm.locator('.privacy-notice a')).toHaveAttribute('href', '/en/privacy');
    await contactForm.getByRole('button', { name: 'Send message' }).click();
    await expect(page).toHaveURL(/\/en\/contact\/thanks$/, { timeout: 15_000 });

    await signIn(page, admin);
    await navigateIn(page, 'Contact', 'Contact requests');
    await expect(page.getByRole('tab', { name: /^Open/ })).toHaveAttribute('aria-selected', 'true');
    const newTab = page.getByRole('tab', { name: /^New \(\d+\)$/ });
    await newTab.click();
    await expect(newTab).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(
      url => url.pathname === new URL('contact/requests', REAL_ADMIN).pathname,
    );
    expect([...new URL(page.url()).searchParams].sort()).toEqual(
      [
        ['status', 'new'],
        ['page', '1'],
        ['size', '20'],
      ].sort(),
    );
    const row = page.locator('tbody tr', { hasText: name });
    await expect(row.locator('th[scope="row"]')).toHaveClass(/emphasized/);
    await expect(row.locator('bx-badge')).toHaveText('New');
    const inboxGet = (limit: number): Promise<Response> =>
      page.waitForResponse(response => {
        const url = new URL(response.url());
        return (
          response.request().method() === 'GET' &&
          url.pathname === '/api/admin/contact-requests' &&
          url.searchParams.get('limit') === String(limit) &&
          url.searchParams.get('page') === '1' &&
          url.searchParams.get('status') === 'new'
        );
      });
    const expectContext = async (size: string): Promise<void> => {
      await expect
        .poll(() => Object.fromEntries(new URL(page.url()).searchParams))
        .toEqual({
          status: 'new',
          page: '1',
          size,
        });
    };
    const resized = inboxGet(50);
    await page.locator('bx-pagination').getByLabel('Items per page').selectOption('50');
    expect((await resized).status()).toBe(200);
    await expectContext('50');
    const previousSize = inboxGet(20);
    await page.goBack();
    expect((await previousSize).status()).toBe(200);
    await expectContext('20');
    const nextSize = inboxGet(50);
    await page.goForward();
    expect((await nextSize).status()).toBe(200);
    await expectContext('50');
    const reloadedSize = inboxGet(50);
    await page.reload();
    expect((await reloadedSize).status()).toBe(200);
    await expectContext('50');
    await expect(row).toBeVisible();
    await page.getByRole('tab', { name: /^Open/ }).click();
    const conversation = page.waitForResponse(response => {
      const url = new URL(response.url());
      return response.request().method() === 'GET' && url.pathname.endsWith('/conversation');
    });
    await row.locator('th a').click();
    const history = await conversation;
    expect(history.status()).toBe(200);
    // The newest entries; older ones are asked for by the entry they stand before (issue 3012).
    expect(Object.fromEntries(new URL(history.url()).searchParams)).toEqual({ limit: '20' });
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      status: 'open',
      page: '1',
      size: '50',
    });
    await page.getByRole('link', { name: 'Back to contact requests', exact: true }).click();
    await expect(row).toBeVisible();
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      status: 'open',
      page: '1',
      size: '50',
    });
    await row.locator('th a').click();
    await expect(page.locator('main h1')).not.toHaveText('Detail');
    const badge = page.locator('.page-header bx-badge');
    await expect(badge).toHaveText('Needs reply');
    const detailUrl = page.url();
    await page.getByRole('button', { name: 'Mark as done', exact: true }).click();
    await expect(page).toHaveURL(
      url => url.pathname === new URL('contact/requests', REAL_ADMIN).pathname,
    );
    expect([...new URL(page.url()).searchParams].sort()).toEqual(
      [
        ['status', 'open'],
        ['page', '1'],
        ['size', '50'],
      ].sort(),
    );
    expect(sql('SELECT status FROM contact_request ORDER BY created_at DESC LIMIT 1')[0]).toEqual({
      status: 'done',
    });
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(row).toBeVisible();
    await row.locator('th a').click();
    await expect(badge).toHaveText('Needs reply');

    // The real admin CSP and sandbox must retain typed line breaks and place the original quote below the answer.
    const documentResponse = await page.request.get(page.url());
    expectAdminCsp(documentResponse.headers()['content-security-policy'] ?? '', 'reply composer');
    const composer = page.locator('.composer');
    const field = composer.locator('.reply-editor textarea');
    await expect(field).toBeVisible();
    expect(await field.inputValue()).toContain(name);
    expect(await field.inputValue()).not.toContain('> Detail 12:');
    const answer = `Hello ${name},\nHere is the operator's edited answer.\n\nA second paragraph.`;
    await field.fill(answer);
    await composer.getByRole('button', { name: 'Preview', exact: true }).click();
    const frame = composer.locator('iframe[data-testid="email-frame"]');
    await expect(frame).toHaveAttribute('sandbox', '');
    const content = composer
      .frameLocator('iframe[data-testid="email-frame"]')
      .locator('.mail-content');
    await expect(content).toHaveCSS('font-family', /Arial/);
    await expect(content).toHaveCSS('padding-top', '16px');
    await expect(content.locator('p').first()).toHaveCSS('white-space', 'pre-wrap');
    await expect(content.locator('p').first()).toHaveText(answer);
    await expect(content.locator('blockquote')).toContainText('Detail 12:');
    await expect(content.locator('p').nth(1)).toContainText(`, ${name} wrote:`);
    const text = composer.locator('[data-testid="email-text"]');
    await expect(text).toContainText(answer);
    const plainText = await text.innerText();
    expect(plainText.indexOf(answer)).toBeLessThan(plainText.indexOf('> A question'));
    expect(plainText).toContain(`, ${name} wrote:\n> A question`);
    expect(plainText).toContain('\n\n');
    await field.fill(answer + '\nAn edit.');
    await expect(composer).toContainText('The preview is out of date.');
    await field.fill(answer);
    const sent = page.waitForResponse(
      response => response.url().endsWith('/replies') && response.request().method() === 'POST',
    );
    await composer.getByRole('button', { name: 'Send reply', exact: true }).click();
    const sentResponse = await sent;
    expect(sentResponse.status()).toBe(202);
    const savedReply = (await sentResponse.json()) as { id: string };
    const replyEntry = page.locator(`[data-entry-id="reply:${savedReply.id}"]`);
    await expect(replyEntry).toBeFocused();
    await expect(replyEntry.locator('.message').first()).toContainText(answer);
    await expect(replyEntry.locator('.message').first()).toContainText(`, ${name} wrote:`);
    await expect(replyEntry.locator('bx-badge')).toContainText(/Sending|Sent/);
    await page.reload();
    await expect(page.locator('.thread > li:first-child .message')).toHaveText(originalMessage);
    await expect(replyEntry).toContainText(answer);
    await expect(composer).toBeVisible();
    await page.goto(REAL_ADMIN);
    await page.goto(detailUrl);
    await expect(page.locator('.thread > li:first-child .message')).toHaveText(originalMessage);
    // The request and its conversation load independently; measure only once the saved reply is present.
    await expect(replyEntry.locator('.message').first()).toContainText(answer);
    await expect(page.locator('.conversation')).toHaveAttribute('aria-busy', 'false');
    const details = page.locator('.details');
    await expect(details).toHaveCSS('position', 'sticky');
    await expect(details).toHaveCSS('overflow-y', 'auto');
    await expect(details).toHaveCSS('overscroll-behavior-y', 'contain');
    await expect(details).not.toHaveAttribute('tabindex');
    const conversationBox = await page.locator('.conversation').boundingBox();
    const detailsBox = await page.locator('.details').boundingBox();
    const composerBox = await composer.boundingBox();
    const editorBox = await page.locator('.reply-editor').boundingBox();
    const previewBox = await page.locator('.reply-preview').boundingBox();
    if (!conversationBox || !detailsBox || !composerBox || !editorBox || !previewBox)
      throw new Error('Request sections are missing');
    expect(conversationBox.x + conversationBox.width).toBeLessThanOrEqual(detailsBox.x);
    expect(composerBox.y).toBeGreaterThanOrEqual(conversationBox.y + conversationBox.height);
    const mainGap = await page
      .locator('.request-main')
      .evaluate(element => Number.parseFloat(getComputedStyle(element).rowGap));
    const { widestChild } = await page.locator('.conversation').evaluate(measureReflow);
    expect(
      composerBox.y - conversationBox.y - conversationBox.height,
      `A4 composer gap; widest conversation child: ${JSON.stringify(widestChild)}`,
    ).toBeCloseTo(mainGap, 0);
    expect(composerBox.x).toBe(conversationBox.x);
    expect(composerBox.width).toBe(conversationBox.width);
    expect(previewBox.y).toBeGreaterThanOrEqual(editorBox.y + editorBox.height);
    expect(previewBox.x).toBe(editorBox.x);
    await page.setViewportSize({ width: 1440, height: 600 });
    await details.evaluate(element => scrollTo(0, scrollY + element.getBoundingClientRect().top));
    expect(
      await details.evaluate(element => {
        const style = getComputedStyle(element);
        const header = element.closest('.layout')?.querySelector('.header');
        if (!header) throw new Error('The admin header is missing.');
        const token = style.getPropertyValue('--bx-layout-sticky-gap').trim();
        const gap =
          Number.parseFloat(token) *
          (token.endsWith('rem')
            ? Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
            : 1);
        const available = innerHeight - header.getBoundingClientRect().height - 2 * gap;
        return element.getBoundingClientRect().height - available;
      }),
      'Contact details fit the available window height',
    ).toBeLessThanOrEqual(1);
    const controls = details.locator('button:enabled:visible, select:enabled:visible');
    expect(await controls.count()).toBeGreaterThan(0);
    await controls.last().focus();
    await expect(controls.last()).toBeFocused();
    const insidePanel = (element: Element): boolean => {
      const panel = element.closest('.details');
      if (!panel) throw new Error('The Contact details panel is missing.');
      const box = element.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      return box.top >= bounds.top - 1 && box.bottom <= Math.min(bounds.bottom, innerHeight) + 1;
    };
    await expect
      .poll(() => controls.last().evaluate(insidePanel), {
        message: 'Focus reveals the final control',
      })
      .toBe(true);
    await details.evaluate(element => {
      element.scrollTop = element.scrollHeight;
    });
    await expect
      .poll(() => details.locator('.fact').last().evaluate(insidePanel), {
        message: 'Inner scrolling reveals the final metadata row',
      })
      .toBe(true);
    // The original long token and the operator's values also fit with enlarged text.
    await page.setViewportSize({ width: 320, height: 900 });
    await page.evaluate(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('html{font-size:200% !important}');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    });
    const narrow = await page.locator('.conversation').evaluate(measureReflow);
    expect(narrow.deepest, JSON.stringify(narrow)).toBeNull();
    const narrowConversation = await page.locator('.conversation').boundingBox();
    const narrowComposer = await composer.boundingBox();
    if (!narrowConversation || !narrowComposer)
      throw new Error('Narrow request sections are missing');
    const narrowGap = await page
      .locator('.request-main')
      .evaluate(element => Number.parseFloat(getComputedStyle(element).rowGap));
    expect(
      narrowComposer.y - narrowConversation.y - narrowConversation.height,
      `A4 narrow composer gap; widest conversation child: ${JSON.stringify(narrow.widestChild)}`,
    ).toBeCloseTo(narrowGap, 0);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.reload();
    await page.getByRole('button', { name: 'More actions for this request', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Move to trash', exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Move to trash', exact: true })
      .click();
    await expect(page.locator('bx-admin-contact-detail bx-alert')).toContainText('read-only');
    await expect(page.locator('.composer')).toHaveCount(0);
    await page.getByRole('button', { name: 'More actions for this request', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Restore', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.locator('.composer')).toBeVisible();
    await expect(replyEntry.locator('.message').first()).toContainText(answer);
    const stored = sql('SELECT id FROM contact_request WHERE email = ?', visitorAddress)[0];
    if (!stored) throw new Error('The contact request is missing.');
    const requestId = String(stored['id']);
    const requestPath = API + '/api/admin/contact-requests/' + requestId;
    const spammed = await api.post(requestPath + '/spam', { data: {} });
    expect(spammed.status(), await spammed.text()).toBe(200);
    const trashedSpam = await api.post(requestPath + '/trash', { data: {} });
    expect(trashedSpam.status(), await trashedSpam.text()).toBe(200);
    // An old Spam request gets a fresh thirty days when staff restore it.
    sql(
      "UPDATE contact_request SET created_at = datetime('now', '-31 days') WHERE id = ?",
      requestId,
    );
    await page.reload();
    await page.getByRole('button', { name: 'More actions for this request', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Restore', exact: true }).click();
    const restoreSpam = page.getByRole('dialog');
    await expect(restoreSpam).toContainText(
      'Restored Spam requests stay out of the trash for 30 days from the restore, then move to the trash again. Only the operator deletes them permanently.',
    );
    await restoreSpam.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(restoreSpam).toHaveCount(0);
    expect(
      sql('SELECT status, prior_status, restored_at FROM contact_request WHERE id = ?', requestId),
    ).toEqual([{ status: 'spam', prior_status: null, restored_at: expect.any(String) }]);
    await expect(replyEntry.locator('.message').first()).toContainText(answer);
  } finally {
    try {
      await page.goto('about:blank');
      // Move our request to Trash before permanent cleanup, including after an interrupted flow.
      for (const row of sql(
        'SELECT id, status FROM contact_request WHERE email = ?',
        visitorAddress,
      )) {
        const requestPath = API + '/api/admin/contact-requests/' + String(row['id']);
        if (row['status'] !== 'trash') {
          const trashed = await api.post(requestPath + '/trash', { data: {} });
          cleanupStatuses.push({
            status: trashed.status(),
            expected: 200,
            action: 'A4 fixture trash',
          });
        }
        // R-95-38 requires a JSON content type even for a bodyless DELETE; apiSession supplies Origin.
        const removed = await api.delete(API + '/api/admin/contact-requests/' + String(row['id']), {
          headers: { 'Content-Type': 'application/json' },
        });
        cleanupStatuses.push({
          status: removed.status(),
          expected: 204,
          action: 'A4 fixture purge',
        });
      }
    } finally {
      try {
        const restored = await api.put(API + '/api/admin/operator', { data: previousOperator });
        cleanupStatuses.push({
          status: restored.status(),
          expected: 200,
          action: 'A4 operator restore',
        });
      } finally {
        await api.dispose();
      }
    }
  }
  for (const cleanup of cleanupStatuses)
    expect(cleanup.status, cleanup.action).toBe(cleanup.expected);
});

/**
 * The Save button is not covered by a toast (#462): the hit test at its centre lands on the button, and no toast box
 * overlaps it (the toasts let clicks through since #455, so the hit test alone would miss a toast drawn over it).
 * Sample the one expected visible toast and Save together so a closing/replaced toast cannot invalidate the geometry.
 */
async function expectUncovered(save: Locator, toast: Locator): Promise<void> {
  await expect(toast).toBeVisible();
  const button = await save.elementHandle();
  const viewport = save.page().viewportSize();

  expect(button).not.toBeNull();
  expect(viewport).not.toBeNull();
  if (button === null || viewport === null) return;
  const sample = await toast.evaluate((element, saveButton) => {
    const box = element.getBoundingClientRect();
    const saveBox = saveButton.getBoundingClientRect();
    const target = document.elementFromPoint(
      saveBox.x + saveBox.width / 2,
      saveBox.y + saveBox.height / 2,
    );

    return {
      visible:
        box.width > 0 && box.height > 0 && getComputedStyle(element).visibility === 'visible',
      hit: target !== null && saveButton.contains(target),
      bottom: box.y + box.height,
      top: box.y,
      right: box.x + box.width,
      saveTop: saveBox.y,
    };
  }, button);

  expect(sample.visible, 'the expected save toast is visible when measured').toBe(true);
  expect(sample.hit, 'the hit test at the centre of Save lands on the button').toBe(true);
  expect(sample.bottom, 'a toast ends above the Save button').toBeLessThanOrEqual(sample.saveTop);
  expect(sample.top, 'a toast lies inside the viewport').toBeGreaterThanOrEqual(0);
  expect(sample.right).toBeLessThanOrEqual(viewport.width);
}

// A12 (#361): one theme contract. Each typeface preset is saved in the admin; after a reload the website (its server
// HTML, so no flash, and the page in the browser) and the admin show the preset's font per font role, and the colour
// seed of A6 still arrives. The project typeface is restored last.
const FONT_ROLES = ['heading', 'body', 'mono'] as const;
type FontToken = { family: string } | { use: string };
const FONT_TOKENS = (
  JSON.parse(readFileSync(join(ROOT, 'design', 'tokens.json'), 'utf8')) as {
    font: Record<string, FontToken>;
  }
).font;
/** The family a font role of design/tokens.json names (the project typeface: a build-out may choose its own). */
const tokenFamily = (role: string): string => {
  const token = FONT_TOKENS[role];

  if (!token) {
    throw new Error(`design/tokens.json has no font.${role}`);
  }

  return 'family' in token ? token.family : tokenFamily(token.use);
};
const PRESET_FAMILIES = {
  serif: { heading: 'Georgia', body: 'Georgia', mono: 'JetBrains Mono Variable' },
  system: { heading: 'system-ui', body: 'system-ui', mono: 'JetBrains Mono Variable' },
  '': { heading: tokenFamily('heading'), body: tokenFamily('body'), mono: tokenFamily('mono') },
} as const;

/** The first computed family per font role (a probe styled with `var(--bx-font-<role>)`), of <body>, and the primary. */
const appearance = (target: Page) =>
  target.evaluate(roles => {
    const first = (element: Element): string =>
      (getComputedStyle(element).fontFamily.split(',')[0] ?? '').replaceAll('"', '').trim();
    const probe = (role: string): string => {
      const element = document.createElement('span');

      // a CSSOM property, not a style attribute: the admin's CSP allows it
      element.style.fontFamily = `var(--bx-font-${role})`;
      document.body.append(element);
      const family = first(element);

      element.remove();

      return family;
    };

    return {
      fonts: Object.fromEntries(roles.map(role => [role, probe(role)])),
      page: first(document.body),
      primary: getComputedStyle(document.documentElement).getPropertyValue('--bx-primary').trim(),
    };
  }, FONT_ROLES);

test('A5/A6/A12/A13 operator, settings, typefaces and language share one sign-in', {
  tag: '@starter-demo',
}, async ({ page, browser }) => {
  // A13 starts at the website and proves the language hand-off during sign-in; the same session then edits the site.
  test.setTimeout(750_000);
  const previousIdentity = sql(
    'SELECT theme_primary, theme_secondary, theme_tertiary, font_preset, default_locale, locales FROM settings',
  )[0];
  if (!previousIdentity) throw new Error('The settings fixture is missing.');
  try {
    // A13 (#423): one language for website and admin. The website hands its language to the admin with every way in, the
    // admin hands its own back with "View website"; a language fixed in the own profile wins over the website.
    await test.step('A13 one language:', async () => {
      resetLimits();
      const account = admin;
      const adminLang = page.locator('html');
      const userMenu = page.locator('bx-menu-button.user');
      const accountEntry = page.getByRole('banner').locator('bx-account-entry');

      await joinApps(page);

      // the website in German: its sign-in link opens the admin in German, and it stays German after the sign-in
      await gotoHydrated(page, '/de');
      await expect(page.locator('a.action[href="/admin/login?lang=de"]').first()).toBeVisible();
      const customers = (await requireModules(page.request, test.info(), [], API)).includes(
        'customers',
      );
      const entry = accountEntry.locator('a.sign-in');
      await expect(entry).toHaveAttribute(
        'href',
        customers ? '/de/konto/anmelden' : '/admin/login?lang=de',
      );
      await entry.click();
      if (customers)
        await page.locator('bx-customer-sign-in a[href="/admin/login?lang=de"]').click();
      await expect(page.locator('bx-admin-login h1')).toBeVisible();
      await expect(adminLang).toHaveAttribute('lang', 'de');
      await submitSignIn(page, account);
      await expect(adminLang).toHaveAttribute('lang', 'de');
      expect(new URL(page.url()).search).toBe('');

      // switched to French in the admin: "View website" opens the French website
      await userMenu.locator(':scope > button.trigger').click();
      await userMenu.locator('bx-admin-language-menu button.trigger').click();
      await page.getByRole('menuitemradio', { name: 'Français' }).click();
      await expect(adminLang).toHaveAttribute('lang', 'fr');
      await userMenu.locator(':scope > button.trigger').click();
      await expect(userMenu.locator('a.website')).toHaveAttribute('href', '/fr');
      await expect(userMenu.locator('a.website')).toHaveAttribute('target', '_blank');
      const website = await clickIntoNewTab(page, userMenu.locator('a.website'));
      await expect(website).toHaveURL(`${SITE_ORIGIN}/fr`);
      await expect(website.locator('html')).toHaveAttribute('lang', 'fr');
      const websiteUrl = website.url();
      await website.close();
      await page.goto(websiteUrl);
      await expect(page).toHaveURL(`${SITE_ORIGIN}/fr`);
      await expect(adminLang).toHaveAttribute('lang', 'fr');

      // switched to Italian on the website: its administration entry opens the admin in Italian
      await siteLanguageLink(page, 'it').click();
      await expect(page).toHaveURL(`${SITE_ORIGIN}/it`);
      await accountEntry.locator('button.trigger:visible').click();
      await expect(accountEntry.locator('a[href^="/admin/?lang="]')).toHaveAttribute(
        'href',
        '/admin/?lang=it',
      );
      await expect(accountEntry.locator('a[href^="/admin/?lang="]')).toHaveAttribute(
        'target',
        '_blank',
      );
      const adminTab = await clickIntoNewTab(
        page,
        accountEntry.locator('a[href^="/admin/?lang="]'),
      );
      await expect(adminTab.locator('main h1')).not.toBeEmpty();
      await expect(adminTab.locator('html')).toHaveAttribute('lang', 'it');
      const adminUrl = adminTab.url();
      await adminTab.close();
      await page.goto(adminUrl);
      await expect(page.locator('main h1')).not.toBeEmpty();
      await expect(adminLang).toHaveAttribute('lang', 'it');

      // an unsupported language in the link keeps the language the admin had
      await page.goto(`${REAL_ADMIN}?lang=sv`);
      await expect(page.locator('main h1')).not.toBeEmpty();
      await expect(adminLang).toHaveAttribute('lang', 'it');

      // fixed to German in the profile: the Dutch website no longer changes the admin
      await page.goto(new URL('profile', REAL_ADMIN).href);
      await page.locator('.change-language button').click();
      await page.locator('bx-admin-profile select').selectOption('de');
      await page.locator('bx-profile-save-bar bx-button:last-child button').click();
      await expect(adminLang).toHaveAttribute('lang', 'de');
      await gotoHydrated(page, '/nl');
      await accountEntry.locator('button.trigger:visible').click();
      const dutchEntry = await clickIntoNewTab(
        page,
        accountEntry.locator('a[href^="/admin/?lang="]'),
      );
      await expect(dutchEntry.locator('main h1')).not.toBeEmpty();
      await expect(dutchEntry.locator('html')).toHaveAttribute('lang', 'de');
      const dutchUrl = dutchEntry.url();
      await dutchEntry.close();
      await page.goto(dutchUrl);
      await expect(page.locator('main h1')).not.toBeEmpty();
      await expect(adminLang).toHaveAttribute('lang', 'de');

      // handed back to the website in the profile: the next way in from the Dutch website brings Dutch
      await page.goto(new URL('profile', REAL_ADMIN).href);
      await page.locator('.change-language button').click();
      await page.locator('bx-admin-profile select').selectOption('website');
      await page.locator('bx-profile-save-bar bx-button:last-child button').click();
      await expect(page.locator('.bx-save-snackbar')).not.toBeEmpty();
      await gotoHydrated(page, '/nl');
      await accountEntry.locator('button.trigger:visible').click();
      await accountEntry.locator('a[href="/admin/profile?lang=nl"]').click();
      await expect(page).toHaveURL(new URL('profile', REAL_ADMIN).href);
      await expect(adminLang).toHaveAttribute('lang', 'nl');
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${REAL_ADMIN}?lang=en`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await test.step('A5 operator data:', async () => {
      resetLimits();
      const city = `Flowtown${RUN}`;
      const hidden = (field: string): string => `canary-${field}-${RUN}@internal.invalid`;
      const canaries = [
        'contact',
        'system',
        'moderation',
        'from',
        'bounce',
        'reply',
        'dpo',
        'owner',
      ].map(hidden);
      const register = `canary-register-${RUN}`;
      const developerEmail = 'canary-agency@example.org';
      const developerPhone = '+49 221 5550199';
      const developerDigits = developerPhone.replace(/\D/g, '');
      const api = await apiSession(admin);
      const current = (await (await api.get(`${API}/api/admin/operator`)).json()) as Record<
        string,
        unknown
      >;
      try {
        const put = await api.put(`${API}/api/admin/operator`, {
          data: {
            ...current,
            legalForm: 'gbr',
            owner: { name: 'Canary Owner', email: hidden('owner'), phone: '+49 221 4710999' },
            contactPerson: { sameAs: 'owner' },
            contactRecipients: [hidden('contact')],
            systemRecipients: [hidden('system')],
            moderationRecipients: [hidden('moderation')],
            fromAddress: hidden('from'),
            bounceAddress: hidden('bounce'),
            publicReplyAddress: hidden('reply'),
            dpoEmail: hidden('dpo'),
            registerCourt: register,
            registerNumber: register,
            developerCompany: 'Fixture Agency',
            developerUrl: 'https://agency.example.org',
            developerEmail,
            developerPhone,
          },
        });

        expect(put.status(), await put.text()).toBe(200);

        await navigateIn(page, 'Settings', 'Website');
        const save = page
          .locator('bx-admin-operator')
          .getByRole('button', { name: 'Save', exact: true });
        const saved = page
          .locator('.bx-save-snackbar')
          .filter({ hasText: 'operator details were' });

        // Two saves in a row at each width: the snackbar is replaced above the sticky action bar, so the
        // second click reaches the Save button at once and nothing lies over it; the last save leaves the city to check
        for (const [width, height] of [
          [1440, 1000],
          [1024, 768],
          [390, 844],
        ] as const) {
          await page.setViewportSize({ width, height });
          await page
            .locator('section[aria-labelledby="operator-address"]')
            .getByRole('textbox', { name: 'City', exact: true })
            .fill(`Draftville${RUN}${width}`);
          await save.click();
          await expect(saved).toHaveCount(1);
          await expectUncovered(save, saved);
          const box = await saved.boundingBox();

          expect(box).not.toBeNull();
          if (box !== null) {
            expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThanOrEqual(2);
            // the same offset as on a page without an action bar (styleguide-interaction.spec.ts), before and after scrolling
            // (polled: the snackbar slides in)
            const gap = async (): Promise<number> => {
              const now = await saved.boundingBox();

              return now === null ? -1 : Math.round(height - (now.y + now.height));
            };

            await expect.poll(gap).toBe(96);
            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
            await expect.poll(gap).toBe(96);
          }
          const previousToast = await saved.elementHandle();

          expect(previousToast).not.toBeNull();
          await page
            .locator('section[aria-labelledby="operator-address"]')
            .getByRole('textbox', { name: 'City', exact: true })
            .fill(city);
          await save.click({ timeout: 2_000 });
          await expect(
            page.locator('bx-admin-operator').getByText('No changes', { exact: true }),
          ).toBeVisible();
          if (previousToast !== null) {
            // The previous confirmation can still match while the second save's snackbar is queued (#712).
            await expect
              .poll(() => previousToast.evaluate(element => element.isConnected))
              .toBe(false);
            await previousToast.dispose();
          }
          await expect(saved).toHaveCount(1);
          await expectUncovered(save, saved);

          if (width !== 390) {
            await saved.getByRole('button', { name: 'Dismiss message' }).click();
            await expect(saved).toHaveCount(0);
          }
        }

        await expect(saved).toHaveCount(0, { timeout: 7_000 });

        const site = await request.newContext({ baseURL: SITE_ORIGIN });

        for (const path of ['/en', '/de', '/en/legal-notice', '/de/impressum', '/en/privacy']) {
          // the public operator may be cached for 60 s (GET /api/operator): ask until this very response shows the saved
          // city, then scan that response
          let html = '';

          await expect
            .poll(
              async () => {
                html = await (await site.get(path)).text();

                return html.includes(city);
              },
              { timeout: 90_000, intervals: [2_000], message: `${path} shows the saved city` },
            )
            .toBe(true);

          expect(html).toContain('ng-state');
          const transferState = /<script\b[^>]*id="[^"]*ng-state"[^>]*>([\s\S]*?)<\/script>/.exec(
            html,
          )?.[1];
          expect(transferState, `${path} contains transfer state`).toBeDefined();
          for (const [channel, content] of [
            ['HTML', html],
            ['ng-state', transferState ?? ''],
          ] as const) {
            expect(content, `${path} ${channel} leaks developer e-mail`).not.toContain(
              developerEmail,
            );
            expect(content, `${path} ${channel} leaks developer phone`).not.toContain(
              developerPhone,
            );
            expect(
              content.replace(/\D/g, ''),
              `${path} ${channel} leaks developer phone digits`,
            ).not.toContain(developerDigits);
          }
          expect(html).toMatch(/rel="nofollow noopener"[^>]*>[\s\S]*?Fixture Agency/);
          if (path === '/de/impressum' || path === '/en/legal-notice') {
            expect(html).toContain('bx-developer-imprint');
            expect(html).toContain(
              path === '/de/impressum'
                ? 'Website-Entwicklung und Agentur'
                : 'Website development and agency',
            );
          } else {
            expect(html).not.toContain('<bx-developer-imprint');
          }

          if (path === '/de/impressum') {
            // the legal form by name, and no row for the register data a GbR does not publish (#250, #453)
            expect(html).toContain('Gesellschaft bürgerlichen Rechts (GbR)');
            expect(html).not.toContain('Registernummer');
          }
          for (const canary of [...canaries, register]) {
            const reversed = [...canary].reverse().join('');

            for (const variant of [canary, reversed, btoa(canary), btoa(reversed)]) {
              expect(html.includes(variant), `${path} leaks ${canary}`).toBe(false);
            }
          }
        }
        await site.dispose();
        const hydratedSite = await browser.newPage();
        try {
          for (const path of ['/en/legal-notice', '/de/impressum']) {
            await gotoHydrated(hydratedSite, path);
            const developer = hydratedSite.locator('bx-developer-imprint');
            await expect(developer.locator(`a[href="mailto:${developerEmail}"]`)).toHaveText(
              developerEmail,
            );
            await expect(developer.locator(`a[href="tel:+${developerDigits}"]`)).toHaveText(
              developerPhone,
            );
          }
        } finally {
          await hydratedSite.close();
        }
      } finally {
        try {
          const restored = await api.put(API + '/api/admin/operator', { data: current });
          expect(restored.status(), await restored.text()).toBe(200);
        } finally {
          await api.dispose();
        }
      }
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await test.step('A6 settings:', async () => {
      resetLimits();
      const primary = (target: Page): Promise<string> =>
        target.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--bx-primary').trim(),
        );
      const before = await browser.newPage();

      await before.goto('/en');
      const siteBefore = await primary(before);

      await before.close();
      await navigateIn(page, 'Settings', 'Design');
      await page.getByRole('textbox', { name: 'Primary colour', exact: true }).fill('#9d174d');
      await expect(page.locator('.contrasts li').first()).toContainText(
        'Primary colour on the page: contrast',
      );
      await saveSettings(page);

      // GET /api/site is revalidated on every request (#510), so the next page load shows the new colour; the poll only
      // allows for a slow render
      const visitorPage = await (await browser.newContext()).newPage();

      await expect
        .poll(
          async () => {
            await visitorPage.goto('/en');

            return primary(visitorPage);
          },
          { timeout: 90_000, intervals: [3_000] },
        )
        .not.toBe(siteBefore);
      await visitorPage.close();
    });
    await test.step('A12 theme:', async () => {
      resetLimits();
      await navigateIn(page, 'Settings', 'Design');
      await expect(page.getByRole('textbox', { name: 'Primary colour', exact: true })).toHaveValue(
        '#9d174d',
      );
      const visitor = await (await browser.newContext()).newPage();

      await visitor.goto('/en');
      // the colour seed of A6, which A6 proved differs from the token file; website and admin resolve it alike
      const seeded = (await appearance(visitor)).primary;

      for (const [preset, families] of Object.entries(PRESET_FAMILIES)) {
        await page.getByLabel('Typeface', { exact: true }).selectOption(preset);
        await saveSettings(page);

        // the server HTML already carries the fonts of a preset, so the first paint has them (no flash on reload)
        await expect
          .poll(
            async () => {
              const html = await (await visitor.request.get('/en')).text();

              return /html\[data-theme\]\{--bx-font-heading:([^,;]+)/.exec(html)?.[1] ?? '';
            },
            { timeout: 60_000, intervals: [2_000] },
          )
          .toBe(preset === '' ? '' : families.heading);
        await visitor.reload();
        expect(await appearance(visitor), `website with "${preset}"`).toEqual({
          fonts: families,
          page: families.body,
          primary: seeded,
        });
        await expect(visitor.locator('h1').first()).toHaveCSS(
          'font-family',
          new RegExp(`^"?${families.heading}`),
        );

        await page.reload();
        await expect(page.getByLabel('Typeface', { exact: true })).toHaveValue(preset);
        await expect
          .poll(() => appearance(page), { message: `admin with "${preset}"`, timeout: 10_000 })
          .toEqual({ fonts: families, page: families.body, primary: seeded });
      }
      await visitor.close();
    });
  } finally {
    // Restore the original theme after both design steps.
    restore('settings', previousIdentity);
  }
});

// A11 (#510): the terms exist on the website only while the administrator has switched them on. Every change takes
// effect on the visitor's next page load, without waiting for a cache.
test('A11 terms: switched on in the admin they appear in the footer and render, switched off they answer 404, an open tab follows after a reload', {
  tag: '@starter-demo',
}, async ({ page, browser }) => {
  test.setTimeout(150_000);
  sql('UPDATE settings SET legal_terms = 0');
  const visitorPage = await (await browser.newContext()).newPage();
  const footerTerms = visitorPage.locator('footer a[href="/en/terms"]');
  const switchTerms = async (on: boolean): Promise<void> => {
    await navigateIn(page, 'Settings', 'Legal and privacy');
    const terms = page.getByRole('checkbox', { name: 'Show terms and conditions' });

    await expect(terms).toBeEnabled();
    await terms.setChecked(on);
    await saveSettings(page);
  };

  await visitorPage.goto('/en');
  await expect(visitorPage.locator('footer a[href="/en/privacy"]')).toBeVisible();
  await expect(footerTerms).toHaveCount(0);

  await signIn(page, admin);
  await switchTerms(true);

  // the stakeholder's path (#423): the website tab that was open before the switch shows the link after a reload
  await visitorPage.reload();
  await expect(footerTerms).toBeVisible();
  await visitorPage.goto('/en');
  await footerTerms.click();
  await expect(visitorPage).toHaveURL(/\/en\/terms$/);
  await expect(
    visitorPage.getByRole('heading', { level: 1, name: 'Terms and conditions' }),
  ).toBeVisible();
  expect((await visitorPage.request.get('/de/agb')).status()).toBe(200);

  // switched off while the home page is open: the open tab drops the link with its reload
  await visitorPage.goto('/en');
  await expect(footerTerms).toBeVisible();
  await switchTerms(false);
  await visitorPage.reload();
  await expect(visitorPage.locator('footer a[href="/en/privacy"]')).toBeVisible();
  await expect(footerTerms).toHaveCount(0);

  const gone = await visitorPage.goto('/en/terms');

  expect(gone?.status()).toBe(404);
  await expect(
    visitorPage.getByRole('heading', { level: 1, name: 'Page not found' }),
  ).toBeVisible();
  await expect(visitorPage.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await expect(visitorPage.locator('meta[name="description"]')).toHaveCount(1);
  await expect(visitorPage.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    publicTranslation('en', 'error.notFound.description'),
  );
  await expect(visitorPage.locator('link[rel="canonical"], link[rel="alternate"]')).toHaveCount(0);
  await expect(footerTerms).toHaveCount(0);
  expect((await visitorPage.request.get('/de/agb')).status()).toBe(404);
  await visitorPage.close();
});

test('A1 remembered sign-in: restart, password confirmation and device revocation', async ({
  page,
  browser,
}) => {
  const account = createAdmin('remembered-device');
  const target = createAdmin('remembered-target');
  await enterFromWebsite(page);
  const checkbox = page.getByRole('checkbox', {
    name: adminText('auth.devices.remember'),
    exact: true,
  });
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  await submitSignIn(page, account);
  const saved = (await page.context().cookies()).filter(
    cookie => cookie.name === '__Host-bx_remember',
  );
  expect(saved.length).toBe(1);
  remember(...saved.map(cookie => cookie.value));
  expect(
    saved.every(cookie => cookie.secure && cookie.httpOnly && cookie.sameSite === 'Strict'),
  ).toBe(true);
  // the dashboard still asks for its figures: without a session such a request would be a console error (issue 2696)
  await page.goto('about:blank');
  await page.context().clearCookies();
  const resumed = await monitoredPage(browser);
  const second = await monitoredPage(browser);
  const targetBrowser = await monitoredPage(browser);
  const cleanupFailures: string[] = [];
  try {
    await joinApps(targetBrowser.page);
    await signIn(targetBrowser.page, target);
    await resumed.page.context().addCookies(saved);
    await joinApps(resumed.page);
    await resumed.page.addInitScript(() => {
      new MutationObserver(records => {
        const addedLogin = records.some(record =>
          Array.from(record.addedNodes).some(
            node =>
              node instanceof Element &&
              (node.matches('bx-admin-login') || node.querySelector('bx-admin-login') !== null),
          ),
        );
        if (addedLogin || document.querySelector('bx-admin-login'))
          document.documentElement.dataset['rememberedLoginRendered'] = 'yes';
      }).observe(document, { childList: true, subtree: true });
    });
    // Only the persistent cookie survives: the original session cookie is not copied.
    await resumed.page.route('https://outside.example.test/mail-link', route =>
      route.fulfill({
        contentType: 'text/html',
        body: `<link rel="icon" href="data:,"><a href="${new URL('users', REAL_ADMIN).href}">Open administration</a>`,
      }),
    );
    await resumed.page.goto('https://outside.example.test/mail-link');
    await resumed.page.getByRole('link', { name: 'Open administration' }).click();
    await expect(
      resumed.page.getByRole('heading', {
        name: adminText('admin.nav.users'),
        exact: true,
      }),
    ).toBeVisible();
    await expect(resumed.page.locator('bx-admin-login')).toHaveCount(0);
    expect(
      await resumed.page.locator('html').getAttribute('data-remembered-login-rendered'),
    ).not.toBe('yes');
    await resumed.page
      .getByRole('searchbox', { name: adminText('admin.users.search') })
      .fill(target.email);
    const row = card(resumed.page, target.email);
    await row
      .getByRole('button', {
        name: adminText('admin.devices.endAllFor', { name: target.email }),
        exact: true,
      })
      .click();
    await resumed.page
      .getByRole('dialog', { name: adminText('admin.devices.endAllFor', { name: target.email }) })
      .getByRole('button', { name: adminText('admin.devices.endAll'), exact: true })
      .click();
    const fresh = resumed.page.getByRole('dialog', {
      name: adminText('auth.devices.confirmTitle'),
    });
    await expect(fresh).toBeVisible();
    await fresh
      .getByLabel(adminText('auth.login.password'), { exact: true })
      .fill(account.password);
    const ended = resumed.page.waitForResponse(
      response =>
        new URL(response.url()).pathname.endsWith('/end-sessions') && response.status() === 200,
    );
    await fresh
      .getByRole('button', { name: adminText('auth.devices.confirm'), exact: true })
      .click();
    await ended;
    await expect(fresh).not.toBeVisible();
    await targetBrowser.page.reload();
    await expect(targetBrowser.page.locator('bx-admin-login h1')).toBeVisible();
    await resumed.page.goto(new URL('profile', REAL_ADMIN).href);
    await expect(
      resumed.page.getByRole('heading', { name: adminText('auth.devices.title') }),
    ).toBeVisible();
    await joinApps(second.page);
    await Promise.all([
      second.page
        .waitForResponse(
          response =>
            new URL(response.url()).pathname === '/api/login' &&
            response.request().method() === 'POST',
        )
        .then(response => expect(response.status(), 'Second device sign-in').toBe(200)),
      signIn(second.page, account),
    ]);
    await Promise.all([
      second.page
        .waitForResponse(
          response =>
            new URL(response.url()).pathname === '/api/me/devices' &&
            response.request().method() === 'GET',
        )
        .then(async response => {
          expect(response.status(), 'Second device list').toBe(200);
          expect(await response.json(), 'Both signed-in devices exist').toMatchObject({ total: 2 });
        }),
      second.page.goto(new URL('profile', REAL_ADMIN).href),
    ]);
    await expect(second.page.locator('.devices .device')).toHaveCount(2);
    await second.page.getByRole('button', { name: adminText('auth.devices.endOthers') }).click();
    const othersEnded = second.page.waitForResponse(
      response =>
        new URL(response.url()).pathname === '/api/me/devices/end-others' &&
        response.request().method() === 'POST',
    );
    await second.page
      .getByRole('dialog', { name: adminText('auth.devices.group'), exact: true })
      .getByRole('button', { name: adminText('auth.devices.confirmOthers'), exact: true })
      .click();
    expect((await othersEnded).status(), 'Other devices revoked before reload').toBe(204);
    await resumed.page.reload();
    await expect(resumed.page.locator('bx-admin-login h1')).toBeVisible();
    await second.page.reload();
    await expect(
      second.page.getByRole('heading', { name: adminText('auth.devices.title') }),
    ).toBeVisible();
  } finally {
    for (const [label, visited] of [
      ['resumed', resumed],
      ['second', second],
      ['target', targetBrowser],
    ] as const) {
      try {
        await visited.finish();
      } catch {
        cleanupFailures.push(label);
      }
    }
  }
  expect(cleanupFailures, 'Browser cleanup and console/CSP checks').toEqual([]);
});

test('A7 users: profile changes invalidate invitations; reactivation never revives old sessions', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const victim = createAdmin('a7');

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, admin);
  await navigate(page, adminText('admin.nav.users'));
  const invited = page.getByRole('tab', {
    name: labelPattern(adminText('admin.users.view.pending')),
  });
  await invited.click();
  await expect(page).toHaveURL(/[?&]view=pending(?:&|$)/);
  await page.reload();
  await expect(invited).toHaveAttribute('aria-selected', 'true');
  await page.goBack();
  await expect(
    page.getByRole('tab', { name: labelPattern(adminText('admin.users.view.all')) }),
  ).toHaveAttribute('aria-selected', 'true');
  await page
    .locator('bx-admin-users bx-pagination')
    .getByLabel(adminText('pagination.pageSize'))
    .selectOption('25');
  await expect(page).toHaveURL(/page=1.*size=25|size=25.*page=1/);
  await page.getByRole('button', { name: adminText('admin.users.invite.action') }).click();
  const dialog = page.getByRole('dialog', { name: adminText('admin.users.invite.title') });

  await dialog.getByLabel(adminText('admin.users.field.email')).fill(late.email);
  await dialog.getByLabel(adminText('admin.users.field.displayName')).fill(late.name);
  await dialog.getByRole('checkbox', { name: late.profile }).check();
  await sendInvitation(page, dialog);
  await searchUsers(page, late.email);
  await expect(card(page, late.name).locator('bx-badge').first()).toHaveText(
    adminText('admin.users.state.pending'),
  );
  const old = await mailLink(late.email, 'invitation');

  await page
    .getByRole('button', { name: adminText('admin.users.action.profilesFor', { name: late.name }) })
    .click();
  const profiles = page.getByRole('dialog', {
    name: adminText('admin.users.profilesDialog.title', { name: late.name }),
  });

  await profiles
    .getByRole('checkbox', { name: adminText('admin.users.profile.ROLE_CONTACT') })
    .check();
  await profiles
    .getByRole('button', { name: adminText('admin.users.profilesDialog.submit') })
    .click();
  await expect(card(page, late.name).locator('bx-badge').first()).toHaveText(
    adminText('admin.users.state.invalidated'),
  );
  const stalePage = await monitoredPage(browser);
  const stale = stalePage.page;

  // the dead link says so at once, without a form to fill in (#429)
  await stale.goto(old);
  await expect(stale.getByText(adminText('auth.link.invite.invalidTitle')).first()).toBeVisible();
  await expect(stale.getByLabel(adminText('auth.password.new'))).toHaveCount(0);
  await stalePage.finish();

  // the deactivated user has a session, then loses it and cannot sign in again
  const session = await apiSession(victim);

  expect((await session.get(`${API}/api/me`)).status()).toBe(200);
  await page.reload();
  await searchUsers(page, victim.email);
  await expect(
    page.getByRole('button', {
      name: adminText('admin.users.action.deactivateFor', { name: victim.email }),
    }),
  ).toBeVisible();
  await page
    .getByRole('button', {
      name: adminText('admin.users.action.deactivateFor', { name: victim.email }),
    })
    .click();
  await page
    .getByRole('dialog', {
      name: adminText('admin.users.deactivate.title', { name: victim.email }),
    })
    .getByRole('button', { name: adminText('admin.users.action.deactivate') })
    .click();
  await expect(card(page, victim.email).locator('bx-badge').first()).toHaveText(
    adminText('admin.users.state.deactivated'),
  );
  expect((await session.get(`${API}/api/me`)).status()).toBe(401);
  const refusedPage = await monitoredPage(browser);
  const refused = refusedPage.page;

  await enterFromWebsite(refused);
  const form = refused.locator('bx-admin-login');

  await form.locator('input[type="email"]').fill(victim.email);
  await form.locator('input[type="password"]').fill(victim.password);
  await form.locator('button[type="submit"]').click();
  await expect(refused.getByRole('alert')).toContainText(adminText('auth.login.refused.title'));
  await refusedPage.finish();
  await page
    .getByRole('button', {
      name: adminText('admin.users.action.reactivateFor', { name: victim.email }),
      exact: true,
    })
    .click();
  const reactivation = page.getByRole('dialog', {
    name: adminText('admin.users.reactivate.title', { name: victim.email }),
  });
  await expect(reactivation).toContainText(adminText('admin.customers.reactivate.text'));
  await expect(
    reactivation.getByRole('checkbox', {
      name: adminText('admin.customers.reactivate.notify', { name: victim.email }),
    }),
  ).not.toBeChecked();
  await reactivation
    .getByRole('button', { name: adminText('admin.users.action.reactivate'), exact: true })
    .click();
  await expect(card(page, victim.email).locator('bx-badge').first()).toHaveText(
    adminText('admin.users.state.active'),
  );
  expect((await session.get(`${API}/api/me`)).status()).toBe(401);
  const fresh = await apiSession(victim);
  expect((await fresh.get(`${API}/api/me`)).status()).toBe(200);
  await fresh.dispose();
  await session.dispose();
});

test('A7 trash: accounts restore without old sessions and are purged only from Trash', async ({
  page,
}) => {
  const victim = createAdmin('user-trash');
  const actor = await apiSession(admin);
  const first = await apiSession(victim);
  const old = await apiSession(victim);
  let id = '';
  const read = async (): Promise<StaffAccount | undefined> => {
    const response = await actor.get(API + '/api/admin/users', {
      params: { q: victim.email, includeTrash: '1' },
    });
    expect(response.status()).toBe(200);
    const data = (await response.json()) as { items: StaffAccount[] };
    return data.items.find(row => row.email === victim.email);
  };
  try {
    const owned = await read();
    if (!owned) throw new Error('Missing owned user-trash fixture');
    id = owned.id;
    expect(
      (
        await actor.delete(API + '/api/admin/users/' + id, {
          headers: { 'Content-Type': 'application/json' },
        })
      ).status(),
    ).toBe(409);
    await signIn(page, admin);
    await navigate(page, adminText('admin.nav.users'));
    await searchUsers(page, victim.email);
    await card(page, victim.email)
      .getByRole('button', {
        name: `${adminText('admin.trash.move')}: ${victim.email}`,
        exact: true,
      })
      .click();
    await confirmChange(
      page,
      page
        .getByRole('dialog', {
          name: adminText('admin.trash.confirmMoveTitle', { title: victim.email }),
          exact: true,
        })
        .getByRole('button', { name: adminText('admin.trash.move'), exact: true }),
      'POST',
      id,
      '/trash',
    );
    await expect(card(page, victim.email)).toHaveCount(0);
    expect((await first.get(API + '/api/me')).status()).toBe(401);
    await page
      .getByRole('tab', { name: labelPattern(adminText('admin.trash.label'), ' \\(') })
      .click();
    await expect(card(page, victim.email).locator('bx-badge')).toHaveText(
      adminText('admin.trash.label'),
    );
    await card(page, victim.email)
      .getByRole('button', {
        name: `${adminText('admin.trash.restore')}: ${victim.email}`,
        exact: true,
      })
      .click();
    await confirmChange(
      page,
      page
        .getByRole('dialog', {
          name: adminText('admin.trash.confirmRestoreTitle', { title: victim.email }),
          exact: true,
        })
        .getByRole('button', { name: adminText('admin.trash.restore'), exact: true }),
      'POST',
      id,
      '/restore',
    );
    await expect(card(page, victim.email)).toHaveCount(0);
    expect((await old.get(API + '/api/me')).status()).toBe(401);
    const fresh = await apiSession(victim);
    try {
      expect((await fresh.get(API + '/api/me')).status()).toBe(200);
    } finally {
      await fresh.dispose();
    }
    await page
      .getByRole('tab', { name: labelPattern(adminText('admin.users.view.all'), ' \\(') })
      .click();
    await expect(card(page, victim.email).locator('bx-badge')).toHaveText(
      adminText('admin.users.state.active'),
    );
    await card(page, victim.email)
      .getByRole('button', {
        name: `${adminText('admin.trash.move')}: ${victim.email}`,
        exact: true,
      })
      .click();
    await confirmChange(
      page,
      page
        .getByRole('dialog', {
          name: adminText('admin.trash.confirmMoveTitle', { title: victim.email }),
          exact: true,
        })
        .getByRole('button', { name: adminText('admin.trash.move'), exact: true }),
      'POST',
      id,
      '/trash',
    );
    await page
      .getByRole('tab', { name: labelPattern(adminText('admin.trash.label'), ' \\(') })
      .click();
    await card(page, victim.email)
      .getByRole('button', {
        name: `${adminText('admin.trash.purge')}: ${victim.email}`,
        exact: true,
      })
      .click();
    const purge = page.getByRole('dialog', {
      name: adminText('admin.trash.confirmPurgeTitle', { title: victim.email }),
      exact: true,
    });
    await expect(purge).toContainText(
      adminText('admin.users.delete.text', { email: victim.email }),
    );
    await purge.getByRole('button', { name: adminText('admin.users.cancel'), exact: true }).click();
    expect((await read())?.status).toBe('trash');
    await card(page, victim.email)
      .getByRole('button', {
        name: `${adminText('admin.trash.purge')}: ${victim.email}`,
        exact: true,
      })
      .click();
    await confirmChange(
      page,
      purge.getByRole('button', { name: adminText('admin.trash.purge'), exact: true }),
      'DELETE',
      id,
    );
    await expect(card(page, victim.email)).toHaveCount(0);
    expect(await read()).toBeUndefined();
  } finally {
    try {
      const remaining = await read();
      if (remaining && id !== '' && remaining.id === id) {
        if (remaining.status !== 'trash')
          expect(
            (await actor.post(API + '/api/admin/users/' + id + '/trash', { data: {} })).status(),
          ).toBe(200);
        expect(
          (
            await actor.delete(API + '/api/admin/users/' + id, {
              headers: { 'Content-Type': 'application/json' },
            })
          ).status(),
        ).toBe(204);
      }
    } finally {
      await Promise.all([actor.dispose(), first.dispose(), old.dispose()]);
    }
  }
});

for (const kind of ['Tags', 'Categories'] as const)
  test(`A7 taxonomy trash: ${kind} retain their identity through restore and purge only from Trash`, async ({
    page,
    request,
  }) => {
    await requireModules(request, test.info(), ['blog']);
    await signIn(page, admin);
    const title = `QA trash ${kind} ${RUN}`;
    const heading =
      kind === 'Tags'
        ? adminText('admin.pages.area.blogTags')
        : adminText('admin.pages.area.blogCategories');
    await navigateIn(page, adminText('admin.moduleNames.pages'), adminText('admin.nav.pages'));
    await page
      .locator('.page-header')
      .getByRole('button', { name: adminText('admin.pages.area.manage'), exact: true })
      .click();
    await page.getByRole('menuitem', { name: heading, exact: true }).click();
    await expect(page.locator('main h1')).toHaveText(heading);
    await page
      .getByRole('button', {
        name:
          kind === 'Tags'
            ? adminText('admin.blog.taxonomy.newTag')
            : adminText('admin.blog.taxonomy.newCategory'),
        exact: true,
      })
      .click();
    const inspector = page.locator('.inspector');
    await inspector
      .getByRole('textbox', { name: adminText('admin.blog.taxonomy.name'), exact: true })
      .fill(title);
    if (kind === 'Categories')
      await inspector
        .getByRole('textbox', { name: adminText('admin.blog.slug'), exact: true })
        .fill(`qa-trash-${RUN}`);
    await inspector
      .getByRole('button', { name: adminText('admin.profile.save'), exact: true })
      .click();
    await expect(inspector).toBeHidden();
    await page
      .getByRole('searchbox', {
        name:
          kind === 'Tags'
            ? adminText('admin.blog.taxonomy.searchTags')
            : adminText('admin.blog.taxonomy.search'),
      })
      .fill(title);
    const row = page.locator('.term-row').filter({ hasText: title });
    const choose = async (action: string): Promise<void> => {
      await row
        .getByRole('button', {
          name: adminText('admin.blog.taxonomy.actions', { name: title }),
          exact: true,
        })
        .click();
      await row.getByRole('menuitem', { name: action, exact: true }).click();
    };
    await expect(row).toHaveCount(1);
    await choose(adminText('admin.blog.trash.move'));
    let dialog = page.getByRole('dialog', {
      name: adminText('admin.blog.trash.confirmMoveTitle', { title: title }),
      exact: true,
    });
    await expect(
      dialog.getByRole('button', { name: adminText('admin.users.cancel'), exact: true }),
    ).toBeFocused();
    await dialog
      .getByRole('button', { name: adminText('admin.users.cancel'), exact: true })
      .click();
    await expect(row).toBeVisible();
    await choose(adminText('admin.blog.trash.move'));
    await dialog
      .getByRole('button', { name: adminText('admin.blog.trash.move'), exact: true })
      .click();
    await expect(row).toHaveCount(0);
    const allView = page.getByRole('tab', {
      name: labelPattern(adminText('admin.users.view.all'), ' \\('),
    });
    await allView.focus();
    await allView.press('End');
    const trashView = page.getByRole('tab', {
      name: labelPattern(adminText('admin.trash.label'), ' \\('),
    });
    await expect(trashView).toBeFocused();
    await expect(row).toHaveCount(1);
    await expect(trashView).toBeFocused();
    await row
      .getByRole('button', {
        name: adminText('admin.blog.taxonomy.actions', { name: title }),
        exact: true,
      })
      .click();
    await expect(
      row.getByRole('menuitem', {
        name:
          FIRST_LOCALE === 'en'
            ? /Rename/
            : adminText(
                kind === 'Tags' ? 'admin.blog.taxonomy.renameTag' : 'admin.blog.taxonomy.rename',
              ),
      }),
    ).toHaveCount(0);
    await expect(
      row.getByRole('menuitem', { name: adminText('admin.blog.trash.restore'), exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await row.locator('.row-selection input').check();
    await bulkAction(page, adminText('admin.blog.trash.restore'));
    dialog = page.locator('.bulk-confirm dialog[open]');
    await dialog
      .getByRole('button', { name: adminText('admin.blog.trash.restore'), exact: true })
      .click();
    await expect(row).toHaveCount(0);
    // The focus goes to the check box of the page, or waits in the toolbar when the last entry has left the list.
    await settled(page, { loadingStates: true });
    const next = page.locator('bx-list-select-all input:enabled');
    await expect((await next.count()) > 0 ? next : page.locator('bx-list-toolbar')).toBeFocused();
    await page
      .getByRole('tab', { name: labelPattern(adminText('admin.users.view.all'), ' \\(') })
      .click();
    await expect(row).toHaveCount(1);
    await row
      .getByRole('button', {
        name: adminText('admin.blog.taxonomy.actions', { name: title }),
        exact: true,
      })
      .click();
    await expect(
      row.getByRole('menuitem', { name: adminText('admin.blog.trash.purge'), exact: true }),
    ).toHaveCount(0);
    await row
      .getByRole('menuitem', { name: adminText('admin.blog.trash.move'), exact: true })
      .click();
    await page
      .getByRole('dialog', {
        name: adminText('admin.blog.trash.confirmMoveTitle', { title: title }),
        exact: true,
      })
      .getByRole('button', { name: adminText('admin.blog.trash.move'), exact: true })
      .click();
    await page
      .getByRole('tab', { name: labelPattern(adminText('admin.trash.label'), ' \\(') })
      .click();
    await choose(adminText('admin.blog.trash.purge'));
    dialog = page.getByRole('dialog', {
      name: adminText('admin.blog.trash.confirmPurgeTitle', { title: title }),
      exact: true,
    });
    await expect(dialog).toContainText(adminText('admin.blog.taxonomy.irreversible'));
    await expect(dialog).toContainText(
      kind === 'Tags'
        ? adminText('admin.blog.taxonomy.deleteText', { count: 0 })
        : adminText('admin.blog.taxonomy.deleteCategoryText', { count: 0 }),
    );
    await expect(
      dialog.getByRole('button', { name: adminText('admin.users.cancel'), exact: true }),
    ).toBeFocused();
    await dialog
      .getByRole('button', { name: adminText('admin.users.cancel'), exact: true })
      .click();
    await expect(row).toBeVisible();
    await choose(adminText('admin.blog.trash.purge'));
    await dialog
      .getByRole('button', { name: adminText('admin.blog.trash.purge'), exact: true })
      .click();
    await expect(row).toHaveCount(0);
  });

test('A8 rights: a contact service member gets the no-access page for settings and no data from the API', async ({
  page,
  request,
}) => {
  await requireModules(request, test.info(), ['contact']);
  await signIn(page, { email: member.email, password: memberPassword });
  // the navigation offers nothing but the member's own areas; typing the address of a forbidden page gets the notice
  await expectNavigation(page.locator('.sidebar nav'), CONTACT_NAVIGATION);
  // on a phone the same tree opens as the drawer, with its labels visible (not the icon-only rail)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: adminText('adminLayout.menuOpen') }).click();
  const drawer = page.getByRole('dialog').locator('nav');

  await expectNavigation(drawer, CONTACT_NAVIGATION);
  for (const label of await drawer.locator('.label').all()) await expect(label).toBeVisible();
  await page.keyboard.press('Escape');
  for (const [path, component] of [
    ['settings/security', 'bx-settings-security'],
    ['settings/operator', 'bx-admin-operator'],
    ['settings/website', 'bx-settings-identity'],
    ['settings/design', 'bx-settings-identity'],
    ['settings/form-protection', 'bx-settings-security'],
    ['settings', 'bx-settings-index'],
    ['settings/legal', 'bx-admin-legal'],
    [`settings/legal/privacy/${FIRST_LOCALE}`, 'bx-admin-legal-editor'],
  ]) {
    await page.goto(new URL(path ?? '', REAL_ADMIN).href);
    await expect(page.locator('main h1')).toHaveText(adminText('admin.forbidden.title'));
    await expect(page.locator(component ?? '')).toHaveCount(0);
  }

  const session = await apiSession({ email: member.email, password: memberPassword });

  expect((await session.get(`${API}/api/admin/contact-requests`)).status()).toBe(200);
  for (const path of [
    '/api/admin/operator',
    '/api/admin/users',
    '/api/admin/settings/identity',
    '/api/admin/legal',
    `/api/admin/legal/placeholders?locale=${FIRST_LOCALE}`,
  ]) {
    const refused = await session.get(`${API}${path}`);

    expect(refused.status(), path).toBe(403);
    expect(await refused.json()).toEqual(FORBIDDEN);
  }
  await session.dispose();
});

test('A8b navigation per role: Admin, Editorial and Contact see exactly their entries, grouped, with the badges (issue 968)', async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  await requireModules(request, test.info(), ['newsletter', 'contact', 'blog']);
  const editorial = createAdmin('editorial');
  // one new request and one failed mail, so the badges are not trivially zero
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');

  sql(
    `INSERT INTO contact_request (id, name, email, subject, message, locale, status, ip_hash, content_hash, extra, created_at)
     VALUES (?, 'Badge Visitor', ?, 'Badge', 'A badge test', '${FIRST_LOCALE}', 'new', 'badge', ?, '{}', ?)`,
    randomUUID(),
    address('badge'),
    RUN,
    now,
  );
  sql(
    `INSERT INTO mail_intent (id, occasion, record_id, role, address, status, attempts, takeovers, created_at, failure_reason)
     VALUES (?, 'contact-notification', ?, 'operator', ?, 'failed', 3, 0, ?, 'smtp')`,
    randomUUID(),
    randomUUID(),
    address('badge'),
    now,
  );

  sql('UPDATE app_user SET profiles = ? WHERE email = ?', '["ROLE_EDITORIAL"]', editorial.email);
  const roles: [string, AdminAccount, string[]][] = [
    [
      'Admin',
      admin,
      [
        adminText('admin.nav.dashboard'),
        adminText('admin.moduleNames.pages'),
        adminText('admin.nav.pages'),
        adminText('admin.nav.posts'),
        adminText('admin.pages.structureTitle'),
        adminText('admin.nav.settings'),
        adminText('admin.moduleNames.media'),
        adminText('admin.moduleNames.contact'),
        adminText('admin.nav.contact'),
        adminText('admin.nav.settings'),
        adminText('admin.moduleNames.newsletter'),
        adminText('admin.nav.subscribers'),
        adminText('admin.nav.newsletterLists'),
        adminText('admin.nav.newsletterSegments'),
        adminText('admin.nav.campaigns'),
        adminText('admin.nav.settings'),
        adminText('admin.moduleNames.customers'),
        adminText('admin.customers.title'),
        adminText('admin.moduleNames.email'),
        adminText('mail.title'),
        adminText('admin.nav.mailDeliverability'),
        adminText('admin.nav.settings'),
        adminText('admin.nav.users'),
        adminText('admin.nav.settings'),
        adminText('admin.settings.area.all'),
        adminText('admin.settings.area.website'),
        adminText('admin.settings.area.design'),
        adminText('admin.settings.area.legal'),
        adminText('admin.settings.area.protection'),
        adminText('admin.settings.area.security'),
        adminText('admin.nav.modules'),
      ],
    ],
    [
      'Editorial',
      editorial,
      [
        adminText('admin.nav.dashboard'),
        adminText('admin.moduleNames.pages'),
        adminText('admin.nav.pages'),
        adminText('admin.nav.posts'),
        adminText('admin.moduleNames.media'),
        adminText('admin.moduleNames.newsletter'),
        adminText('admin.nav.campaigns'),
        adminText('admin.moduleNames.email'),
        adminText('mail.title'),
        adminText('admin.nav.settings'),
        adminText('admin.settings.area.all'),
        adminText('admin.settings.area.legal'),
      ],
    ],
    ['Contact', { email: member.email, password: memberPassword }, CONTACT_NAVIGATION],
  ];

  const operator = await apiSession(admin);
  try {
    await withActiveModule(operator, API, test.info(), 'customers', async customers => {
      const active = await requireModules(operator, test.info(), []);
      for (const [role, account, entries] of roles) {
        const expected = [...entries];
        if (role === 'Admin' && !customers)
          expected.splice(expected.indexOf(adminText('admin.moduleNames.customers')), 2);
        // The settings of the customers are those of the customer area: hidden while it is off (issue 2892).
        else if (role === 'Admin' && active.includes('customer_account'))
          expected.splice(
            expected.indexOf(adminText('admin.moduleNames.email')),
            0,
            adminText('admin.nav.settings'),
          );
        if (role !== 'Contact' && active.includes('statistics'))
          expected.splice(
            expected.indexOf(adminText('admin.moduleNames.email')),
            0,
            adminText('admin.moduleNames.statistics'),
            adminText('admin.moduleSettings.overview'),
            ...(role === 'Admin' ? [adminText('admin.nav.settings')] : []),
          );
        const monitored = await monitoredPage(browser);
        const { page } = monitored;

        await signIn(page, account);
        await expectNavigation(page.locator('.sidebar nav'), expected);
        // the same tree opens as the drawer on a phone
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole('button', { name: adminText('adminLayout.menuOpen') }).click();
        await expectNavigation(page.getByRole('dialog').locator('nav'), expected);
        await page.keyboard.press('Escape');

        if (role !== 'Contact') {
          await page.goto(new URL('content', REAL_ADMIN).href);
          for (const [label, path] of [
            [adminText('admin.pages.area.blogCategories'), 'categories'],
            [adminText('admin.pages.area.blogTags'), 'tags'],
          ] as const) {
            await page
              .locator('.page-header')
              .getByRole('button', { name: adminText('admin.pages.area.manage'), exact: true })
              .click();
            await page.getByRole('menuitem', { name: label, exact: true }).click();
            // Tags canonicalize their paging defaults; the category tree keeps its unpaged address.
            const destination = path === 'tags' ? 'content/tags?page=1&size=50' : `content/${path}`;
            await expect(page).toHaveURL(new URL(destination, REAL_ADMIN).href);
            await expect(page.locator('main h1')).toHaveText(label);
            await page
              .getByRole('link', { name: adminText('admin.pages.editor.back'), exact: true })
              .click();
            await expect(page).toHaveURL(new URL('content?page=1&size=25', REAL_ADMIN).href);
          }
        }

        if (role === 'Contact') {
          // the badges show what the lists report: new requests (counts.new of the request list, as the spec words it) and failed mails
          const api = await apiSession(account);
          const requests = (await (
            await api.get(`${API}/api/admin/contact-requests?status=open&limit=1`)
          ).json()) as {
            counts: { new: number };
          };
          const failed = (await (
            await api.get(`${API}/api/admin/outbox?sending=failed&limit=1`)
          ).json()) as {
            total: number;
          };
          // a closed home shows the sum of its entries, an open one the count of the entry: one pill either way
          const home = (name: string): Locator =>
            page
              .getByRole('dialog')
              .locator('li.home')
              .filter({ has: page.getByRole('button', { name, exact: true }) });
          const badge = async (name: string, count: number): Promise<void> => {
            const target = home(name).locator('.count');

            if (count === 0) await expect(target).toHaveCount(0);
            else await expect(target).toHaveText(count > 99 ? '99+' : String(count));
          };

          await page.reload();
          await page.getByRole('button', { name: adminText('adminLayout.menuOpen') }).click();
          expect(requests.counts.new, 'the seeded request is counted as new').toBeGreaterThan(0);
          await badge(adminText('admin.moduleNames.contact'), requests.counts.new);
          await badge(adminText('admin.moduleNames.email'), failed.total);
          await api.dispose();
        }
        await monitored.finish();
      }
    });
  } finally {
    await operator.dispose();
  }
});

test('A9 own profile: change the password and fix the admin language', async ({
  page,
  browser,
}) => {
  const account = createAdmin('a9');
  const changed = newPassword();

  await signIn(page, account);
  await page.getByRole('button', { name: adminText('admin.user.menu') }).click();
  await page.getByRole('menuitem', { name: adminText('admin.nav.profile') }).click();
  await expect(page.locator('main h1')).toHaveText(adminText('admin.nav.profile'));
  await expectAdminEmailEntry(page);
  await expect(page.locator('header.identity .name')).toHaveText(adminText('account.area.unnamed'));
  await expect(page.locator('header.identity .roles')).toHaveText(
    adminText('admin.users.profile.ROLE_ADMIN'),
  );

  await page.locator('.change-password button').click();
  const passwordSection = page.locator('bx-account-password');
  await passwordSection.getByLabel(adminText('account.area.email.password')).fill(account.password);
  await passwordSection.getByLabel(adminText('auth.password.new')).fill(changed);
  await passwordSection.locator('button[type=submit]').click();
  await expect(page.locator('.bx-save-snackbar')).toContainText(
    adminText('account.area.password.saved'),
  );
  await page.locator('bx-admin-profile input[name=name]').fill('Eda E.');
  await page.locator('bx-profile-save-bar bx-button:last-child button').click();
  const fixed = ENABLED_LOCALES.find(locale => locale !== FIRST_LOCALE) ?? FIRST_LOCALE;
  await page.locator('.change-language button').click();
  await page.locator('bx-admin-profile select').selectOption(fixed);
  await page.locator('bx-profile-save-bar bx-button:last-child button').click();
  await expect(page.locator('main h1')).toHaveText(adminText('admin.nav.profile', {}, fixed));
  await expect(
    page.getByRole('button', { name: adminText('admin.user.menu', {}, fixed) }),
  ).toContainText('Eda E.');
  await expect(page.locator('header.identity .name')).toHaveText('Eda E.');

  // a new browser that comes from the website signs in with the new password: the fixed language wins
  const otherPage = await monitoredPage(browser);
  const other = otherPage.page;

  await signIn(other, { email: account.email, password: changed });
  await expect(other.locator('html')).toHaveAttribute('lang', fixed);
  await otherPage.finish();
});

test('A14 legal texts: an editor drafts, previews and publishes; a second editor meets the conflict message (SR-07)', {
  tag: '@starter-demo',
}, async ({ page, browser }) => {
  test.setTimeout(180_000);
  // privacy policy in Dutch: its revisions are put back afterwards, so the layout run measures the page it knows
  const before = sql("SELECT * FROM legal_revision WHERE kind = 'privacy' AND locale = 'nl'");
  const other = createAdmin('legal');
  const editor = (target: Page) => ({
    title: target.getByLabel('Title'),
    body: target.getByLabel('Text (Markdown)'),
    save: target.locator('.actions').getByRole('button', { name: 'Save draft' }),
    publish: target.locator('.actions').getByRole('button', { name: 'Publish' }),
  });
  const open = async (target: Page): Promise<void> => {
    await navigateIn(target, 'Settings', 'Legal and privacy');
    await card(target, 'Privacy policy')
      .getByRole('link', { name: /Nederlands/ })
      .click();
    await expect(target.locator('#legal-document')).toHaveText('Privacy policy · Nederlands');
  };

  try {
    await signIn(page, admin);
    await open(page);
    const first = editor(page);

    await first.title.fill(`Privacyverklaring ${RUN}`);
    await first.body.fill(`Eerste versie ${RUN}.\n\n<script>window.bxPwned = 1</script>`);
    await first.save.click();
    await expect(page.locator('.bx-save-snackbar')).toContainText('Draft saved');
    await page.getByRole('button', { name: 'Show preview' }).click();
    const preview = page.locator('article.page');

    await expect(preview).toContainText(`Eerste versie ${RUN}.`);
    await expect(preview.locator('script')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { bxPwned?: number }).bxPwned)).toBe(
      undefined,
    );

    // the second editor opens the draft; the first one saves again, so the second one works on an old version
    const secondPage = await monitoredPage(browser);
    const second = secondPage.page;

    await signIn(second, other);
    await open(second);
    await expect(editor(second).body).toHaveValue(new RegExp(`Eerste versie ${RUN}`));
    await first.body.fill(`Tweede versie ${RUN}.`);
    await first.save.click();
    await expect(page.locator('.actions .status')).toHaveText('All changes saved');
    await editor(second).body.fill(`Mijn versie ${RUN}.`);
    await editor(second).save.click();
    await expect(
      second.getByRole('alert').filter({ hasText: 'Someone else changed this text' }),
    ).toBeVisible();
    await expect(editor(second).body).toHaveValue(`Mijn versie ${RUN}.`);
    await second.getByRole('button', { name: 'Reload current text' }).click();
    await expect(editor(second).body).toHaveValue(`Tweede versie ${RUN}.`);
    // the administrator may read the user list, so the author is named
    await expect(second.locator('.facts')).toContainText(`by ${admin.email}`);
    await secondPage.finish();

    await first.publish.click();
    const confirm = page.getByRole('dialog', { name: 'Publish this text?' });

    await expect(confirm).toContainText('Privacy policy · Nederlands');
    await confirm.getByRole('button', { name: 'Publish' }).click();
    await expect(page.locator('.bx-save-snackbar')).toContainText('Published');
    await expect(page.locator('.facts')).toContainText('Revision');

    // the website shows the published text at once
    const visitorPage = await browser.newPage();

    await gotoHydrated(visitorPage, '/nl/privacyverklaring');
    await expect(visitorPage.locator('main h1')).toHaveText(`Privacyverklaring ${RUN}`);
    await expect(visitorPage.locator('main')).toContainText(`Tweede versie ${RUN}.`);
    await visitorPage.close();
  } finally {
    sql("DELETE FROM legal_revision WHERE kind = 'privacy' AND locale = 'nl'");
    for (const row of before) {
      const columns = Object.keys(row);

      sql(
        `INSERT INTO legal_revision (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        ...columns.map(column => row[column] as string | number | null),
      );
    }
  }
});

/**
 * The pages of the admin application, in the order the sweep visits them. A10 compares them with the route
 * configuration of the application, so that a route without an entry fails the test (R-95-33).
 */
const SWEEP: { route: string; label: string; destination?: string }[] = [
  { route: 'login', label: 'login' },
  { route: 'forgot-password', label: 'forgot-password' },
  { route: 'reset-password', label: 'reset-password' },
  { route: 'invitation', label: 'invitation' },
  { route: 'email', label: 'email' },
  { route: '', label: 'dashboard' },
  { route: 'contact/requests', label: 'contact-requests' },
  { route: 'contact/requests/:id', label: 'contact-requests detail' },
  { route: 'contact/inbox', label: 'legacy request list', destination: 'contact/requests' },
  { route: 'contact', label: 'legacy contact', destination: 'contact/requests' },
  {
    route: 'contact-requests',
    label: 'legacy contact-requests redirect',
    destination: 'contact/requests',
  },
  { route: 'pages', label: 'legacy structure', destination: 'content/structure' },
  { route: 'content?kind=page', label: 'legacy page list', destination: 'content/pages' },
  {
    route: 'settings/mail-account',
    label: 'legacy sender account',
    destination: 'email/settings',
  },
  { route: 'settings/modules', label: 'legacy modules', destination: 'modules' },
  { route: 'content/pages', label: 'page list' },
  { route: 'content/posts', label: 'post list' },
  { route: 'content/blocks', label: 'v4 blocks switch off' },
  { route: 'media', label: 'media' },
  { route: 'blog', label: 'blog' },
  { route: 'blog/taxonomies', label: 'legacy blog taxonomies redirect' },
  { route: 'structure/categories', label: 'legacy categories redirect' },
  { route: 'structure/tags', label: 'legacy tags redirect' },
  { route: 'blog/new', label: 'blog new' },
  { route: 'blog/:id', label: 'blog editor' },
  { route: 'navigation', label: 'navigation' },
  { route: 'content/structure', label: 'pages' },
  { route: 'comments', label: 'comments switch off (list)' },
  { route: 'comments/:id', label: 'comments switch off (detail)' },
  // The v4 editor is unavailable with the default switch; the ordinary sweep proves its fallback is safe.
  { route: 'content/pages/new', label: 'v4 editor switch off (new)' },
  { route: 'content/pages/:id', label: 'v4 editor switch off (existing)' },
  { route: 'pages/contents', label: 'legacy page contents redirect' },
  { route: 'content', label: 'page contents' },
  { route: 'content/categories', label: 'blog categories' },
  { route: 'content/tags', label: 'blog tags' },
  { route: 'content/new', label: 'page content new' },
  { route: 'content/:id', label: 'page content editor' },
  { route: 'contact/settings', label: 'Contact settings' },
  { route: 'comments/settings', label: 'Comments settings' },
  { route: 'content/blog-settings', label: 'Blog settings' },
  { route: 'customers/settings', label: 'Customer settings' },
  { route: 'statistics', label: 'Statistics' },
  { route: 'statistics/settings', label: 'Statistics settings' },
  { route: 'settings/website', label: 'website' },
  { route: 'settings/design', label: 'design' },
  { route: 'settings/form-protection', label: 'form protection' },
  { route: 'settings/operator', label: 'operator', destination: 'settings/website' },
  { route: 'operator', label: 'legacy operator redirect', destination: 'settings/website' },
  { route: 'settings/legal', label: 'legal' },
  { route: 'settings/legal/:kind/:locale', label: 'legal editor' },
  { route: 'legal', label: 'legacy legal redirect' },
  { route: 'settings', label: 'settings start' },
  { route: 'settings/identity', label: 'settings/identity', destination: 'settings/website' },
  { route: 'settings/security', label: 'settings/security' },
  { route: 'settings/content', label: 'settings/content', destination: 'settings/legal' },
  { route: 'email/settings', label: 'E-mail settings' },
  {
    route: 'email/sender-account',
    label: 'legacy email/sender-account redirect',
    destination: 'email/settings',
  },
  { route: 'modules', label: 'modules' },
  {
    route: 'settings/communication',
    label: 'legacy settings/communication redirect',
    destination: 'email/settings',
  },
  { route: 'communication', label: 'communication start', destination: 'contact/requests' },
  { route: 'email/outbox', label: 'outbox' },
  { route: 'email/outbox/:id', label: 'outbox detail' },
  { route: 'email/delivery', label: 'mail delivery' },
  { route: 'outbox', label: 'legacy outbox redirect', destination: 'email/outbox' },
  { route: 'users', label: 'users' },
  { route: 'customers', label: 'customers' },
  { route: 'customers/:id', label: 'customer detail' },
  { route: 'profile', label: 'profile' },
  { route: 'newsletter/subscribers', label: 'newsletter subscribers' },
  { route: 'newsletter/subscribers/:id', label: 'newsletter subscriber detail' },
  { route: 'newsletter/lists', label: 'newsletter lists' },
  { route: 'newsletter/campaigns', label: 'newsletter campaigns' },
  { route: 'newsletter/settings', label: 'newsletter settings' },
  { route: 'newsletter/campaigns/:id', label: 'newsletter campaign editor' },
  { route: 'unavailable', label: 'unavailable' },
  { route: 'forbidden', label: 'forbidden' },
];

/** The path segments the route configuration declares (shared with the static check `tools/admin-routes-source.test.mjs`). */
function declaredSegments(): string[] {
  return declaredSegmentsOf(
    readFileSync(join(ROOT, 'frontend', 'apps', 'admin', 'src', 'app', 'app.routes.ts'), 'utf8'),
  );
}

test('A10 security: every admin page answers with the nonce CSP and the API with the security headers, without a violation', async ({
  page,
}) => {
  test.setTimeout(AXE_TEST_TIMEOUT_MS);
  await withAdminSweepModules(admin, modules => sweepAdminDocuments(page, modules));
});

async function sweepAdminDocuments(page: Page, modules: readonly string[]): Promise<void> {
  const sweep = SWEEP.filter(entry => includeAdminModuleRoute(entry.route, modules, test.info()));
  // CSP violations are collected by the shared page fixture (helpers/browser.ts), which fails the test on any (R-95-33)
  const policies: string[] = [];
  const visited: string[] = [];
  const commentRequests: string[] = [];

  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/admin/comments' || path.startsWith('/api/admin/comments/')) {
      commentRequests.push(path);
    }
  });

  page.on('response', response => {
    if (
      response.request().resourceType() === 'document' &&
      response.url().startsWith(ADMIN_ORIGIN)
    ) {
      policies.push(response.headers()['content-security-policy'] ?? '');
    }
  });

  // the sweep covers every route of the application
  const swept = new Set(SWEEP.flatMap(entry => entry.route.split('/')));

  for (const segment of declaredSegments()) {
    expect(swept.has(segment), `route segment '${segment}' has an entry in the sweep`).toBe(true);
  }

  const anonymous = await request.newContext();
  const health = await anonymous.get(`${API}/api/health`);

  expect(health.status()).toBe(200);
  expect(health.headers()['x-content-type-options']).toBe('nosniff');
  expect(health.headers()['x-frame-options']).toBe('deny');
  const refused = await anonymous.get(`${API}/api/me`);

  expect(refused.status()).toBe(401);
  expect(refused.headers()['x-content-type-options']).toBe('nosniff');
  expect(refused.headers()['x-frame-options']).toBe('deny');
  await anonymous.dispose();

  /** Loads the address as a document: its policy, nonces, heading and violations. */
  const checkDocument = async (url: string, label: string): Promise<void> => {
    const response = await page.goto(url);
    const csp = response?.headers()['content-security-policy'] ?? '';
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1] ?? '';
    const html = (await response?.text()) ?? '';

    expectAdminCsp(csp, label);
    expect(response?.headers()['cache-control'], label).toBe('no-store');
    expect(html, label).not.toContain('__CSP_NONCE__');
    expect(new Set([...html.matchAll(/nonce="([^"]*)"/gi)].map(match => match[1])), label).toEqual(
      new Set([nonce]),
    );
    await expect(page.locator('h1').first(), label).not.toBeEmpty();
    await expect(page.locator('bx-skeleton'), label).toHaveCount(0);
    visited.push(label);
  };

  // the way in is the home page; from there every page is loaded as a document of its own
  await enterFromWebsite(page);
  const dead = `?token=${'a'.repeat(43)}`;
  const address = (route: string): string => new URL(route, REAL_ADMIN).href;

  const publicRouteCount = 5;
  for (const entry of sweep.slice(0, publicRouteCount)) {
    await checkDocument(
      address(entry.route + (/^(reset-password|invitation|email)$/.test(entry.route) ? dead : '')),
      entry.label,
    );
  }
  await expectNoAxeViolations(page, 'admin sign-in');
  await page.goto(address('login'));
  await submitSignIn(page, admin);

  // the sweep needs a contact request and a mail intent of its own: without the data of A4 it sends one (issue 1040)
  if (!sql('SELECT id FROM contact_request LIMIT 1')[0]) {
    const visitorApi = await request.newContext();
    const token = await formToken(visitorApi, API);
    await ripe();
    const sent = await postContact(visitorApi, contactBody(token, visitor('sweep')), API);
    await visitorApi.dispose();
    expect(sent.status(), 'the sweep sends its own contact request').toBeLessThan(300);
  }
  const requestRow = sql('SELECT id FROM contact_request ORDER BY created_at DESC LIMIT 1')[0];
  expect(requestRow, 'a contact request exists for the sweep').toBeDefined();
  const requestId = String(requestRow?.['id']);

  // the campaign editor is swept with a real campaign: a draft the sweep creates through the API
  const campaigns = await apiSession(admin);
  let campaignId = '';
  let subscriberId = '';
  try {
    if (modules.includes('newsletter')) {
      const created = await campaigns.post(`${API}/api/admin/newsletter/campaigns`, {
        headers: { Origin: ADMIN_ORIGIN },
        data: {
          name: `Sweep ${RUN}`,
          content: { [FIRST_LOCALE]: { subject: 'Sweep', preheader: '', body: 'Sweep' } },
        },
      });

      expect(created.status()).toBe(201);
      campaignId = String(((await created.json()) as { id: string }).id);
      const subscriber = await campaigns.post(`${API}/api/admin/newsletter/subscribers`, {
        headers: { Origin: ADMIN_ORIGIN },
        data: { email: `sweep-${RUN}@example.invalid`, locale: FIRST_LOCALE, lists: [] },
      });
      expect(subscriber.status()).toBe(201);
      subscriberId = String(((await subscriber.json()) as { id: string }).id);
    }

    const blog = blogRouteSample();
    const { contentModel } = (await (await campaigns.get(`${API}/api/me`)).json()) as {
      contentModel: string;
    };
    const customer = customerRouteSample();
    const outboxRow = sql('SELECT id FROM mail_intent ORDER BY created_at DESC LIMIT 1')[0];
    expect(outboxRow, 'a mail intent exists for the sweep').toBeDefined();
    const outboxId = String(outboxRow?.['id']);
    try {
      for (const entry of sweep.slice(publicRouteCount)) {
        await checkDocument(
          address(
            entry.route
              .replace(
                ':id',
                entry.route.startsWith('blog/') || entry.route.startsWith('content/')
                  ? blog.id
                  : entry.route.startsWith('email/outbox/')
                    ? outboxId
                    : entry.route.startsWith('newsletter/campaigns/')
                      ? campaignId
                      : entry.route.startsWith('newsletter/subscribers/')
                        ? subscriberId
                        : entry.route.startsWith('customers/')
                          ? customer.id
                          : requestId,
              )
              .replace(':kind/:locale', `privacy/${FIRST_LOCALE}`),
          ),
          entry.label,
        );
        if (entry.destination) {
          const path = new URL(entry.destination, REAL_ADMIN).pathname;
          await expect(page).toHaveURL(url => url.pathname === path);
        }
        if (entry.route === 'email/outbox/:id') {
          const detail = await campaigns.get(`${API}/api/admin/outbox/${outboxId}`);
          const mail = (await detail.json()) as {
            subject?: string;
            snapshotAvailable: boolean;
            recipientRole?: string;
          };
          await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
          if (mail.subject)
            await expect(page.getByRole('heading', { level: 1 })).toHaveText(mail.subject);
          await expect(
            page.getByRole('link', { name: adminText('mail.detail.back') }),
          ).toBeVisible();
          await expect(page.locator('bx-admin-outbox-detail dialog[open]')).toHaveCount(0);
          await expect(page.locator('bx-admin-outbox-detail .content bx-mail-preview')).toHaveCount(
            mail.snapshotAvailable ? 1 : 0,
          );
          if (mail.recipientRole === 'internal')
            await expect(page.locator('bx-admin-outbox-detail')).toContainText(
              adminText('mail.recipientInternal'),
            );
          await expect(page.locator('bx-admin-outbox-detail time').first()).not.toContainText(
            /\bAM\b|\bPM\b/,
          );
        }
        if (entry.route === 'email/outbox') {
          await expect(
            page.getByRole('tab', {
              name: labelPattern(adminText('mail.view.all'), ' \\('),
            }),
          ).toBeVisible();
          await expect(page.locator('bx-admin-outbox form form')).toHaveCount(0);
          await page.goto(address('email/outbox?sending=failed'));
          await expect(
            page.getByRole('tab', { name: labelPattern(adminText('mail.view.problems'), ' \\(') }),
          ).toHaveAttribute('aria-selected', 'true');
          await expect(page.locator('bx-admin-outbox bx-skeleton')).toHaveCount(0);
        }
      }
    } finally {
      blog.remove();
      customer.remove();
    }
    if (contentModel !== 'v4') {
      expect(commentRequests, 'v3 never requests a comments list, detail or badge').toEqual([]);
    }
  } finally {
    await campaigns.dispose();
  }
  await expectNoAxeViolations(page, 'admin profile');

  expect(visited, 'pages visited').toEqual(sweep.map(entry => entry.label));
  // one policy per loaded document, each with a nonce of its own
  expect(policies.length).toBeGreaterThanOrEqual(sweep.length);
  expect(new Set(policies.map(policy => /'nonce-([^']+)'/.exec(policy)?.[1])).size).toBe(
    policies.length,
  );
}

test('RC2: an existing session bypasses sign-in and opens the private style guide', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await signIn(page, admin);
  await page.goto(new URL('login?notice=emailChanged', REAL_ADMIN).href);
  await expect(page.locator('bx-admin-login')).toHaveCount(0);
  await expect(page.locator('main h1')).not.toBeEmpty();
  await joinApps(page);
  const customers = (await requireModules(page.request, test.info(), [], API)).includes(
    'customers',
  );
  if (!customers) {
    // The native bridge handles the first request only, so follow the redirect explicitly.
    const login = await page.request.get(SITE_ORIGIN + '/en/login', { maxRedirects: 0 });
    expect(login.status()).toBe(302);
    expect(login.headers()['location']).toBe('/admin/login?lang=en');
    await page.goto(SITE_ORIGIN + '/admin/login?lang=en');
    await expect(page.locator('bx-admin-login')).toHaveCount(0);
    await expect(page.locator('main h1')).not.toBeEmpty();
    expect(new URL(page.url()).origin).toBe(new URL(REAL_ADMIN).origin);
  }
  for (const path of [customers ? '/en/login' : '/en/account/sign-in', '/en/account']) {
    await page.goto(SITE_ORIGIN + path);
    await expect(page).toHaveURL(SITE_ORIGIN + '/en/account/profile');
    await expect(page.locator('bx-account-details')).toBeVisible();
  }
  await page.goto(new URL('profile', REAL_ADMIN).href);
  await expect(page.locator('bx-admin-profile')).toBeVisible();
  await page.route('**/api/me', async route => {
    await route.fulfill({ response: await route.fetch({ url: `${API}/api/me` }) });
  });
  const response = await page.goto(`${SITE_ORIGIN}/en/styleguide`);

  expect(response?.status()).toBe(200);
  expect(await response?.text()).toContain('<bx-styleguide-layout');
  await expect(page.locator('bx-styleguide-layout h1')).toHaveText('Style guide');
  // The page may still ask /api/me when the test ends: do not let that pending fetch fail the run.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('A12 mail preview matches delivery and captures light desktop', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await signIn(page, admin);
  await gotoHydrated(page, '/de/styleguide/email?template=invitation&locale=de#shells-email');
  const section = page.locator('#shells-email');
  await section.locator('[data-testid="mail-template"] select').selectOption('invitation');
  await section.locator('[data-testid="mail-locale"] select').selectOption('de');
  // The section holds further mail-preview examples (#1475): this journey is about the picker example.
  const iframe = section
    .locator('.part')
    .filter({ has: page.locator('[data-testid="mail-template"]') })
    .locator('[data-testid="email-frame"]');
  await expect(iframe).toHaveAttribute('srcdoc', /invitation\?token=synthetic-preview/);
  await expect(iframe).toHaveAttribute('sandbox', '');
  // Read the server HTML from the parent document: response bodies can disappear on a frame navigation.
  const preview = (await iframe.getAttribute('srcdoc')) ?? '';
  expect(preview).toContain('<html lang="de">');
  expect(preview).toContain('https://example.invalid/admin/invitation?token=synthetic-preview');
  const delivered = (await mailsTo(member.email))[0];
  expect(delivered).toBeDefined();
  const realHtml = await mailPart(delivered?.id ?? '', 'html');
  const structures: string[][] = [];

  for (const [source, html] of [
    ['preview', preview],
    ['smtp4dev', realHtml],
  ] as const) {
    // Parse the controlled mail markup in Node without accessing the sandboxed document.
    expect(html, source).not.toMatch(/<script\b/i);
    expect(html, source).toMatch(/<table\b[^>]*class="mail-frame"/i);
    const columns = [
      ...html.matchAll(
        /<(\w+)\b([^>]*class="[^"]*\bfooter-column\b[^"]*"[^>]*)>([\s\S]*?)<\/\1\s*>/gi,
      ),
    ];
    const structure = columns.map(column => {
      const tag = column[1]?.toUpperCase();
      const width = /\bwidth="([^"]*)"/i.exec(column[2] ?? '')?.[1];
      const strongCount = [...(column[3] ?? '').matchAll(/<strong\b/gi)].length;

      return `${tag}:${width}:${strongCount}`;
    });
    // The legal heading is optional when no public base URL is configured.
    expect(structure, source).toEqual([
      'TD:34%:1',
      'TD:36%:1',
      expect.stringMatching(/^TD:30%:\d+$/),
    ]);
    structures.push(structure);

    // The delivered mail keeps its inline styles, which a frame inside the admin would inherit the nonce policy for.
    // It is captured in a blank page with an own sandboxed frame instead; the admin policy stays untouched.
    const host = source === 'preview' ? page : await page.context().newPage();
    if (host !== page) {
      await host.setContent(
        '<!doctype html><body style="margin:0"><iframe sandbox="" title="Delivered mail" style="border:0;box-sizing:border-box"></iframe></body>',
      );
    }
    const frame = host === page ? iframe : host.locator('iframe');
    // The load listener belongs to the iframe element in the parent document, never the frame's window.
    await frame.evaluate(
      (element, document) =>
        new Promise<void>(resolve => {
          element.addEventListener('load', () => resolve(), { once: true });
          element.setAttribute('srcdoc', document);
        }),
      html,
    );
    for (const width of [640]) {
      await host.setViewportSize({ width: 1440, height: 1200 });
      await frame.evaluate((element, pixels) => {
        element.style.width = `${pixels}px`;
        element.style.maxWidth = 'none';
        // Leave room for the stacked footer without measuring the sandboxed document.
        // The frame fits its content by itself (bxMailFit sets an inline height, #1475): set the height the same way.
        const height = pixels < 600 ? 1800 : 1200;
        element.setAttribute('height', String(height));
        element.style.height = `${height}px`;
      }, width);
      for (const scheme of ['light'] as const) {
        await host.emulateMedia({ colorScheme: scheme });
        const clip = await frame.evaluate(async element => {
          await new Promise<void>(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
          const rect = element.getBoundingClientRect();

          return {
            x: rect.x + scrollX,
            y: rect.y + scrollY,
            width: rect.width,
            height: rect.height,
            scale: 1,
          };
        });
        expect(clip.width).toBe(width);
        expect(clip.height).toBeGreaterThanOrEqual(width < 600 ? 1800 : 1200);
        // Playwright screenshots prepare every frame with injected script, including sandboxed about:blank.
        // Chromium's capture command draws the same pixels without running script in the mail document.
        const session = await host.context().newCDPSession(host);
        try {
          const { data } = await session.send('Page.captureScreenshot', {
            format: 'png',
            clip,
            captureBeyondViewport: true,
          });
          await test.info().attach(`mail-${source}-${width}-${scheme}.png`, {
            body: Buffer.from(data, 'base64'),
            contentType: 'image/png',
          });
        } finally {
          await session.detach();
        }
      }
    }
    if (host !== page) await host.close();
  }
  expect(structures[0]).toEqual(structures[1]);
});

interface MailAccountView {
  version: number;
  label: string;
  fromName: string;
  replyMode: string;
  copyMode: string;
  sentFolder: string;
  paused: boolean;
  signature: Record<string, string>;
  smtp: {
    host: string;
    port: number;
    encryption: string;
    username: string;
    verified: boolean;
    activated: boolean;
  };
  imap: {
    host: string;
    port: number;
    encryption: string;
    username: string;
    hasPassword: boolean;
    verified: boolean;
  };
}

type Transport = Pick<MailAccountView['imap'], 'host' | 'port' | 'encryption' | 'username'> & {
  password?: string;
};

/** The body of `PUT /api/admin/mail-account` from the read view: SMTP and its password unchanged, IMAP as given. */
function accountBody(
  view: MailAccountView,
  imap: Transport,
  copy: Pick<MailAccountView, 'copyMode' | 'sentFolder'>,
): Record<string, unknown> {
  const { host, port, encryption, username } = view.smtp;

  return {
    version: view.version,
    label: view.label,
    fromName: view.fromName,
    replyMode: view.replyMode,
    paused: view.paused,
    signature: view.signature,
    copyMode: copy.copyMode,
    sentFolder: copy.sentFolder,
    smtp: { host, port, encryption, username },
    imap,
  };
}

interface OutboxMail {
  sending: string;
  filing: string;
  messageId: string;
  folder: string | null;
  uid: number | null;
  timeline: { dimension: string; state: string; reason: string | null }[];
}

/** Opens a mail from E-mail → Outbox (on a tab when given) and waits for its detail. */
async function openOutboxMail(page: Page, id: string, tab?: RegExp): Promise<void> {
  await navigateIn(page, adminText('admin.moduleNames.email'), adminText('mail.title'));
  if (tab) await page.getByRole('tab', { name: tab }).click();
  // The row link exists in the table and in the card layout; either opens the detail.
  await page.locator(`bx-admin-outbox a.row-link[href*="/email/outbox/${id}"]`).first().click();
  await expect(page.getByRole('link', { name: adminText('mail.detail.back') })).toBeVisible();
}

// A15 (#1669): the mail account against the persona mailboxes of the stack (MAIL_PERSONAS=1, set by both CI E2E shards,
// which run only for the nightly, release and ci:full scope; untagged, so never in the PR smoke subset, and the dormant
// gate has its own specs). Real SMTP AUTH and IMAP LOGIN/LIST, a test mail captured by its Message-ID in the intended
// persona mailbox only, its Sent copy filed by IMAP APPEND, and an interrupted filing recovered by "Save the copy again"
// without a second SMTP submission. The interruption is bounded: the workers are held so that SMTP and filing are two
// separate steps, the sink is stopped for the filing step only and started again within SINK_DOWN_MS. The Admin mailbox
// password is visible on the account page. Keep it out of assertions and artifacts and scan logs below.
const SINK_DOWN_MS = 30_000;

test('A15 mail account: verify SMTP and IMAP, file the Sent copy, recover an interrupted filing without sending again', async ({
  page,
}) => {
  test.skip(
    process.env['MAIL_PERSONAS'] !== '1',
    'needs the persona mailboxes of the stack (MAIL_PERSONAS=1, both CI E2E shards)',
  );
  test.setTimeout(240_000);
  const persona = personas();

  remember(persona.adminPassword);
  const api = await apiSession(admin);
  const read = async <T>(path: string): Promise<T> => {
    const answer = await api.get(`${API}${path}`);

    expect(answer.status(), path).toBe(200);

    return (await answer.json()) as T;
  };
  const mail = (id: string): Promise<OutboxMail> => read<OutboxMail>(`/api/admin/outbox/${id}`);
  // One message at a time until this mail moved; another queued message may come first.
  const consumeUntil = async (moved: () => Promise<boolean>): Promise<void> => {
    for (let message = 0; message < 5 && !(await moved()); message++) consumeOne();
    expect(await moved(), 'the held queue delivered this mail').toBe(true);
  };
  // Set-up left the one mail account as the Admin persona's mailbox on this sink, SMTP and IMAP verified by the product's
  // own checks; the Sent copy stays the operator's choice (docs/communication-mail-account.md).
  expect(await read<MailAccountView>('/api/admin/mail-account?view=status')).toMatchObject({
    copyMode: 'none',
    sentFolder: 'Sent',
    smtp: {
      host: SINK.host,
      port: SINK.smtpPort,
      username: persona.admin,
      verified: true,
      activated: true,
    },
    imap: {
      host: SINK.host,
      port: SINK.imapPort,
      username: persona.admin,
      hasPassword: true,
      verified: true,
    },
  });

  try {
    // The test recipients are the operator routes; route them to the personas as the persona fixture command does.
    const current = await read<Record<string, unknown>>('/api/admin/operator');
    const routed = await api.put(`${API}/api/admin/operator`, {
      data: {
        ...current,
        contactRecipients: [persona.contact],
        systemRecipients: [persona.admin],
        moderationRecipients: [persona.editorial],
      },
    });

    expect(routed.status(), await routed.text()).toBe(200);
    await signIn(page, admin);
    const smtp = page.locator('section[aria-labelledby="mail-smtp"]');
    const imap = page.locator('section[aria-labelledby="mail-imap"]');
    const testMail = page.locator('form.test-form');
    const save = async (): Promise<void> => {
      const saved = page.waitForResponse(
        response =>
          response.request().method() === 'PUT' &&
          response.url().endsWith('/api/admin/mail-account'),
      );

      await page
        .getByRole('button', {
          name: adminText('admin.profile.save'),
          exact: true,
          disabled: false,
        })
        .click();
      expect((await saved).status()).toBe(200);
    };
    const send = async (button: string): Promise<string> => {
      const queued = page.waitForResponse(
        response =>
          response.request().method() === 'POST' &&
          response.url().endsWith('/api/admin/mail-account/test-mail'),
      );

      await testMail
        .getByLabel(adminText('admin.communication.testRecipient'))
        .selectOption(persona.editorial);
      await testMail.getByRole('button', { name: button, exact: true }).click();
      const answer = await queued;
      const body = (await answer.json()) as { intentId: string; status: string };

      expect([answer.status(), body.status]).toEqual([202, 'queued']);

      return body.intentId;
    };

    await test.step('E-mail › Settings: the IMAP login entered again, SMTP and IMAP verified, filed through IMAP', async () => {
      await navigateIn(
        page,
        adminText('admin.moduleNames.email'),
        `${adminText('admin.nav.settings')}, ${adminText('admin.moduleSettings.email')}`,
        adminText('admin.moduleSettings.email'),
      );
      // What set-up left, as the page shows it (the guide, Part B step 2).
      await expect(page.getByText(adminText('admin.communication.activated'))).toBeVisible();
      await expect(smtp.locator('p.status')).toHaveText(
        `${adminText('admin.communication.verified')} · ${adminText('admin.communication.passwordStored')}`,
      );
      await expect(imap.locator('p.status')).toHaveText(
        `${adminText('admin.communication.verified')} · ${adminText('admin.communication.passwordStored')}`,
      );
      // An operator starts the IMAP login over, as after a provider change: clear it, save, enter it again. From
      // this save on the account is the operator's, and set-up never writes it again. SMTP stays as set-up stored it.
      await imap.getByLabel(adminText('admin.communication.host')).fill('');
      await imap.getByLabel(adminText('admin.communication.username')).fill('');
      await imap
        .getByRole('button', { name: adminText('admin.communication.clearPassword') })
        .click();
      await save();
      await expect(imap.locator('p.status')).toHaveText(
        `${adminText('admin.communication.notVerified')} · ${adminText('admin.communication.noPassword')}`,
      );
      await imap.getByLabel(adminText('admin.communication.host')).fill(SINK.host);
      await imap.getByLabel(adminText('admin.communication.port')).fill(String(SINK.imapPort));
      await imap.getByLabel(adminText('admin.communication.encryption')).selectOption('none');
      await imap.getByLabel(adminText('admin.communication.username')).fill(persona.admin);
      await save();
      await expect(imap.locator('p.status')).toHaveText(
        `${adminText('admin.communication.notVerified')} · ${adminText('admin.communication.noPassword')}`,
      );
      const canary = 'canary-imap-2134';
      remember(canary);
      await imap.getByLabel(adminText('auth.password.new')).fill(canary);
      await save();
      await page.reload();
      await expect(imap.locator('output')).toHaveText(canary);
      await expect(imap.getByLabel(adminText('auth.password.new'))).toHaveValue('');
      for (const locale of ENABLED_LOCALES) {
        const response = await fetch(`${SITE_ORIGIN}/${locale}`);
        expect(response.ok).toBe(true);
        const html = await response.text();
        const reversed = [...canary].reverse().join('');
        for (const variant of [canary, reversed, btoa(canary), btoa(reversed)]) {
          expect(html.includes(variant), `${locale} leaks a mailbox credential`).toBe(false);
        }
      }
      const saved = await read<MailAccountView>('/api/admin/mail-account?view=status');
      const cookie = (await api.storageState()).cookies
        .map(({ name, value }) => `${name}=${value}`)
        .join('; ');
      const secret = await fetch(`${API}/api/admin/mail-account`, {
        method: 'PUT',
        headers: { Origin: SITE_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(
          accountBody(
            saved,
            {
              host: saved.imap.host,
              port: saved.imap.port,
              encryption: saved.imap.encryption,
              username: saved.imap.username,
              password: persona.adminPassword,
            },
            saved,
          ),
        ),
      });

      expect(secret.status, 'the IMAP password is stored').toBe(200);
      await page.reload();
      await expect(imap.locator('p.status')).toHaveText(
        `${adminText('admin.communication.notVerified')} · ${adminText('admin.communication.passwordStored')}`,
      );

      await page
        .getByRole('button', { name: adminText('admin.communication.verifyActivate') })
        .click();
      await expect(
        page.getByText(adminText('admin.communication.verifiedActivated')),
      ).toBeVisible();
      await expect(
        page.getByRole('list', { name: adminText('admin.communication.stageResults') }),
      ).toContainText(adminText('admin.communication.stages.auth.passed'));
      const verified = page.waitForResponse(response =>
        response.url().endsWith('/api/admin/mail-account/verify-imap'),
      );

      await page.getByRole('button', { name: adminText('mail.verifyImap'), exact: true }).click();
      const answer = (await (await verified).json()) as Record<string, unknown>;

      // LOGIN and LIST found the Sent folder; APPEND stays unproven until a filing gives evidence: the answer says so
      // explicitly, and the page explains it at once, without a reload.
      expect(answer).toMatchObject({
        verified: true,
        folders: ['INBOX', 'Sent'],
        detectedSent: 'Sent',
        errorCode: null,
      });
      expect(answer).toHaveProperty('canAppend', null);
      await expect(page.getByText(adminText('mail.imapVerified'))).toBeVisible();
      await expect(page.getByText(adminText('mail.appendUntested'), { exact: true })).toBeVisible();
      await expect(imap.locator('p.status')).toHaveText(
        `${adminText('admin.communication.verified')} · ${adminText('admin.communication.passwordStored')}`,
      );

      // As the guide says: choose the copy mode, then the Sent folder from the folders the check listed.
      await page.getByRole('combobox', { name: adminText('mail.copyMode') }).selectOption('imap');
      await page.getByRole('combobox', { name: adminText('mail.sentFolder') }).selectOption('Sent');
      await save();
      expect(
        await read<{ copyMode: string; sentFolder: string }>('/api/admin/mail-account?view=status'),
      ).toMatchObject({ copyMode: 'imap', sentFolder: 'Sent' });
    });

    await test.step('a test mail: queued, accepted, only in the Editorial INBOX, its copy stored in the Admin Sent folder', async () => {
      const id = await send(adminText('admin.communication.testSend'));

      await expect(
        testMail.getByText(adminText('admin.communication.testStatus.accepted')),
      ).toBeVisible({
        timeout: 20_000,
      });
      await expect.poll(async () => (await mail(id)).filing, { timeout: 30_000 }).toBe('stored');
      const stored = await mail(id);

      expect([stored.sending, stored.folder, stored.uid !== null && stored.uid > 0]).toEqual([
        'accepted',
        'Sent',
        true,
      ]);
      expect(await locate(stored.messageId)).toEqual({
        'Default/INBOX': 0,
        'Default/Sent': 1,
        'Editorial/INBOX': 1,
        'Editorial/Sent': 0,
        'Contact/INBOX': 0,
        'Contact/Sent': 0,
      });
      await openOutboxMail(page, id);
      const timeline = page.locator('bx-admin-outbox-detail .timeline');

      await expect(timeline).toContainText(adminText('mail.step.accepted'));
      await expect(timeline).toContainText(adminText('mail.step.copy.stored'));
      await page
        .locator('bx-admin-outbox-detail summary', { hasText: adminText('mail.technical') })
        .click();
      await expect(
        page
          .locator('bx-admin-outbox-detail .facts div')
          .filter({ has: page.locator('dt', { hasText: adminText('mail.detail.copyNumber') }) })
          .locator('dd'),
      ).toHaveText(String(stored.uid));
    });

    await test.step('the sink stops after SMTP acceptance: the copy stays unknown until "Save the copy again" files it once', async () => {
      await navigateIn(
        page,
        adminText('admin.moduleNames.email'),
        `${adminText('admin.nav.settings')}, ${adminText('admin.moduleSettings.email')}`,
        adminText('admin.moduleSettings.email'),
      );
      releaseWorkers = await holdWorkers();
      const id = await send(adminText('admin.communication.testSend'));

      // Nothing moves while the workers are held: SMTP is the next step on its own.
      await expect(
        testMail.getByText(adminText('admin.communication.testStatus.queued')),
      ).toBeVisible();
      await consumeUntil(async () => (await mail(id)).sending === 'accepted');
      await expect(
        testMail.getByText(adminText('admin.communication.testStatus.accepted')),
      ).toBeVisible({
        timeout: 20_000,
      });
      const { messageId } = await mail(id);
      const delivered = {
        'Default/INBOX': 0,
        'Default/Sent': 0,
        'Editorial/INBOX': 1,
        'Editorial/Sent': 0,
        'Contact/INBOX': 0,
        'Contact/Sent': 0,
      };

      expect(await locate(messageId)).toEqual(delivered);

      sinkStopped = true;
      await setSinkRunning(false);
      const stopped = Date.now();

      await consumeUntil(async () => (await mail(id)).filing === 'unknown');
      await setSinkRunning(true);
      sinkStopped = false;
      expect(Date.now() - stopped, 'the sink was down for at most the fixed wait').toBeLessThan(
        SINK_DOWN_MS,
      );
      await expect.poll(imapGreets, { timeout: 15_000 }).toBe(true);
      releaseWorkers();
      releaseWorkers = undefined;
      worker = startWorker();

      // The sink is back and the workers run: the uncertain lookup stays unknown until evidence resolves it.
      await openOutboxMail(page, id, labelPattern(adminText('mail.view.copy')));
      const detail = page.locator('bx-admin-outbox-detail');
      const timeline = detail.locator('.timeline');

      await expect(timeline).toContainText(adminText('mail.step.accepted'));
      await expect(timeline).toContainText(adminText('mail.step.copy.unknown'));
      await expect(page.locator('.page-header bx-badge')).toHaveText(adminText('mail.state.sink'));
      expect((await mail(id)).filing).toBe('unknown');
      await detail.getByRole('button', { name: adminText('mail.detail.archiveRetry') }).click();
      const dialog = page.getByRole('dialog', { name: adminText('mail.detail.confirmArchive') });

      await expect(dialog).toContainText(
        messagePattern('mail.detail.archiveExplanation', 'subject'),
      );
      const retried = page.waitForResponse(response =>
        response.url().endsWith(`/api/admin/outbox/${id}/archive-retry`),
      );

      await dialog
        .getByRole('button', { name: adminText('mail.archiveConfirm'), exact: true })
        .click();
      expect((await retried).status()).toBe(202);
      await expect(page.getByText(adminText('mail.detail.archiveQueued'))).toBeVisible();
      await expect.poll(async () => (await mail(id)).filing, { timeout: 30_000 }).toBe('stored');
      const recovered = await mail(id);

      // One SMTP submission in total (one acceptance, one delivered copy) and one final copy in Sent.
      expect(
        recovered.timeline.filter(
          event => event.dimension === 'sending' && event.state === 'accepted',
        ),
      ).toHaveLength(1);
      expect(
        recovered.timeline.filter(event => event.dimension === 'filing').map(event => event.state),
      ).toEqual(['pending', 'storing', 'unknown', 'pending', 'storing', 'storing', 'stored']);
      expect(await locate(messageId)).toEqual({ ...delivered, 'Default/Sent': 1 });
      await page.reload();
      await expect(timeline).toContainText(adminText('mail.step.copy.stored'));
      await expect(detail.getByText(adminText('mail.alert.copy'))).toHaveCount(0);
    });
  } finally {
    releaseWorkers?.();
    if (releaseWorkers) worker = startWorker();
    releaseWorkers = undefined;
    if (sinkStopped) await setSinkRunning(true);
    sinkStopped = false;
    // The account (copying off, no IMAP) and the operator routes come back with the rows in afterAll.
    await api.dispose();
  }
});

// R-95-37, R-95-70: last, over everything the admin journeys wrote. The logs of the stack (in var/ the backend, worker
// and dev servers and the workers the tests started, in backend/var/log the application channels) hold none of the
// passwords, session cookies, reset or invitation tokens used, and no link token at all.
test('A10 logs: no log of the job contains a password, a session id or a link token', () => {
  const logs = [join(ROOT, 'var'), join(ROOT, 'backend', 'var', 'log')].flatMap(dir =>
    existsSync(dir)
      ? readdirSync(dir)
          .filter(name => name.endsWith('.log'))
          .map(name => join(dir, name))
      : [],
  );
  const secrets = remembered();

  expect(secrets.length, 'secrets noted by the journeys').toBeGreaterThan(10);
  expect(logs.length).toBeGreaterThan(2);

  for (const file of logs) {
    const log = readFileSync(file, 'utf8');
    const leaked = secrets.filter(secret => log.includes(secret));

    expect(leaked.length, `${file} contains ${leaked.length} secret(s)`).toBe(0);
    expect(log, file).not.toMatch(/(?:reset-password|invitation)\?token=[A-Za-z0-9_-]{20}/);
  }
});
