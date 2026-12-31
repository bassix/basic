import { expect } from '@playwright/test';

import { gotoHydrated, siteLanguageMenu, test } from '../helpers/browser';

test('unsubscribe needs the mail link and keeps a sent completion through a language switch', {
  tag: '@starter-demo',
}, async ({ page }) => {
  const token = ['unsubscribe', 'visit', 'canary'].join('-');
  const posted: unknown[] = [];
  await page.route('**/api/newsletter/unsubscribe', async route => {
    expect(route.request().method()).toBe('POST');
    posted.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });

  await gotoHydrated(page, `/en/newsletter/unsubscribe/${token}`);
  const task = page.locator('bx-newsletter-token-page');
  await expect(task.getByRole('button', { name: 'Unsubscribe', exact: true })).toBeVisible();
  expect(posted).toEqual([]);
  const menu = siteLanguageMenu(page);
  await menu.getByRole('button').click();
  await menu.locator('a[hreflang="de"]').click();
  await expect(page).toHaveURL('/de/newsletter/unsubscribe');
  await expect(task.getByRole('button', { name: 'Abmelden', exact: true })).toBeVisible();
  await page.reload();
  await expect(task.getByRole('status')).toContainText(
    'Bitte verwenden Sie den Abmeldelink in einer Newsletter-E-Mail.',
  );
  await expect(task.getByRole('button')).toHaveCount(0);
  expect(posted).toEqual([]);

  await gotoHydrated(page, `/en/newsletter/unsubscribe/${token}`);
  await task.getByRole('button', { name: 'Unsubscribe', exact: true }).click();
  await expect(task.getByRole('status')).toContainText('You are unsubscribed');
  expect(posted).toHaveLength(1);
  expect(posted[0]).toEqual({ token });
  await menu.getByRole('button').click();
  await menu.locator('a[hreflang="de"]').click();
  await expect(page).toHaveURL('/de/newsletter/unsubscribe');
  await expect(task.getByRole('status')).toContainText('Sie sind abgemeldet');
  await expect(task.getByRole('button')).toHaveCount(0);
  expect(posted).toHaveLength(1);
});
