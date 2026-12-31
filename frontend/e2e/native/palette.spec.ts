import { expect } from '@playwright/test';

import { adminText } from '../helpers/admin-text';
import { test } from '../helpers/browser';
import { createAdmin, signIn } from '../helpers/real-admin';

test('Ctrl K selects a grouped admin destination from the keyboard', async ({ page }) => {
  await signIn(page, createAdmin('palette'));
  await page.keyboard.press('ControlOrMeta+k');
  const users = adminText('admin.nav.users');
  const box = page.getByRole('combobox', { name: adminText('palette.search') });
  await expect(box).toBeFocused();
  await box.fill(users);
  const option = page
    .getByRole('listbox')
    .getByRole('group', { name: adminText('palette.admin'), exact: true })
    .getByRole('option', { name: users })
    .first();
  await box.press('Home');
  await expect(option).toHaveAttribute('aria-selected', 'true');
  await expect(box).toHaveAttribute(
    'aria-activedescendant',
    (await option.getAttribute('id')) ?? '',
  );
  await box.press('Enter');
  await expect(page.locator('main h1')).toHaveText(users);
  await expect(box).toBeHidden();
});
