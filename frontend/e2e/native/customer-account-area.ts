import { type Browser, type Page, expect, test } from '@playwright/test';

import { expectNoAxeViolations } from '../helpers/axe';
import { expectedRefusal, gotoHydrated, waitForHydration } from '../helpers/browser';
import { crossDialogBoundary } from '../helpers/dialog-focus';
import { sql } from '../helpers/native';
import { SITE_ORIGIN, address } from '../helpers/real-admin';

interface AccountJourney {
  readonly attempt: string;
  readonly email: string;
  readonly password: string;
  readonly mailLink: (email: string, count: number, path: string) => Promise<string>;
  readonly record: (...values: string[]) => void;
  readonly restore: (id: string) => Promise<void>;
}

interface PublicDevice {
  readonly page: Page;
  readonly finish: () => Promise<void>;
  readonly dispose: () => Promise<void>;
}

const ACCOUNT_PAGE_TIMEOUT = 15_000;

export function startAccountAreaSignInWindow(): void {
  // The owned customer's address change creates two client windows; reset both to avoid waiting out the limiter.
  const windows = sql('SELECT id, state FROM rate_limit_states');
  const customerWindows = windows.filter(window =>
    Buffer.from(String(window['state']), 'base64')
      .toString('utf8')
      .includes('account_login_account_client-'),
  );
  expect(
    customerWindows.length,
    "Only this journey's customer/client sign-in windows before and after the address change may be reset",
  ).toBeLessThanOrEqual(2);
  for (const window of customerWindows) {
    const id = String(window['id']);
    sql('DELETE FROM rate_limit_states WHERE id = ?', id);
  }
}

async function publicDevice(browser: Browser): Promise<PublicDevice> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !expectedRefusal(message.text(), message.location().url))
      problems.push(message.text());
  });
  return {
    page,
    finish: async () => {
      await context.close();
      expect(problems).toEqual([]);
    },
    // For a `finally`: closes without asserting, so it never hides the error that is already in flight.
    dispose: async () => {
      await context.close().catch(() => undefined);
    },
  };
}

async function customerSignIn(
  page: Page,
  email: string,
  password: string,
  remember = false,
): Promise<void> {
  await gotoHydrated(page, SITE_ORIGIN + '/en/account/sign-in');
  const form = page.locator('bx-customer-sign-in');
  await expect(
    form.getByRole('checkbox', { name: 'Stay signed in', exact: true }),
  ).not.toBeChecked();
  if (remember) await form.getByRole('checkbox', { name: 'Stay signed in', exact: true }).check();
  await form.getByRole('textbox', { name: 'E-mail address', exact: true }).fill(email);
  await form.getByLabel('Password').fill(password);
  await form.getByRole('button', { name: 'Sign in', exact: true }).click();
  // The account area is a lazy route: a cold browser context waits for its chunk (status "Loading content").
  await expect(page.locator('bx-account-details')).toBeVisible({ timeout: ACCOUNT_PAGE_TIMEOUT });
}

/** Continues C1 with the same owned customer and mail sink, in the existing native project. */
export async function accountAreaJourney(
  page: Page,
  browser: Browser,
  journey: AccountJourney,
): Promise<void> {
  const { email, password, mailLink, record } = journey;
  startAccountAreaSignInWindow();
  await page.keyboard.press('Escape');
  const nav = page.locator('bx-account-layout .aside');
  const heading = page.locator('main h1');
  await nav.getByRole('link', { name: 'Addresses', exact: true }).click();
  const book = page.locator('bx-addresses');
  for (const name of ['First', 'Second']) {
    await book.getByRole('button', { name: 'Add address' }).click();
    for (const [key, value] of Object.entries({
      name,
      street: 'West Road',
      postalCode: '01234',
      city: 'Bath',
    })) {
      await book.locator('input[name="' + key + '"]').fill(value);
    }
    await book.getByRole('button', { name: /Save address/ }).click();
    await expect(book.locator('li').filter({ hasText: name })).toBeVisible();
  }
  await book.getByRole('button', { name: /Make default address for Second/ }).click();
  await expect(book.locator('li').first().getByRole('heading')).toHaveText('Second');
  await book.getByRole('button', { name: /Remove address for Second/ }).click();
  const dialog = book.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Keep address' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Remove address', exact: true }).click();
  await expect(book.locator('li')).toHaveCount(1);
  await expect(book.locator('li bx-badge')).toHaveText('Default');
  for (const input of ['mouse', 'keyboard']) {
    const security = nav.getByRole('link', { name: 'Security', exact: true });
    if (input === 'mouse') await security.click();
    else await security.press('Enter');
    await expect(heading).toHaveText('Security');
    await expect(heading).toBeFocused();
    await expect(heading).toHaveCSS('outline-style', input === 'mouse' ? 'none' : 'solid');
    await test
      .info()
      .attach('security-' + input, { body: await page.screenshot(), contentType: 'image/png' });
    await nav.getByRole('link', { name: 'Profile', exact: true }).click();
    await expect(heading).toHaveText('Profile');
  }
  const details = page.getByRole('main').locator('bx-account-details form');
  await details.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill('Ada Byron');
  await details.getByRole('button', { name: 'Save name', exact: true }).click();
  await expect(page.locator('.bx-save-snackbar')).toContainText('Your name has been saved.');

  await page.setViewportSize({ width: 390, height: 844 });
  const trigger = page.getByRole('button', {
    name: 'Account menu, signed in as Ada Byron',
    exact: true,
  });
  await expect(page.getByRole('banner').locator('bx-drawer')).toHaveCount(0);
  await trigger.click();
  const drawer = page.getByRole('dialog', { name: 'Ada Byron', exact: true });
  await expect(drawer.getByRole('link', { name: 'Security', exact: true })).toBeVisible();
  const close = drawer.getByRole('button', { name: 'Close', exact: true });
  const signOut = drawer.getByRole('button', { name: 'Sign out', exact: true });
  await close.focus();
  for (const name of ['My account', 'Security', 'Privacy', 'Addresses']) {
    await page.keyboard.press('Tab');
    await expect(drawer.getByRole('link', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(signOut).toBeFocused();
  await crossDialogBoundary(page, drawer, 'Tab');
  await expect(close).toBeFocused();
  await crossDialogBoundary(page, drawer, 'Shift+Tab');
  await expect(signOut).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await drawer.getByRole('link', { name: 'Security', exact: true }).click();
  await expect(drawer).toBeHidden();
  // a client-side navigation in the hydrated app; the hydration probe would move focus to the skip link target
  await expect(page.locator('main h1')).toHaveText('Security');
  await expect(page.locator('main h1')).toBeFocused();
  await expect(page.locator('bx-account-layout .disclosure details')).not.toHaveAttribute('open');
  await expectNoAxeViolations(page, 'Security and devices');
  await page.setViewportSize({ width: 1440, height: 1000 });

  const remembered = await publicDevice(browser);
  let resumed: Awaited<ReturnType<typeof publicDevice>> | null = null;
  try {
    await customerSignIn(remembered.page, email, password, true);
    const cookies = (await remembered.page.context().cookies()).filter(cookie =>
      cookie.name.endsWith('bx_remember'),
    );
    expect(cookies).toHaveLength(1);
    record(...cookies.map(cookie => cookie.value));
    resumed = await publicDevice(browser);
    await resumed.page.context().addCookies(cookies);
    await remembered.finish();
    await gotoHydrated(resumed.page, SITE_ORIGIN + '/en/account/security');
    await expect(resumed.page.locator('.devices .device')).toHaveCount(2);
    const otherDevice = resumed.page
      .locator('.device')
      .filter({ hasNot: resumed.page.locator('bx-badge') });
    await otherDevice.getByRole('button', { name: /^Sign out on / }).click();
    await resumed.page
      .getByRole('dialog', { name: /^Sign out on / })
      .getByRole('button', { name: 'Sign out', exact: true })
      .click();
    const prompt = resumed.page.getByRole('dialog', { name: 'Confirm your password', exact: true });
    await expect(prompt).toBeVisible();
    await prompt.getByLabel('Password', { exact: true }).fill(password);
    await prompt.getByRole('button', { name: 'Confirm password', exact: true }).click();
    await expect(resumed.page.locator('.devices .device')).toHaveCount(1);
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator('bx-customer-sign-in')).toBeVisible();
    await customerSignIn(page, email, password);

    const changedAddress = address(`customer-email-changed-${journey.attempt}`);
    record(changedAddress);
    await page.getByRole('button', { name: 'Change e-mail address', exact: true }).click();
    const emailForm = page.getByRole('main').locator('bx-email-change-form form');
    await emailForm
      .getByRole('textbox', { name: 'New e-mail address', exact: true })
      .fill(changedAddress);
    await emailForm.getByLabel('Current password').fill(password);
    const changeRequest = page.waitForRequest(
      request => request.method() === 'POST' && request.url().endsWith('/api/me/email'),
    );
    await emailForm.getByRole('button', { name: 'Send confirmation link', exact: true }).click();
    expect((await changeRequest).postDataJSON()).toEqual({
      newEmail: changedAddress,
      password,
      entry: 'account',
    });
    // The pending notice is an `info` alert: it renders role="status" (polite), not role="alert".
    await expect(page.locator('.pending')).toContainText('Check your new inbox');
    const link = await mailLink(changedAddress, 1, '/en/account/confirm-email');
    const untouched = await page.request.get(link);
    const html = await untouched.text();
    expect(html).not.toContain(new URL(link).searchParams.get('token'));
    expect(html).not.toContain(changedAddress);
    expect(sql('SELECT email FROM app_user WHERE email = ?', email)).toEqual([{ email }]);
    await gotoHydrated(page, link);
    await expect(page).toHaveURL(url => !url.searchParams.has('token'));
    await page.getByRole('button', { name: 'Confirm e-mail change', exact: true }).click();
    await expect(page.locator('main h1')).toHaveText('Profile');
    await expect(page.locator('bx-account-details')).toContainText(changedAddress);
    await resumed.page.reload();
    await waitForHydration(resumed.page);
    await expect(resumed.page.locator('bx-customer-sign-in')).toBeVisible();

    await customerSignIn(resumed.page, changedAddress, password);
    await gotoHydrated(page, SITE_ORIGIN + '/en/account/password');
    await expect(page).toHaveURL(/profile#password$/);
    await page.locator('.change-password button').click();
    const nextPassword = password + '-changed';
    record(nextPassword);
    const passwordForm = page.getByRole('main').locator('bx-account-password form');
    await passwordForm.getByLabel('Current password').fill(password);
    await passwordForm.getByLabel('New password').fill(nextPassword);
    await passwordForm.getByRole('button', { name: 'Change password', exact: true }).click();
    await expect(page.locator('.bx-save-snackbar')).toContainText('Your password has changed.');
    await resumed.page.reload();
    await waitForHydration(resumed.page);
    await expect(resumed.page.locator('bx-customer-sign-in')).toBeVisible();
    await customerSignIn(resumed.page, changedAddress, nextPassword);
    await gotoHydrated(page, SITE_ORIGIN + '/en/account/security');
    await expect(page.locator('.devices .device')).toHaveCount(2);
    await page.getByRole('button', { name: 'Sign out on all other devices', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Sign out on all other devices?', exact: true })
      .getByRole('button', { name: 'Sign out on other devices', exact: true })
      .click();
    await expect(page.locator('.devices .device')).toHaveCount(1);
    await resumed.page.reload();
    await waitForHydration(resumed.page);
    await expect(resumed.page.locator('bx-customer-sign-in')).toBeVisible();
    await closeAndRestore(page, changedAddress, nextPassword, journey.restore);
    await page
      .getByRole('banner')
      .getByRole('button', { name: 'Account menu, signed in as Ada Byron', exact: true })
      .click();
    await resumed.finish();
  } finally {
    await resumed?.dispose();
    await remembered.dispose();
  }
}

async function closeAndRestore(
  page: Page,
  email: string,
  password: string,
  restore: (id: string) => Promise<void>,
): Promise<void> {
  await gotoHydrated(page, SITE_ORIGIN + '/en/account/privacy');
  await expect(page.locator('main h1')).toHaveText('Privacy');
  await expect(page.locator('bx-account-data')).toBeVisible({ timeout: ACCOUNT_PAGE_TIMEOUT });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download my data', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('account.json');
  const stream = await file.createReadStream();
  if (stream === null) throw new Error('The account export has no content');
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    if (!(chunk instanceof Uint8Array)) throw new Error('The account export must contain bytes');
    chunks.push(Buffer.from(chunk));
  }
  const content = Buffer.concat(chunks).toString('utf8');
  const data = JSON.parse(content) as { email: string; profiles: string[] };
  expect(data.email).toBe(email);
  expect(data.profiles).toEqual(['Customer']);
  expect(content).not.toContain('passwordHash');
  expect(content).not.toContain('validatorHash');
  await expect(page.locator('bx-account-data').getByRole('status')).toContainText(
    'Your download has started.',
  );
  startAccountAreaSignInWindow();
  await page.getByRole('button', { name: 'Close my account', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Close your account?', exact: true });
  await expect(dialog.getByRole('button', { name: 'Keep my account', exact: true })).toBeFocused();
  await dialog.getByLabel('Current password').fill(password);
  await dialog.getByRole('button', { name: 'Close my account', exact: true }).click();
  await expect(page.locator('main h1')).toHaveText('Your account is closed', {
    timeout: ACCOUNT_PAGE_TIMEOUT,
  });
  await expectNoAxeViolations(page, 'Account closed');
  const rows = sql('SELECT id, status, prior_status FROM app_user WHERE email = ?', email);
  const id = rows[0]?.['id'];
  if (typeof id !== 'string') throw new Error('The closed account must remain in the trash');
  expect(rows[0]?.['status']).toBe('trash');
  expect(rows[0]?.['prior_status']).toBe('active');
  expect(sql('SELECT id FROM remember_device WHERE user_id = ?', id)).toEqual([]);
  await page.reload();
  await waitForHydration(page);
  await expect(page.locator('bx-customer-sign-in')).toBeVisible({ timeout: ACCOUNT_PAGE_TIMEOUT });
  const closedForm = page.locator('bx-customer-sign-in');
  await closedForm.getByRole('textbox', { name: 'E-mail address', exact: true }).fill(email);
  await closedForm.getByLabel('Password').fill(password);
  await closedForm.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Sign-in failed');
  await restore(id);
  expect(sql('SELECT status FROM app_user WHERE id = ?', id)).toEqual([{ status: 'active' }]);
  expect(sql('SELECT id FROM remember_device WHERE user_id = ?', id)).toEqual([]);
  await customerSignIn(page, email, password);
}
