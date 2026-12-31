import { randomBytes } from 'node:crypto';

import { expect, type Page } from '@playwright/test';

import { gotoHydrated, test, waitForHydration } from '../helpers/browser';
import { visitWithEarlyInput } from '../helpers/early-form';
import { readModuleStates, setModuleActive, withActiveModule } from '../helpers/modules';
import {
  logLinesSince,
  logSizes,
  resetLimits,
  resetMailBudgetWindow,
  sql,
  startWorker,
  stopWorker,
  workerRunning,
} from '../helpers/native';
import {
  API,
  address,
  apiSession,
  createAdmin,
  joinApps,
  navigateIn,
  REAL_ADMIN,
  remember,
  SITE_ORIGIN,
  signIn,
  submitSignIn,
} from '../helpers/real-admin';
import { capture, MAIL_DELIVERY_TIMEOUT, type Mail, mailPart } from '../helpers/smtp4dev';
import { waitForTable } from '../helpers/table';

import { accountAreaJourney } from './customer-account-area';
import { customerAdminJourney } from './customer-admin-journey';

// Requires the test installation override in docs/customer-account.md. No fixture grants Customer rights.
// A single native journey owns the settings and limiter state, as the existing admin journeys do.
// Build-outs need not enable that override or the starter's en/de/pl locales.
test.use({ trace: 'off', video: 'off', screenshot: 'off' });

const languages = [
  {
    locale: 'en',
    root: 'account',
    login: 'sign-in',
    register: 'register',
    confirm: 'confirm-address',
    signIn: 'Sign in',
    create: 'New here? Create an account',
    title: 'Create your account',
    sent: 'Check your mail',
    confirmTitle: 'Confirm your e-mail address',
    confirmButton: 'Confirm and create account',
    signOut: 'Sign out',
  },
  {
    locale: 'de',
    root: 'konto',
    login: 'anmelden',
    register: 'registrieren',
    confirm: 'adresse-bestaetigen',
    signIn: 'Anmelden',
    create: 'Neu hier? Konto erstellen',
    title: 'Konto erstellen',
    sent: 'Prüfen Sie Ihr Postfach',
    confirmTitle: 'E-Mail-Adresse bestätigen',
    confirmButton: 'Bestätigen und Konto erstellen',
    signOut: 'Abmelden',
  },
  {
    locale: 'pl',
    root: 'konto',
    login: 'logowanie',
    register: 'rejestracja',
    confirm: 'potwierdz-adres',
    signIn: 'Zaloguj się',
    create: 'Pierwsza wizyta? Utwórz konto',
    title: 'Utwórz konto',
    sent: 'Sprawdź pocztę',
    confirmTitle: 'Potwierdź adres e-mail',
    confirmButton: 'Potwierdź i utwórz konto',
    signOut: 'Wyloguj się',
  },
] as const;
type Language = (typeof languages)[number];
const secrets: string[] = [];

function record(...values: string[]): void {
  secrets.push(...values);
  remember(...values);
}

const accountPath = (language: Language, task: string): string =>
  `/${language.locale}/${language.root}/${task}`;

async function enter(page: Page, language: Language): Promise<void> {
  await gotoHydrated(page, `/${language.locale}`);
  await page.getByRole('banner').getByRole('link', { name: language.signIn, exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === accountPath(language, language.login));
  await waitForHydration(page);
  await expect(page.locator('main h1')).toHaveText(language.signIn);
  await expect(page.getByRole('banner').locator('nav, bx-account-entry')).toHaveCount(0);
}

async function register(page: Page, language: Language, email: string): Promise<string> {
  const form = page.locator('bx-customer-register');
  await page.getByRole('link', { name: language.create, exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === accountPath(language, language.register));
  await expect(page.locator('main h1')).toHaveText(language.title);
  await expect(form.locator('input[type="password"]')).toHaveCount(0);
  const fields = [
    ['name', 'Ada Lovelace'],
    ['email', email],
  ] as const;
  await visitWithEarlyInput(page, page.url(), async () => {
    for (const [name, value] of fields) {
      try {
        await form.locator(`input[name="${name}"]`).fill(value);
      } catch {
        // Playwright's fill error includes the supplied value in its call log.
        throw new Error(`Registration ${name} fill failed`);
      }
    }
  });
  for (const [name, value] of fields) {
    expect(
      (await form.locator(`input[name="${name}"]`).inputValue()) === value,
      `Registration ${name} field holds the filled value before submit`,
    ).toBe(true);
  }
  await form.locator('button[type="submit"]').click();
  await expect(page.locator('main h1')).toHaveText(language.sent, {
    timeout: MAIL_DELIVERY_TIMEOUT,
  });
  return (await form.innerText()).trim();
}

/** Customer addresses use the Admin catch-all INBOX; Sent copies are separate from received mail. */
async function waitForCustomerMails(email: string, count: number): Promise<Mail[]> {
  const received = async (): Promise<Mail[]> =>
    (await capture('Default', 'INBOX')).filter(mail => (mail.headers['to'] ?? '').includes(email));
  await expect
    .poll(async () => (await received()).length, {
      message: `The catch-all INBOX holds ${count} customer mail(s)`,
      timeout: MAIL_DELIVERY_TIMEOUT,
      intervals: [500, 1000],
    })
    .toBe(count);
  return received();
}

async function mailLink(email: string, count: number, path: string): Promise<string> {
  const messages = await waitForCustomerMails(email, count);
  for (const mail of messages) {
    const text = await mailPart(mail.id, 'plaintext');
    const link = new RegExp(`https?://[^\\s<>]*${path}\\?token=[A-Za-z0-9_-]+`).exec(text)?.[0];
    if (link) {
      expect(new URL(link).origin).toBe(SITE_ORIGIN);
      record(new URL(link).searchParams.get('token') ?? '');
      return link;
    }
  }
  throw new Error('The local sink has no mail with the expected localized account link.');
}

async function login(page: Page, email: string, password: string): Promise<void> {
  const form = page.locator('bx-customer-sign-in');
  const locale = new URL(page.url()).pathname.split('/')[1];
  await expect(form.locator('a[href^="/admin/login"]')).toHaveAttribute(
    'href',
    `/admin/login?lang=${locale}`,
  );
  await form.locator('input[type="email"]').fill(email);
  await form.locator('input[type="password"]').fill(password);
  await form.locator('button[type="submit"]').click();
}

async function signedIn(page: Page, language: Language, email: string): Promise<void> {
  await expect(page).toHaveURL(
    url =>
      url.origin === SITE_ORIGIN &&
      url.pathname === accountPath(language, language.locale === 'en' ? 'profile' : 'profil') &&
      url.search === '' &&
      url.hash === '',
  );
  const entry = page.getByRole('banner').locator('bx-account-entry');
  await expect(entry.locator('bx-avatar:visible')).toContainText('AL');
  await expect(page.locator('bx-account-details')).toContainText(email);
  expect(await entry.innerHTML()).not.toContain(email);
  const html = await page.request.get(page.url());
  expect(html.status()).toBe(200);
  const anonymousHtml = await html.text();
  expect(anonymousHtml).not.toContain(email);
  expect(anonymousHtml).not.toContain('Ada Lovelace');
  await entry.getByRole('button').click();
  await expect(page.getByRole('menu')).toContainText('Ada Lovelace');
  await expect(page.getByRole('menuitem', { name: language.signOut, exact: true })).toBeVisible();
}

async function signOut(page: Page, language: Language): Promise<void> {
  await page.getByRole('menuitem', { name: language.signOut, exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === accountPath(language, language.login));
  await expect(page.locator('bx-customer-sign-in h1')).toHaveText(language.signIn);
  const banner = page.getByRole('banner');
  await expect(banner.locator('bx-account-entry')).toHaveCount(0);
  await banner.locator('a.brand').click();
  await expect(page).toHaveURL(url => url.pathname === `/${language.locale}`);
  await expect(banner.getByRole('link', { name: language.signIn, exact: true })).toBeVisible();
}

test('Customers can open Addresses and staff can open Customers', {
  tag: ['@starter-demo', '@smoke', '@legacy-invitation'],
}, async ({ page }) => {
  const attempt = randomBytes(8).toString('hex');
  const email = address('smoke-customer-' + attempt);
  const password = 'Customer-' + randomBytes(18).toString('base64url');
  resetLimits();
  resetMailBudgetWindow([email]);
  const admin = createAdmin('smoke-operator-' + attempt);
  const api = await apiSession(admin);
  const worker = workerRunning() ? undefined : startWorker();
  try {
    await withActiveModule(api, API, test.info(), 'customers', async available => {
      expect(available).toBe(true);
      // Only the installation without the new area serves Identity invitations on this path.
      const modules = await readModuleStates(api, API);
      test.skip(
        modules.some(module => module.id === 'customer_account' && module.available),
        'Requires the Identity invitation endpoint.',
      );
      const invitation = await api.post(API + '/api/admin/customers/invitations', {
        data: { email, locale: 'en', displayName: 'Ada Lovelace' },
      });
      expect(invitation.status()).toBe(201);
      record(email, password);
      await gotoHydrated(page, await mailLink(email, 1, '/en/account/invitation'));
      await page.getByLabel('New password').fill(password);
      await page.getByRole('button', { name: 'Set password', exact: true }).click();
      await expect(page.locator('bx-customer-sign-in')).toBeVisible();

      await enter(page, languages[0]);
      await login(page, email, password);
      await signedIn(page, languages[0], email);
      await page.keyboard.press('Escape');
      await page
        .locator('bx-account-layout .aside')
        .getByRole('link', { name: 'Addresses' })
        .click();
      await expect(page.locator('bx-addresses')).toBeVisible();
      await page.locator('bx-account-area').getByRole('button', { name: 'Sign out' }).click();
      await expect(page.locator('bx-customer-sign-in')).toBeVisible();

      await signIn(page, admin);
      await navigateIn(page, 'Customers', 'Customers');
      const directory = page.locator('bx-person-list');
      await expect(directory).toBeVisible();
      // At 1280 px the list shows cards: its columns need more room beside the sidebar.
      await page.setViewportSize({ width: 1440, height: 1000 });
      await directory.locator('bx-search-field input').fill(email);
      const table = await waitForTable(directory);
      // The search leaves this customer alone in the list; an earlier attempt has left one with the same name.
      await expect(table.locator('tbody tr')).toHaveCount(1);
      await expect(table).toContainText(email);
      const customer = table.getByRole('link', { name: 'Ada Lovelace', exact: true });
      await expect(customer).toHaveAttribute('href', /\/customers\/legacy\/[0-9a-f-]{36}/);
    });
  } finally {
    await api.dispose();
    if (worker) await stopWorker(worker);
  }
});

test('C1 customer registration, confirmation, entry, recovery and policy in en/de/pl', {
  tag: ['@starter-demo', '@customer-account'],
}, async ({ page, browser }) => {
  test.setTimeout(360_000);
  const attempt = `${test.info().retry}-${randomBytes(8).toString('hex')}`;
  process.env['PLAYWRIGHT_NO_COPY_PROMPT'] = '1';
  secrets.length = 0;
  const logsBefore = logSizes();
  let tokenReferrers = 0;
  page.on('request', request => {
    if ((request.headers()['referer'] ?? '').includes('token=')) tokenReferrers += 1;
  });
  resetLimits();
  resetMailBudgetWindow([
    ...languages.map(language => address(`customer-${language.locale}-${attempt}`)),
    address(`customer-email-changed-${attempt}`),
    address(`customer-invited-${attempt}`),
    address(`customer-policy-${attempt}`),
  ]);
  expect(sql('SELECT budget_mails_per_hour FROM settings')[0]?.['budget_mails_per_hour']).toBe(25);
  const admin = createAdmin(`customer-policy-${attempt}`);
  const api = await apiSession(admin);
  const modules = await readModuleStates(api, API);
  const previous = modules.find(module => module.id === 'customers');
  expect(
    previous?.available,
    'Start the native test installation with --e2e (APP_MODULES_OVERRIDE), as described in docs/customer-account.md.',
  ).toBe(true);
  // Registration policy is editable only where the customer area is installed.
  const area = modules.find(module => module.id === 'customer_account');
  if (!area?.available) {
    await api.dispose();
    test.skip(true, 'Requires the customer area registration settings.');
  }
  let savedSettings: { registration: string; accountHeaderLink: boolean } | undefined;
  const worker = workerRunning() ? undefined : startWorker();
  const staffContext = await browser.newContext({ baseURL: SITE_ORIGIN });
  const staff = await staffContext.newPage();
  await staff.clock.install();
  const changeModule = async (active: boolean): Promise<void> => {
    expect(
      (
        await api.put(`${API}/api/admin/modules/customers`, { data: { active, confirmed: true } })
      ).status(),
    ).toBe(200);
  };
  try {
    // Verify the platform account routes before enabling customer management.
    await changeModule(false);
    await signIn(staff, admin);
    const accountPage = await staff.context().newPage();
    try {
      await gotoHydrated(accountPage, SITE_ORIGIN + '/en/account');
      await expect(accountPage.locator('bx-account-details')).toContainText(admin.email);
      await gotoHydrated(accountPage, SITE_ORIGIN + '/en/account/security');
      await expect(accountPage.locator('bx-signed-in-devices .device').first()).toBeVisible();
      await gotoHydrated(accountPage, SITE_ORIGIN + '/en/account/privacy');
      await expect(accountPage.getByRole('button', { name: 'Download my data' })).toBeVisible();
      await expect(accountPage.getByRole('button', { name: 'Close my account' })).toHaveCount(0);
    } finally {
      await accountPage.close();
    }
    await changeModule(true);
    await setModuleActive(api, API, 'customer_account', true);
    const response = await api.get(API + '/api/admin/modules/customers/settings');
    expect(response.status()).toBe(200);
    savedSettings = (await response.json()) as { registration: string; accountHeaderLink: boolean };
    await staff.reload();
    await navigateIn(staff, 'Customers', 'Settings, Customer settings', 'Customer settings');
    const mode = async (name: string): Promise<void> => {
      await navigateIn(staff, 'Customers', 'Settings, Customer settings', 'Customer settings');
      await staff.getByRole('radio', { name, exact: true }).check();
      const saved = staff.waitForResponse(
        response =>
          new URL(response.url()).pathname === '/api/admin/modules/customers/settings' &&
          response.request().method() === 'PUT',
      );
      await staff
        .locator('bx-customer-module-switch')
        .getByRole('button', { name: 'Save', exact: true })
        .click();
      expect((await saved).status()).toBe(200);
      await expect(
        staff.locator('bx-customer-module-switch').getByText('No changes', { exact: true }),
      ).toBeVisible();
    };
    if (savedSettings.registration === 'open') await mode('Invitation only');
    await mode('Open');
    for (const language of languages) {
      resetLimits();
      const email = address(`customer-${language.locale}-${attempt}`);
      const password = `Customer-${randomBytes(18).toString('base64url')}`;
      record(email, password);
      await enter(page, language);
      const sent = await register(page, language, email);
      expect(
        sql('SELECT occasion, role FROM mail_intent WHERE address = ?', email),
        'Registration queues exactly its customer confirmation mail',
      ).toEqual([{ occasion: 'account-confirm', role: 'customer' }]);
      const link = await mailLink(email, 1, accountPath(language, language.confirm));
      const alias = new URL(link);
      alias.pathname = '/de/account/confirm-address';
      const redirect = await page.request.get(alias.href, { maxRedirects: 0 });
      expect(redirect.status()).toBe(301);
      expect(redirect.headers()['location']).toBe('/de/konto/adresse-bestaetigen' + alias.search);
      expect(await redirect.text()).toBe('');
      const confirmationPage = await gotoHydrated(page, link);
      expect(confirmationPage?.headers()['referrer-policy']).toBe('no-referrer');
      expect(confirmationPage?.headers()['cache-control']).toContain('no-store');
      await expect(page).toHaveURL(url => !url.searchParams.has('token'));
      await expect(page.locator('main h1')).toHaveText(language.confirmTitle);
      expect(sql('SELECT status, password_hash FROM app_user WHERE email = ?', email)).toEqual([
        { status: 'pending', password_hash: null },
      ]);
      await page.locator('input[autocomplete="new-password"]').fill(password);
      await page.getByRole('button', { name: language.confirmButton, exact: true }).click();
      await expect(page).toHaveURL(url => url.pathname === accountPath(language, language.login));
      expect(sql('SELECT status, profiles FROM app_user WHERE email = ?', email)).toEqual([
        { status: 'active', profiles: '["ROLE_CUSTOMER"]' },
      ]);
      const anonymous = await page.request.get(`${SITE_ORIGIN}/api/session`);
      expect(await anonymous.json()).toEqual({ authenticated: false });
      // Only this fresh anonymous form exercises submission before hydration.
      const confirmedUrl = page.url();
      await visitWithEarlyInput(page, confirmedUrl, async () => {
        await login(page, email, password);
        expect(page.url()).toBe(confirmedUrl);
      });
      await signedIn(page, language, email);
      if (language.locale === 'en') {
        await joinApps(page);
        // Serve the native admin below the website origin, as nginx does, so the real session channel is shared.
        await page.context().route(
          url => url.origin === SITE_ORIGIN && url.pathname.startsWith('/admin/'),
          async route => {
            const url = new URL(route.request().url());
            const target = new URL(url.pathname + url.search, REAL_ADMIN);
            await route.fulfill({ response: await route.fetch({ url: target.href }) });
          },
        );
        // Protected admin pages send a customer home without rendering or requesting admin data.
        const adminRequests: string[] = [];
        page.on('request', request => {
          if (new URL(request.url()).pathname.startsWith('/api/admin/'))
            adminRequests.push(request.url());
        });
        for (const path of ['', 'users']) {
          await page.goto(new URL(`${path}?lang=en`, REAL_ADMIN).href);
          await expect(page).toHaveURL(url => url.pathname === '/en');
          await waitForHydration(page);
          await expect(
            page.locator('bx-admin-login, bx-admin-forbidden, bx-admin-dashboard'),
          ).toHaveCount(0);
        }
        expect(adminRequests).toEqual([]);
        // Direct API probes use the same customer's cookie and expose only a generic problem.
        for (const path of ['/api/admin/users', '/api/admin/settings/identity']) {
          const denied = await page.request.get(`${SITE_ORIGIN}${path}`);
          expect(denied.status()).toBe(403);
          expect(await denied.json()).toEqual({
            type: 'about:blank',
            title: 'Forbidden',
            status: 403,
            detail: 'Access to this resource is not allowed.',
          });
        }
        const previousCustomer = await page.context().newPage();
        await gotoHydrated(previousCustomer, '/en/account');
        await expect(previousCustomer.locator('bx-account-details')).toBeVisible();
        await page.goto(SITE_ORIGIN + '/admin/login?lang=en');
        await expect(page.locator('bx-admin-login h1')).toBeVisible();
        expect(adminRequests).toEqual([]);
        await submitSignIn(page, admin);
        await expect(previousCustomer.locator('bx-account-details')).toContainText(admin.email);
        await expect(previousCustomer.locator('bx-account-details')).not.toContainText(email);
        await previousCustomer.close();
        const staffSession = await page.request.get(`${SITE_ORIGIN}/api/me`);
        const staffIdentity = (await staffSession.json()) as { email: string };
        expect(staffIdentity.email === admin.email).toBe(true);
        await gotoHydrated(page, '/en/account/sign-in');
        await expect(page).toHaveURL(url => url.pathname === '/en/account/profile');
        await expect(page.locator('bx-account-details')).toContainText(admin.email);
        await page
          .locator('bx-account-area')
          .getByRole('button', { name: 'Sign out', exact: true })
          .click();
        await expect(page).toHaveURL(/\/en\/account\/sign-in\?notice=signedOut/);
        // This form stays open while a second tab signs in as staff, then replaces that staff identity.
        const previousStaff = await page.context().newPage();
        await previousStaff.goto(SITE_ORIGIN + '/admin/login?lang=en');
        await submitSignIn(previousStaff, admin);
        await expect(previousStaff.locator('bx-admin-frame')).toBeVisible();
        await login(page, email, password);
        await expect(previousStaff.locator('bx-admin-frame')).toHaveCount(0);
        await expect(previousStaff.locator('bx-admin-login')).toBeVisible();
        await previousStaff.close();
        await gotoHydrated(page, '/en/account');
        await signedIn(page, language, email);
      }
      await signOut(page, language);
      if (language.locale !== 'en') continue;

      // Reset the account rate-limit windows before exercising repeat registration.
      resetLimits();
      await enter(page, language);
      expect(await register(page, language, email)).toBe(sent);
      const messages = await waitForCustomerMails(email, 2);
      const exists = [];
      for (const mail of messages) exists.push(await mailPart(mail.id, 'plaintext'));
      expect(exists.filter(text => text.includes('You already have an account.'))).toHaveLength(1);
      await page
        .getByRole('link', { name: 'Already have an account? Sign in', exact: true })
        .click();
      await page.getByRole('link', { name: 'Forgot your password?', exact: true }).click();
      await expect(page).toHaveURL(url => url.pathname === '/en/account/forgot-password');
      await page.locator('input[type="email"]').fill(email);
      await page.getByRole('button', { name: 'Send link', exact: true }).click();
      await expect(page.locator('main h1')).toHaveText('Check your inbox');
      const reset = await mailLink(email, 3, '/en/account/reset-password');
      const resetPage = await gotoHydrated(page, reset);
      expect(resetPage?.headers()['referrer-policy']).toBe('no-referrer');
      expect(resetPage?.headers()['cache-control']).toContain('no-store');
      await expect(page).toHaveURL(url => !url.searchParams.has('token'));
      const replacement = `Replacement-${randomBytes(18).toString('base64url')}`;
      record(replacement);
      await page.locator('input[autocomplete="new-password"]').fill(replacement);
      await page.getByRole('button', { name: 'Save password', exact: true }).click();
      await expect(page.locator('bx-customer-sign-in h1')).toHaveText('Sign in');
      await login(page, email, password);
      await expect(page.getByRole('alert')).toContainText('Sign-in failed');
      await expect(page.locator('input[type="password"]')).toHaveValue('');
      await login(page, email, replacement);
      await signedIn(page, language, email);
      await accountAreaJourney(page, browser, {
        attempt,
        email,
        password: replacement,
        mailLink,
        record,
        restore: async id => {
          const current = await api.get(
            `${API}/api/admin/legacy-customers/${encodeURIComponent(id)}`,
          );
          expect(current.status()).toBe(200);
          const customer = (await current.json()) as { version: number };
          const response = await api.post(
            `${API}/api/admin/legacy-customers/${encodeURIComponent(id)}/restore`,
            { data: { version: customer.version } },
          );
          expect(response.status()).toBe(200);
        },
      });
      await signOut(page, language);
    }
    let invitedOwnerId: string | undefined;
    await customerAdminJourney({
      staff,
      visitor: page,
      api,
      admin,
      mailLink: async (email, count, path) => {
        const id = sql('SELECT id FROM app_user WHERE email = ?', email)[0]?.['id'];
        if (typeof id !== 'string')
          throw new Error('The invited customer must exist before opening its mail');
        invitedOwnerId = id;
        return mailLink(email, count, path);
      },
      record,
      attempt,
    });
    // The admin journey saved Invitation only. Start with Closed so both choices trigger a PUT.
    for (const [name, sentence] of [
      [
        'Closed',
        'New accounts are closed at the moment. If you already have an account, you can still sign in.',
      ],
      [
        'Invitation only',
        'You need an invitation to create an account. Open the link in your invitation mail. If your invitation has expired, ask us to send another one.',
      ],
    ]) {
      await mode(name ?? '');
      await enter(page, languages[0]);
      await expect(
        page.getByRole('link', { name: 'New here? Create an account', exact: true }),
      ).toHaveCount(0);
      // Deliberate direct-route exception: a saved localized Register address while registration is closed.
      await gotoHydrated(page, '/en/account/register');
      await expect(page.locator('main h1')).toHaveText('Registration is closed');
      await expect(page.locator('bx-customer-register .intro')).toHaveText(sentence ?? '');
      await expect(page.locator('bx-customer-register form')).toHaveCount(0);
    }
    expect(tokenReferrers, 'No request sends a link token as its referrer').toBe(0);
    const logs = logLinesSince(logsBefore).join('\n');
    for (const value of secrets) {
      expect(
        value.length > 0 && logs.includes(value),
        'No customer address, password or raw link token in application logs',
      ).toBe(false);
    }
    const expectedMails = [
      {
        name: 'English registration, repeat registration, recovery and old-address notice',
        email: address(`customer-en-${attempt}`),
        occasions: [
          'account-confirm',
          'account-email-changed',
          'account-exists',
          'password-reset',
          'password-reset-notice',
        ],
      },
      {
        name: 'German registration (confirmation sends no additional mail)',
        email: address(`customer-de-${attempt}`),
        occasions: ['account-confirm'],
      },
      {
        name: 'Polish registration (confirmation sends no additional mail)',
        email: address(`customer-pl-${attempt}`),
        occasions: ['account-confirm'],
      },
      {
        name: 'New-address confirmation, password change and account closure',
        email: address(`customer-email-changed-${attempt}`),
        occasions: ['account-closed', 'account-email-change', 'password-changed'],
      },
      {
        name: 'Customer invitation (acceptance and administration send no additional mail)',
        email: address(`customer-invited-${attempt}`),
        occasions: ['account-invitation'],
        ownerId: invitedOwnerId,
      },
      { name: 'Staff administration sends no mail', email: admin.email, occasions: [] },
    ];
    for (const expected of expectedMails) {
      // Permanent deletion anonymizes the invitation address but retains its owner and budget metadata.
      const intents = sql(
        `SELECT occasion, role, COUNT(*) AS count FROM mail_intent
         WHERE address = ? OR (address LIKE 'anonymized:%' AND account_owner_id = ?)
         GROUP BY occasion, role ORDER BY occasion, role`,
        expected.email,
        expected.ownerId ?? '',
      );
      expect(intents, `Complete C1 mail intents: ${expected.name}`).toEqual(
        expected.occasions.map(occasion => ({ occasion, role: 'customer', count: 1 })),
      );
    }
  } finally {
    try {
      if (savedSettings) {
        await changeModule(true);
        expect(
          (
            await api.put(API + '/api/admin/modules/customers/settings', { data: savedSettings })
          ).status(),
        ).toBe(200);
      }
      await setModuleActive(api, API, 'customer_account', area?.active === true);
      await changeModule(previous?.active === true);
    } finally {
      try {
        await stopWorker(worker);
      } finally {
        resetLimits();
        await staffContext.close();
        await api.dispose();
      }
    }
  }
});
