import { expect } from '@playwright/test';

import { gotoHydrated, test } from '../helpers/browser';
import { crossDialogBoundary } from '../helpers/dialog-focus';

// The header menu journeys (#942): keyboard use of the desktop navigation and its More menu, and the phone menu.
// Both start at the home page. The stack's navigation is short, so the desktop test narrows the navigation box
// (a style property is allowed under the CSP) until the trailing entries move behind More.

test('desktop: the navigation never wraps and More opens and closes with the keyboard', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoHydrated(page, '/en');

  const nav = page.locator('bx-public-header bx-navigation.nav');
  const more = nav.locator('.more > .parent > button');

  await nav.evaluate(element => {
    element.style.maxWidth = '150px';
  });
  await expect(nav.locator('ul.items')).toHaveAttribute('data-measured', '');
  await expect(more).toBeVisible();

  // one row: the navigation box is not taller than a single item
  const box = await nav.boundingBox();
  expect(box?.height ?? 0).toBeLessThan(60);

  // the moved entries are not reachable until More opens (invisible items take no focus)
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(more).toHaveAttribute('aria-expanded', 'true');

  // focus order continues into the opened list; Tab reaches its first link
  await page.keyboard.press('Tab');
  await expect(nav.locator('.more-menu a, .more-menu button').first()).toBeFocused();

  // Escape closes the menu and puts focus back on the More button
  await page.keyboard.press('Escape');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(more).toBeFocused();

  // Space opens too
  await page.keyboard.press('Space');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
});

test('phone: the menu button opens the drawer and Escape closes it', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await gotoHydrated(page, '/en');

  const open = page.getByRole('button', { name: 'Open menu' });

  await open.click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toBeVisible();
  await expect(page.locator('bx-navigation-overlay dialog')).toBeVisible();
  await expect(dialog.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.locator('html')).toHaveCSS('overflow', 'hidden');
  // The reusable overlay keeps the native modal focus boundary in the starter too.
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await expect(close).toBeFocused();
  // A native dialog may visit browser chrome at a Tab boundary before cycling back into its controls.
  await crossDialogBoundary(page, dialog, 'Shift+Tab');
  await crossDialogBoundary(page, dialog, 'Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  await expect(page.locator('html')).not.toHaveCSS('overflow', 'hidden');
});

test('compact phone header keeps the menu target and restores focus in both schemes', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.context().clearCookies({ name: 'bx_scheme' });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 390, height: 800 });
  await gotoHydrated(page, '/en');
  await page
    .locator('bx-public-layout > * > bx-public-header')
    .evaluate(element => element.setAttribute('data-phone-height', 'compact'));
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveAttribute('data-scheme', colorScheme);
    const open = page.getByRole('button', { name: 'Open menu' });
    const target = await open.boundingBox();
    expect(target?.width ?? 0).toBeGreaterThanOrEqual(48);
    expect(target?.height ?? 0).toBeGreaterThanOrEqual(48);
    await open.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
    await expect(page.getByRole('dialog')).toBeHidden();
  }
});
