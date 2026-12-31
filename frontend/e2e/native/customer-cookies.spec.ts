import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

import { type BrowserContext, type Cookie, type Page, expect } from '@playwright/test';

import { test } from '../helpers/browser';
import { readModuleStates, withActiveModule } from '../helpers/modules';
import { ROOT, resetLimits } from '../helpers/native';
import {
  API,
  SITE_ORIGIN,
  address,
  apiSession,
  createAdmin,
  remember,
} from '../helpers/real-admin';

/**
 * Plan 31, section 5.2 and AK-31-06: the session cookies of the two areas in a real browser, on set and on clear. The
 * browser signs in and out through the API of the site it is on; no page of the customer area is needed.
 *
 * The run says which backend it expects, and the journey asks for both complete names of that profile. A backend in
 * `prod` names the cookies `__Host-bx_session` and `__Host-bx_customer`, always `Secure`, over HTTPS only. A backend in
 * `dev` names them `bx_session` and `bx_customer`, `Secure` exactly when the address is HTTPS. `E2E_COOKIE_PROFILE`
 * names the profile; without it HTTPS means `prod` and HTTP means `dev`, so a production that lost a prefix fails and
 * development over HTTPS has to be asked for by name. The journey needs a stack where `customer_account` is available
 * (the host key `APP_MODULES_AVAILABLE`) and skips itself on every other one.
 */
const SITE = new URL(SITE_ORIGIN);
const HTTPS = SITE.protocol === 'https:';

type Profile = 'prod' | 'dev';

function expectedProfile(): Profile {
  const named = process.env['E2E_COOKIE_PROFILE'] ?? (HTTPS ? 'prod' : 'dev');
  if (named !== 'prod' && named !== 'dev')
    throw new Error(`E2E_COOKIE_PROFILE is "${named}"; it names "prod" or "dev".`);
  if (named === 'prod' && !HTTPS)
    throw new Error(
      'The profile "prod" needs an HTTPS address: its cookies are made for a secure origin only.',
    );

  return named;
}

const PROFILE = expectedProfile();
const PREFIX = PROFILE === 'prod' ? '__Host-' : '';
const STAFF_COOKIE = PREFIX + 'bx_session';
const CUSTOMER_COOKIE = PREFIX + 'bx_customer';
/** "Stay signed in": one name and `Secure` on every profile (section 5.2); a browser keeps it for localhost too. */
const STAFF_REMEMBER = '__Host-bx_remember';
const CUSTOMER_REMEMBER = '__Host-bx_customer_remember';
const AREA_COOKIES = ['bx_session', 'bx_customer', 'bx_remember', 'bx_customer_remember'].flatMap(
  name => [name, '__Host-' + name],
);

interface Answer {
  readonly status: number;
  readonly body: string;
}

/** A request the page itself sends, so the cookie handling is the browser's and the Origin is the site's. */
async function call(
  page: Page,
  method: 'GET' | 'POST',
  path: string,
  body?: object,
): Promise<Answer> {
  return page.evaluate(
    async ([verb, target, payload]) => {
      const response = await fetch(target, {
        method: verb,
        credentials: 'same-origin',
        headers:
          payload === null
            ? { Accept: 'application/json' }
            : { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: payload,
      });

      return { status: response.status, body: await response.text() };
    },
    [method, path, body === undefined ? null : JSON.stringify(body)] as const,
  );
}

async function signIn(
  page: Page,
  path: string,
  form: 'login' | 'account-login',
  email: string,
  password: string,
  staySignedIn = false,
): Promise<Answer> {
  const token = await call(page, 'GET', '/api/forms/token?form=' + form);
  expect(token.status).toBe(200);

  return call(page, 'POST', path, {
    email,
    password,
    ...(staySignedIn ? { remember: true } : {}),
    hp: '',
    ...(JSON.parse(token.body) as object),
  });
}

const authenticated = async (page: Page, path: string): Promise<boolean> =>
  (JSON.parse((await call(page, 'GET', path)).body) as { authenticated?: unknown })
    .authenticated === true;

/** The cookies of the two areas that the browser keeps for the site, under whatever name, sorted. */
async function keptNames(context: BrowserContext): Promise<string[]> {
  return (await context.cookies(SITE_ORIGIN))
    .map(cookie => cookie.name)
    .filter(name => AREA_COOKIES.includes(name))
    .sort();
}

/** The cookie the browser keeps for the site under exactly this name. */
async function kept(context: BrowserContext, name: string): Promise<Cookie | undefined> {
  return (await context.cookies(SITE_ORIGIN)).find(cookie => cookie.name === name);
}

async function expectSessionCookie(context: BrowserContext, name: string): Promise<Cookie> {
  const taken = await kept(context, name);
  if (taken === undefined)
    throw new Error(
      `The browser keeps no cookie ${name} (profile ${PROFILE}); it keeps: ${(await keptNames(context)).join(', ')}`,
    );
  // Section 5.2: host-only, path /, HttpOnly, SameSite=Strict, the lifetime of the browser. `Secure` wherever the
  // address is HTTPS, which production always is.
  expect({
    domain: taken.domain,
    path: taken.path,
    httpOnly: taken.httpOnly,
    sameSite: taken.sameSite,
    secure: taken.secure,
    expires: taken.expires,
  }).toEqual({
    domain: SITE.hostname,
    path: '/',
    httpOnly: true,
    sameSite: 'Strict',
    secure: HTTPS,
    expires: -1,
  });
  remember(taken.value);

  return taken;
}

/** The cookie of "Stay signed in": the flags of the session cookie, always `Secure`, and a lifetime of its own. */
async function expectRememberCookie(context: BrowserContext, name: string): Promise<Cookie> {
  const taken = await kept(context, name);
  if (taken === undefined)
    throw new Error(
      `The browser keeps no cookie ${name}; it keeps: ${(await keptNames(context)).join(', ')}`,
    );
  expect({
    domain: taken.domain,
    path: taken.path,
    httpOnly: taken.httpOnly,
    sameSite: taken.sameSite,
    secure: taken.secure,
  }).toEqual({
    domain: SITE.hostname,
    path: '/',
    httpOnly: true,
    sameSite: 'Strict',
    secure: true,
  });
  expect(taken.expires, 'It outlives the browser session').toBeGreaterThan(Date.now() / 1000);
  remember(taken.value);

  return taken;
}

/** `app:customer:grant-account` with the password on its standard input, as an operator runs it. */
function grantAccount(email: string, password: string): void {
  const output = execFileSync(
    join(ROOT, 'bin', 'dev-native-console.sh'),
    ['app:customer:grant-account', email],
    { encoding: 'utf8', input: password + '\n' },
  );
  expect(JSON.parse(output.trim().split('\n').at(-1) ?? '{}')).toEqual({ status: 'created' });
}

interface Accounts {
  readonly staff: { readonly email: string; readonly password: string };
  readonly customer: { readonly email: string; readonly password: string };
}

/**
 * A staff member and a customer with an account, on a stack where both modules are on for the time of the journey.
 * The journey skips itself where the customer area is not available.
 */
async function withBothAreas(
  label: string,
  journey: (accounts: Accounts) => Promise<void>,
): Promise<void> {
  const attempt = randomBytes(8).toString('hex');
  const email = address(label + '-customer-' + attempt);
  const password = randomBytes(18).toString('base64url');
  remember(password);
  resetLimits();
  const admin = createAdmin(label + '-operator-' + attempt);
  const api = await apiSession(admin);
  try {
    const area = (await readModuleStates(api, API)).find(
      module => module.id === 'customer_account',
    );
    test.skip(
      area?.available !== true,
      'The customer area is not available on this stack (host key APP_MODULES_AVAILABLE).',
    );
    await withActiveModule(api, API, test.info(), 'customers', async () => {
      await withActiveModule(api, API, test.info(), 'customer_account', async () => {
        const added = await api.post(API + '/api/admin/customers', {
          data: {
            kind: 'person',
            mainPerson: { email, firstName: 'Carla', lastName: 'Cookie ' + attempt },
          },
        });
        expect(added.status(), await added.text()).toBe(201);
        grantAccount(email, password);
        await journey({
          staff: { email: admin.email, password: admin.password },
          customer: { email, password },
        });
      });
    });
  } finally {
    await api.dispose();
  }
}

test('the browser takes the staff and the customer cookie side by side and drops each at its own sign-out', {
  tag: ['@person-model', '@customer-account'],
}, async ({ page, context }) => {
  await withBothAreas('cookie', async ({ staff: operator, customer: buyer }) => {
    // A visitor: the answer of the customer area starts no session and sets no cookie.
    await page.goto(SITE_ORIGIN + '/api/customer/session');
    expect(await authenticated(page, '/api/customer/session')).toBe(false);
    expect(await context.cookies(SITE_ORIGIN)).toEqual([]);

    // The customer signs in: one cookie, the one of the customer area.
    const customerIn = await signIn(
      page,
      '/api/customer/login',
      'account-login',
      buyer.email,
      buyer.password,
    );
    expect(customerIn.status, customerIn.body).toBe(200);
    const customer = await expectSessionCookie(context, CUSTOMER_COOKIE);
    expect(await keptNames(context), 'No other name and no staff cookie').toEqual([
      CUSTOMER_COOKIE,
    ]);
    expect(await page.evaluate(() => document.cookie), 'No script reads it').toBe('');

    // A staff member signs in in the same browser: the second cookie, and the first one is untouched (R-31-25).
    const staffIn = await signIn(page, '/api/login', 'login', operator.email, operator.password);
    expect(staffIn.status, staffIn.body).toBe(200);
    const staff = await expectSessionCookie(context, STAFF_COOKIE);
    expect(await keptNames(context), 'Both complete names of the profile, no other').toEqual(
      [STAFF_COOKIE, CUSTOMER_COOKIE].sort(),
    );
    expect((await kept(context, CUSTOMER_COOKIE))?.value).toBe(customer.value);
    test.info().annotations.push({
      type: 'cookies',
      description: `profile ${PROFILE}: ${staff.name} and ${customer.name} over ${SITE.protocol.replace(':', '')}`,
    });

    // The browser sends each cookie to its own area, on a request of a script and on a navigation.
    expect(await authenticated(page, '/api/session')).toBe(true);
    await page.goto(SITE_ORIGIN + '/api/customer/session');
    await expect(page.locator('body')).toContainText('"authenticated":true');

    // The customer signs out: that cookie is gone from the browser, the staff session goes on.
    expect((await call(page, 'POST', '/api/customer/logout', {})).status).toBe(204);
    expect(await keptNames(context), 'The customer cookie is cleared').toEqual([STAFF_COOKIE]);
    expect((await kept(context, STAFF_COOKIE))?.value).toBe(staff.value);
    expect(await authenticated(page, '/api/customer/session')).toBe(false);
    expect(await authenticated(page, '/api/session')).toBe(true);

    // The staff member signs out: nothing of either area is left in the browser.
    expect((await call(page, 'POST', '/api/logout', {})).status).toBeLessThan(300);
    expect(await keptNames(context), 'The staff cookie is cleared').toEqual([]);
    expect(await authenticated(page, '/api/session')).toBe(false);
    expect(await context.cookies(SITE_ORIGIN)).toEqual([]);
  });
});

test('"Stay signed in" gives each area a cookie of its own, and each sign-out takes its own along', {
  tag: ['@person-model', '@customer-account'],
}, async ({ page, context }) => {
  await withBothAreas('remember', async ({ staff: operator, customer: buyer }) => {
    await page.goto(SITE_ORIGIN + '/api/customer/session');

    const customerIn = await signIn(
      page,
      '/api/customer/login',
      'account-login',
      buyer.email,
      buyer.password,
      true,
    );
    expect(customerIn.status, customerIn.body).toBe(200);
    const customerDevice = await expectRememberCookie(context, CUSTOMER_REMEMBER);
    expect(await keptNames(context), 'Nothing of the staff area').toEqual(
      [CUSTOMER_COOKIE, CUSTOMER_REMEMBER].sort(),
    );

    const staffIn = await signIn(
      page,
      '/api/login',
      'login',
      operator.email,
      operator.password,
      true,
    );
    expect(staffIn.status, staffIn.body).toBe(200);
    const staffDevice = await expectRememberCookie(context, STAFF_REMEMBER);
    expect(await keptNames(context), 'The four cookies of section 5.2, no other').toEqual(
      [STAFF_COOKIE, CUSTOMER_COOKIE, STAFF_REMEMBER, CUSTOMER_REMEMBER].sort(),
    );
    expect((await kept(context, CUSTOMER_REMEMBER))?.value).toBe(customerDevice.value);
    expect(await page.evaluate(() => document.cookie), 'No script reads any of them').toBe('');
    test.info().annotations.push({
      type: 'cookies',
      description: `profile ${PROFILE}: ${staffDevice.name} and ${customerDevice.name} over ${SITE.protocol.replace(':', '')}`,
    });

    // The customer signs out: both cookies of the customer area go, both of the staff area stay as they are.
    expect((await call(page, 'POST', '/api/customer/logout', {})).status).toBe(204);
    expect(await keptNames(context)).toEqual([STAFF_COOKIE, STAFF_REMEMBER].sort());
    expect((await kept(context, STAFF_REMEMBER))?.value).toBe(staffDevice.value);
    expect(await authenticated(page, '/api/customer/session'), 'No device signs it in again').toBe(
      false,
    );
    expect(await authenticated(page, '/api/session')).toBe(true);

    expect((await call(page, 'POST', '/api/logout', {})).status).toBeLessThan(300);
    expect(await keptNames(context)).toEqual([]);
    expect(await authenticated(page, '/api/session')).toBe(false);
    expect(await context.cookies(SITE_ORIGIN)).toEqual([]);
  });
});
