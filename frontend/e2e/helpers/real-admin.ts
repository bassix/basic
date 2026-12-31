/// <reference types="node" />
import { type ChildProcess } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';

import {
  type APIRequestContext,
  type Browser,
  expect,
  type Locator,
  type Page,
  request,
  test,
} from '@playwright/test';

import { type AdminAccount } from './admin';
import { expectedRefusal, gotoHydrated } from './browser';
import { requireModules, withActiveModule } from './modules';
import { ROOT, runConsole, startWorker, stopWorker, workerRunning } from './native';
import { publicTranslation } from './public-translations';
import { FIRST_LOCALE } from './site-languages';

// The admin production build against the real API (projects admin-flows to admin-logs of the native e2e job): the
// build behind its CSP on 10244 (server/admin-static.ts), the backend on 10201, accounts from `app:admin:create`
// (R-35-52: no users from fixtures), and the secrets a test used, which the log run looks for at the end (R-95-37).
export const REAL_ADMIN =
  process.env['E2E_ADMIN_URL'] ??
  `http://localhost:${process.env['ADMIN_E2E_PORT'] ?? '10244'}/admin/`;
export const ADMIN_ORIGIN = new URL(REAL_ADMIN).origin;
export const API = (process.env['E2E_API_URL'] ?? 'http://127.0.0.1:10201').replace(/\/$/, '');
export const SITE_ORIGIN = new URL(process.env['E2E_BASE_URL'] ?? 'http://localhost:10252').origin;
export const RUN = Date.now().toString(36);

const SECRETS = join(ROOT, 'frontend', 'tmp', 'e2e', 'log-run-secrets.txt');

/** Notes values that no log may contain (ignored file, owner only); short values would match by chance. */
export function remember(...secrets: string[]): void {
  const kept = secrets.filter(secret => secret.length >= 12);

  if (kept.length === 0) return;
  mkdirSync(join(ROOT, 'frontend', 'tmp', 'e2e'), { recursive: true });
  appendFileSync(SECRETS, `${kept.join('\n')}\n`, { mode: 0o600 });
}

export function remembered(): string[] {
  return existsSync(SECRETS) ? readFileSync(SECRETS, 'utf8').split('\n').filter(Boolean) : [];
}

/** A run-unique address under the reserved `.example.org`. */
export const address = (label: string): string => `e2e-${label}-${RUN}@example.org`;

/** A new administrator through the console of the stack (`app:admin:create` prints the generated password last). */
export function createAdmin(label: string): AdminAccount {
  const email = address(label);
  const password = runConsole('app:admin:create', email).trim().split('\n').at(-1) ?? '';

  remember(password);

  return { email, password };
}

export type FormName = 'login' | 'forgot' | 'reset' | 'invite';

/** A fresh form token (`GET /api/forms/token`) as body members. */
export async function formFields(api: APIRequestContext, form: FormName): Promise<object> {
  const response = await api.get(`${API}/api/forms/token?form=${form}`);

  expect(response.status()).toBe(200);

  return { hp: '', ...((await response.json()) as object) };
}

/** A signed-in API session straight against the backend, with the Origin of the site (R-95-38). */
export async function apiSession(account: AdminAccount): Promise<APIRequestContext> {
  const api = await request.newContext({ extraHTTPHeaders: { Origin: SITE_ORIGIN } });
  const login = await api.post(`${API}/api/login`, {
    data: { email: account.email, password: account.password, ...(await formFields(api, 'login')) },
  });

  expect(login.status(), await login.text()).toBe(200);
  remember(...(await api.storageState()).cookies.map(cookie => cookie.value));

  return api;
}

// The route sweeps need both optional homes even when they start off.
export async function withAdminSweepModules(
  account: AdminAccount,
  visit: (modules: readonly string[]) => Promise<void>,
): Promise<void> {
  const api = await apiSession(account);
  try {
    await withActiveModule(api, API, test.info(), 'customers', async () => {
      await withActiveModule(api, API, test.info(), 'statistics', async () => {
        await visit(await requireModules(api, test.info(), ['contact']));
      });
    });
  } finally {
    await api.dispose();
  }
}

const bridged = new WeakSet<Page>();

/**
 * Starts where a staff member starts: the home page of the website, then its sign-in link in the header. The native
 * stack serves the admin build on its own port (10244) and not below /admin/ of the site as nginx does, so the site's
 * redirect to /admin/login is followed to that port; everything else is the visitor's click.
 */
export async function enterFromWebsite(page: Page): Promise<void> {
  if (test.info().config.metadata['buildOut'] === true) {
    // A project may omit the public staff link. Hand over the same language as that link would.
    const login = new URL('login', REAL_ADMIN);
    login.searchParams.set('lang', FIRST_LOCALE);
    await page.goto(login.href);
    await expect(page.locator('bx-admin-login h1')).toBeVisible();
    return;
  }
  if (!bridged.has(page)) {
    bridged.add(page);
    // the customers' sign-in links to /admin/login of the site, which nginx serves below one host
    await page.route(
      url => url.origin === SITE_ORIGIN && url.pathname === '/admin/login',
      route =>
        route.fulfill({
          status: 302,
          headers: {
            location: `${ADMIN_ORIGIN}/admin/login${new URL(route.request().url()).search}`,
          },
        }),
    );
  }
  await gotoHydrated(page, `/${FIRST_LOCALE}`);
  await page
    .getByRole('banner')
    .getByRole('link', { name: publicTranslation(FIRST_LOCALE, 'shell.account.signIn') })
    .click();
  // With customers on, staff continue from customer sign-in through its administration link.
  const toAdministration = page.getByRole('link', {
    name: publicTranslation(FIRST_LOCALE, 'account.signIn.administration'),
    exact: true,
  });
  if (
    await toAdministration.waitFor({ state: 'visible', timeout: 3000 }).then(
      () => true,
      () => false,
    )
  ) {
    await toAdministration.click();
  }
  await expect(page.locator('bx-admin-login h1')).toBeVisible();
}

const joined = new WeakSet<Page>();

/**
 * Joins website and admin the way nginx does below one host: the native stack serves the admin build on its own port
 * (10244), so the site's ways into the admin (`/<lang>/login`, `/<lang>/account` and their redirects, `/admin/...`) are
 * passed on to that port, and the admin's way back (`/<lang>`) to the site. Paths and queries stay as the apps wrote
 * them, so the language each app hands over is what the other one receives. The routes sit on the browser context, so
 * a link that opens in a new tab (the account menu, issue 1214) is joined too.
 */
export async function joinApps(page: Page): Promise<void> {
  if (joined.has(page)) return;
  joined.add(page);
  bridged.add(page);
  const toAdmin = (target: string): string => {
    const location = new URL(target, SITE_ORIGIN);

    return `${ADMIN_ORIGIN}${location.pathname}${location.search}`;
  };

  await page.context().route(
    url => url.origin === SITE_ORIGIN && url.pathname.startsWith('/admin/'),
    route => route.fulfill({ status: 302, headers: { location: toAdmin(route.request().url()) } }),
  );
  await page.context().route(
    url => url.origin === ADMIN_ORIGIN && /^\/[a-z]{2}\/?$/.test(url.pathname),
    route =>
      route.fulfill({
        status: 302,
        headers: { location: `${SITE_ORIGIN}${new URL(route.request().url()).pathname}` },
      }),
  );
}

/** Fills the sign-in form that is on the page, sends it and waits for the admin; remembers the session cookie. */
export async function submitSignIn(page: Page, account: AdminAccount): Promise<void> {
  const form = page.locator('bx-admin-login');

  await expect(form.locator('h1')).toBeVisible();
  // by type, not by label: the page may already speak the account's language
  await form.locator('input[type="email"]').fill(account.email);
  await form.locator('input[type="password"]').fill(account.password);
  await form.locator('button[type="submit"]').click();
  await expect
    .poll(() => form.allTextContents(), {
      timeout: 30_000,
      message: 'Sign-in did not leave the login form; remaining form text',
    })
    .toEqual([]);
  await expect(page.locator('main h1')).not.toBeEmpty();
  remember(...(await page.context().cookies()).map(cookie => cookie.value));
}

/** The starter walks its staff link; build-out setup cannot require that optional website entry. */
export async function signIn(page: Page, account: AdminAccount): Promise<void> {
  await enterFromWebsite(page);
  await submitSignIn(page, account);
}

/** Follows an entry of the admin navigation (the sidebar) and waits for its page. */
export async function navigate(page: Page, entry: string, heading?: string): Promise<void> {
  await page.locator('.sidebar nav').getByRole('link', { name: entry, exact: true }).click();
  await expect(page.locator('main h1')).toHaveText(heading ?? entry);
}

/**
 * Opens an entry of a home of the sidebar (E-mail, Settings): the home opens first when it is closed; on the rail
 * (below 1280 px) it opens a flyout beside the rail instead.
 */
export async function navigateIn(
  page: Page,
  home: string,
  entry: string,
  heading?: string,
): Promise<void> {
  const nav = page.locator('.sidebar nav');
  const toggle = nav.getByRole('button', { name: home, exact: true });

  await nav.locator('a').first().waitFor();
  if ((await toggle.count()) > 0) {
    const open = await toggle.getAttribute('aria-expanded');

    if (open === 'false') await toggle.click();
  }
  await page
    .locator('.sidebar nav .entries, .flyout')
    .getByRole('link', { name: entry, exact: true })
    .click();
  await expect(page.locator('main h1')).toHaveText(heading ?? entry);
}

/**
 * Opens every home of a navigation and checks what it offers, in order: the homes and their entries, by their names
 * (the full sidebar, from 1280 px; the drawer has the same tree). A home is a button with `aria-expanded` or a link.
 */
export async function expectNavigation(nav: Locator, expected: readonly string[]): Promise<void> {
  const toggles = nav.locator('button.home-head');

  await nav.locator('a').first().waitFor();
  for (let index = 0; index < (await toggles.count()); index++) {
    const toggle = toggles.nth(index);

    if ((await toggle.getAttribute('aria-expanded')) === 'false') {
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    }
  }
  // a heading that repeats a link would show up here as a second label
  await expect(nav.locator('.home-head .label, .entries a .label')).toHaveText([...expected]);
}

export interface Answer {
  status: number;
  body: string;
}

/**
 * A JSON POST straight to the backend from a chosen loopback source address, so that the backend sees a client of its
 * own (127.0.0.2 and up exist on Linux only).
 */
export async function postJsonFrom(
  localAddress: string,
  path: string,
  body: object,
): Promise<Answer> {
  const payload = JSON.stringify(body);

  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      `${API}${path}`,
      {
        method: 'POST',
        localAddress,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          Origin: SITE_ORIGIN,
        },
      },
      response => {
        let text = '';

        response.setEncoding('utf8');
        response.on('data', chunk => (text += chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body: text }));
      },
    );

    outgoing.on('error', reject);
    outgoing.end(payload);
  });
}

/** Switches the leaked-password stub of the e2e server (LEAKED_PASSWORDS_URL) to an outage or back. */
export async function leakCheck(state: 'outage' | 'ok'): Promise<void> {
  const answer = await fetch(
    new URL(`/_hibp/${state}`, REAL_ADMIN.replace('localhost', '127.0.0.1')),
    {
      method: 'POST',
    },
  );

  expect(answer.ok).toBe(true);
}

const FOOTER = join(
  ROOT,
  'backend',
  'templates',
  'project',
  'mail',
  '_partials',
  'footer.html.twig',
);

/** Stops every worker of the stack and waits until none runs. */
async function stopAllWorkers(): Promise<void> {
  runConsole('messenger:stop-workers');
  await expect.poll(() => workerRunning(), { timeout: 30_000, intervals: [500] }).toBe(false);
}

/**
 * Runs `work` while a project override of the mail footer partial (R-95-52) is in place, with a worker started after
 * the override existed (a running worker keeps the template paths it resolved). Removes the override and leaves a
 * fresh worker running afterwards and returns it, for the caller to stop.
 */
export async function withFooterOverride(
  marker: string,
  work: () => Promise<void>,
): Promise<ChildProcess> {
  let worker: ChildProcess | undefined;

  // a footer override of the project itself is kept and put back afterwards
  const original = existsSync(FOOTER) ? readFileSync(FOOTER) : null;

  await stopAllWorkers();
  mkdirSync(join(FOOTER, '..'), { recursive: true });
  writeFileSync(FOOTER, `<tr><td>{{ branding.siteName }} · ${marker}</td></tr>\n`);
  try {
    worker = startWorker();
    await work();
  } finally {
    if (original === null) {
      rmSync(FOOTER, { force: true });
      for (const dir of [join(FOOTER, '..'), join(FOOTER, '..', '..')]) {
        try {
          rmdirSync(dir);
        } catch {
          // not empty: other project templates stay
        }
      }
    } else {
      writeFileSync(FOOTER, original);
    }
    try {
      await stopWorker(worker);
    } finally {
      await stopAllWorkers();
    }
  }

  return startWorker();
}

/** The policy nginx promises every admin document (R-95-33): nonce scripts, nothing inline, no framing. */
export function expectAdminCsp(policy: string, label: string): void {
  expect(policy, label).toMatch(/script-src 'self' 'nonce-[0-9a-f]{32}'/);
  expect(policy, label).not.toContain('unsafe-inline');
  expect(policy, label).toContain("frame-ancestors 'none'");
}

export interface MonitoredPage {
  page: Page;
  /** Closes the page after asserting: no console error, page error or CSP violation, a good policy on each document. */
  finish: () => Promise<void>;
}

/**
 * A page in a browser of its own for a journey that starts at a mail link, watched like the shared fixture watches the
 * page of a test (console errors, hydration errors, page errors; the refusals the admin expects are tolerated) and
 * for CSP violations, reported out of the page so that no navigation resets them (R-95-33). Every admin document it
 * loads must carry the policy.
 */
export async function monitoredPage(browser: Browser): Promise<MonitoredPage> {
  const page = await browser.newPage();
  const problems: string[] = [];
  const policies: string[] = [];

  await page.exposeFunction('bxCspViolation', (violation: string) =>
    problems.push(`CSP violation: ${violation}`),
  );
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event =>
      (window as unknown as { bxCspViolation: (violation: string) => void }).bxCspViolation(
        `${event.violatedDirective} ${event.blockedURI}`,
      ),
    );
  });
  page.on('console', message => {
    if (message.type() === 'error' && !expectedRefusal(message.text(), message.location().url)) {
      problems.push(`console error: ${message.text()}`);
    }
  });
  page.on('pageerror', error => problems.push(`page error: ${error.message}`));
  page.on('response', response => {
    if (
      response.request().resourceType() === 'document' &&
      response.url().startsWith(ADMIN_ORIGIN)
    ) {
      policies.push(response.headers()['content-security-policy'] ?? '');
    }
  });

  return {
    page,
    finish: async () => {
      await page.close();
      expect(problems, 'browser problems on the page of the journey').toEqual([]);
      expect(policies.length, 'admin documents loaded').toBeGreaterThan(0);
      for (const policy of policies) expectAdminCsp(policy, 'admin document');
    },
  };
}
