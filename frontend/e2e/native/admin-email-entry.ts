import { type Page, expect } from '@playwright/test';

import { adminText } from '../helpers/admin-text';

/** A refused password observes the entry the profile sends without issuing a link or changing the account. */
export async function expectAdminEmailEntry(page: Page): Promise<void> {
  const response = await page.request.get(new URL('/api/me', page.url()).href);
  expect(response.status()).toBe(200);
  const me = (await response.json()) as { permissions: string[] };
  expect(me.permissions).toContain('me.email');
  await page.locator('.change-email button').click();
  const form = page.locator('bx-email-change-form');
  await form
    .getByRole('textbox', { name: adminText('account.area.email.new'), exact: true })
    .fill('entry-probe@example.invalid');
  const password = form.getByLabel(adminText('account.area.email.password'));
  await password.fill('incorrect password');
  const sent = page.waitForRequest(
    request => request.method() === 'POST' && request.url().endsWith('/api/me/email'),
  );
  const answered = page.waitForResponse(
    response => response.request().method() === 'POST' && response.url().endsWith('/api/me/email'),
  );
  await form
    .getByRole('button', { name: adminText('account.area.email.submit'), exact: true })
    .click();
  expect((await sent).postDataJSON()).toEqual({
    newEmail: 'entry-probe@example.invalid',
    password: 'incorrect password',
    entry: 'admin',
  });
  expect((await answered).status()).toBe(422);
  await expect(password).toHaveValue('');
  await form.getByRole('button', { name: adminText('account.area.cancel') }).click();
}
