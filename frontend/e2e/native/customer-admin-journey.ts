import { randomBytes } from 'node:crypto';

import { type APIRequestContext, type Page, type Route, expect } from '@playwright/test';

import { type AdminAccount } from '../helpers/admin';
import { gotoHydrated } from '../helpers/browser';
import {
  API,
  REAL_ADMIN,
  SITE_ORIGIN,
  address,
  navigate,
  navigateIn,
  submitSignIn,
} from '../helpers/real-admin';
import { waitForTable } from '../helpers/table';

interface CustomerJourney {
  readonly attempt: string;
  readonly staff: Page;
  readonly visitor: Page;
  readonly api: APIRequestContext;
  readonly admin: AdminAccount;
  readonly mailLink: (email: string, count: number, path: string) => Promise<string>;
  readonly record: (...values: string[]) => void;
}

/** Continues the starter-only C1 journey with the same owned policy, operator and local mail sink. */
export async function customerAdminJourney({
  attempt,
  staff,
  visitor,
  api,
  admin,
  mailLink,
  record,
}: CustomerJourney): Promise<void> {
  staff.context().setDefaultTimeout(15_000);
  visitor.context().setDefaultTimeout(15_000);
  const email = address(`customer-invited-${attempt}`);
  const name = `Invited Customer ${attempt}`;
  const password = 'Customer-' + randomBytes(18).toString('base64url');
  record(email, password);
  const switchModule = async (on: boolean): Promise<void> => {
    await navigate(staff, 'Modules');
    const verb = on ? 'on' : 'off';
    await staff
      .getByRole('switch', { name: `Switch ${verb} Customers`, exact: true })
      .press('Space');
    const dialog = staff.getByRole('dialog', {
      name: `Switch ${verb} Customers?`,
      exact: true,
    });
    await dialog.getByRole('button', { name: `Switch ${verb}`, exact: true }).click();
    await expect(staff.locator('#module-customers .state')).toHaveText(on ? 'On' : 'Off');
  };
  await switchModule(false);
  await switchModule(true);
  await navigateIn(staff, 'Customers', 'Settings, Customer settings', 'Customer settings');
  const invitation = staff.getByRole('radio', { name: 'Invitation only', exact: true });
  await expect(invitation).toBeVisible();
  if (await invitation.isChecked()) {
    await staff.getByRole('radio', { name: 'Closed', exact: true }).check();
  } else await invitation.check();
  const saveMode = async (): Promise<void> => {
    await staff
      .locator('bx-customer-module-switch')
      .getByRole('button', { name: 'Save', exact: true })
      .click();
    await expect(
      staff.locator('bx-customer-module-switch').getByText('No changes', { exact: true }),
    ).toBeVisible();
  };
  await saveMode();
  if (!(await invitation.isChecked())) {
    await invitation.check();
    await saveMode();
  }
  await expect(invitation).toBeChecked();
  await staff.setViewportSize({ width: 390, height: 1000 });
  await staff.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await staff
    .getByRole('dialog', { name: 'Navigation', exact: true })
    .getByRole('link', { name: 'Customers', exact: true })
    .click();
  await expect(staff.locator('main h1')).toBeFocused();
  await staff.setViewportSize({ width: 1440, height: 1000 });
  // an empty list offers the same step a second time
  await staff
    .locator('.page-actions')
    .getByRole('button', { name: 'Invite customer', exact: true })
    .click();
  const invite = staff.getByRole('dialog', { name: 'Invite customer', exact: true });
  await invite.getByRole('textbox', { name: 'E-mail address', exact: true }).fill(email);
  await invite.getByRole('textbox', { name: 'Name (optional)', exact: true }).fill(name);
  await invite.getByRole('combobox', { name: 'Language', exact: true }).selectOption('en');
  const invitations = '**/api/admin/customers/invitations';
  let pending: Route | undefined;
  await staff.route(invitations, route => {
    if (route.request().method() === 'POST' && pending === undefined) {
      pending = route;
      return;
    }
    return route.continue();
  });
  try {
    await invite.getByRole('button', { name: 'Send invitation', exact: true }).click();
    await expect.poll(() => pending !== undefined).toBe(true);
    await staff.clock.fastForward(30_000);
    await expect(invite.getByRole('alert')).toContainText('The save outcome is unknown.');
    await expect(invite.getByRole('textbox', { name: 'E-mail address', exact: true })).toHaveValue(
      email,
    );
    await expect(invite.getByRole('textbox', { name: 'Name (optional)', exact: true })).toHaveValue(
      name,
    );
    await expect(
      invite.getByRole('button', { name: 'Send invitation', exact: true }),
    ).toBeEnabled();
    await invite.getByRole('button', { name: 'Retry save', exact: true }).click();
    await expect(invite).toBeHidden();
  } finally {
    await pending?.abort();
    await staff.unroute(invitations);
    await staff.clock.resume();
  }
  await expect(invite).toBeHidden();
  await staff.setViewportSize({ width: 390, height: 1000 });
  const card = staff
    .locator('bx-person-list .cards li')
    .filter({ has: staff.getByRole('link', { name, exact: true }) });
  await expect(card.locator('.customer-identity .address')).toHaveText(email);
  await expect(card.locator('.card-heading bx-menu-button')).toBeVisible();
  await expect(card.locator('.fact[data-type="action"]')).toHaveCount(0);
  await staff.setViewportSize({ width: 1440, height: 1000 });
  const table = await waitForTable(staff.locator('bx-person-list'));
  const customerLink = table.getByRole('link', { name, exact: true });
  await customerLink.click();
  const detail = staff.locator('bx-customer-detail');
  const header = staff.locator('.page-header');
  await expect(staff).toHaveURL(url => /\/customers\/legacy\/[0-9a-f-]{36}$/.test(url.pathname));
  const id = new URL(staff.url()).pathname.split('/').at(-1) ?? '';
  const directDetail = new URL(staff.url());
  directDetail.search = '';
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  const link = await mailLink(email, 1, '/en/account/invitation');
  await visitor.goto(new URL('login?lang=en', REAL_ADMIN).href);
  await submitSignIn(visitor, admin);
  const staffSession = await visitor.request.get(SITE_ORIGIN + '/api/me');
  const staffIdentity = (await staffSession.json()) as { id: string; email: string };
  expect(staffIdentity.email === admin.email).toBe(true);
  await gotoHydrated(visitor, link);
  await expect(visitor).toHaveURL(url => url.pathname === '/en/account/invitation');
  await visitor.getByLabel('New password').fill(password);
  await visitor.getByRole('button', { name: 'Set password', exact: true }).click();
  await expect(visitor).toHaveURL(url => url.pathname === '/en/account/profile');
  await expect(visitor.locator('bx-account-details')).toContainText(staffIdentity.email);
  const afterSetup = await visitor.request.get(SITE_ORIGIN + '/api/me');
  const preservedIdentity = (await afterSetup.json()) as { id: string };
  expect(preservedIdentity.id).toBe(staffIdentity.id);
  await visitor
    .locator('bx-account-area')
    .getByRole('button', { name: 'Sign out', exact: true })
    .click();
  await expect(visitor).toHaveURL(/\/en\/account\/sign-in\?notice=signedOut/);
  const anonymous = await visitor.request.get(SITE_ORIGIN + '/api/session');
  expect(anonymous.status()).toBe(200);
  expect(await anonymous.json()).toEqual({ authenticated: false });
  await visitor.getByRole('textbox', { name: 'E-mail address', exact: true }).fill(email);
  await visitor.getByLabel('Password').fill(password);
  await visitor.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(visitor.locator('bx-account-details')).toBeVisible();
  await staff.reload();
  for (const width of [390, 1024, 1440]) {
    await staff.setViewportSize({ width, height: 1000 });
    await expect(
      detail.getByRole('heading', { name: `Linked user · ${name}`, exact: true }),
    ).toBeVisible();
    expect(await staff.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await header.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await staff
    .getByRole('dialog', { name: `Deactivate ${name}?`, exact: true })
    .getByRole('button', { name: 'Deactivate', exact: true })
    .click();
  await expect(header.locator('bx-badge')).toHaveText('Deactivated');
  await staff.goto(directDetail.href);
  await expect(header.getByRole('button', { name: 'Reactivate', exact: true })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Deactivate', exact: true })).toHaveCount(0);
  await visitor.reload();
  await expect(visitor.locator('bx-customer-sign-in')).toBeVisible();
  await header.getByRole('button', { name: 'Move to trash', exact: true }).click();
  await staff
    .getByRole('dialog', { name: `Move "${name}" to trash?`, exact: true })
    .getByRole('button', { name: 'Move to trash', exact: true })
    .click();
  await expect(header.locator('bx-badge')).toHaveText('Trash');
  await staff.goto(directDetail.href);
  await expect(header.getByRole('button', { name: 'Restore', exact: true })).toBeVisible();
  await expect(
    header.getByRole('button', { name: 'Delete permanently', exact: true }),
  ).toBeVisible();
  await header.getByRole('link', { name: 'Back to customers', exact: true }).click();
  await staff.getByRole('tab', { name: /^Trash \(/ }).click();
  await customerLink.click();
  await header.getByRole('button', { name: 'Restore', exact: true }).click();
  await staff
    .getByRole('dialog', { name: `Restore "${name}"?`, exact: true })
    .getByRole('button', { name: 'Restore', exact: true })
    .click();
  await expect(header.locator('bx-badge')).toHaveText('Deactivated');
  await navigate(staff, 'Modules');
  await switchModule(false);
  expect((await visitor.request.get(SITE_ORIGIN + '/en/account')).status()).toBe(200);
  expect((await api.get(`${API}/api/me`)).status()).toBe(200);
  const kept = await api.get(`${API}/api/admin/legacy-customers/${id}`);
  expect(kept.status()).toBe(200);
  const customer = (await kept.json()) as { version: number; status: string };
  expect(customer.status).toBe('deactivated');
  expect((await api.get(`${API}/api/admin/legacy-customers/${id}/export`)).status()).toBe(200);
  await expect(
    staff.locator('.sidebar nav').getByRole('link', { name: 'Customers', exact: true }),
  ).toHaveCount(0);
  await staff
    .locator('#module-customers')
    .getByRole('button', { name: 'Personal data: access and erasure', exact: true })
    .click();
  await expect(staff.locator('main h1')).toBeFocused();
  await expect(
    staff.getByRole('button', { name: 'Invite customer', exact: true, includeHidden: true }),
  ).toHaveCount(0);
  await expect(staff.locator('bx-customer-module-notice').getByRole('status')).toContainText(
    'The module Customers is switched off.',
  );
  const row = table
    .getByRole('row')
    .filter({ has: staff.getByRole('link', { name, exact: true }) });
  await row.getByRole('button', { name: 'Actions', exact: true }).click();
  const menu = staff.getByRole('menu', { name: 'Actions', exact: true });
  await expect(menu).toBeVisible();
  await expect(
    menu.getByRole('menuitem', { name: 'Invite again', exact: true, includeHidden: true }),
  ).toHaveCount(0);
  await staff.keyboard.press('Escape');
  const settingsLink = staff
    .locator('bx-customer-module-notice')
    .getByRole('link', { name: 'Manage activation in Modules', exact: true });
  await expect(settingsLink).toHaveAttribute('href', '/admin/modules#m-customers');
  await expect(settingsLink).toHaveCSS('text-decoration-line', 'underline');
  await customerLink.click();
  await expect(staff).toHaveURL(url => url.pathname === directDetail.pathname);
  await expect(header.locator('bx-badge')).toHaveText('Deactivated');
  await expect(header.getByRole('button', { name: 'Reactivate', exact: true })).toBeDisabled();
  await expect(
    detail.getByRole('link', { name: 'Manage activation in Modules', exact: true }),
  ).toHaveAttribute('href', '/admin/modules#m-customers');
  expect(
    (
      await api.post(`${API}/api/admin/legacy-customers/${id}/restore`, {
        data: { version: customer.version },
      })
    ).status(),
  ).toBe(404);
  await header.getByRole('button', { name: 'Move to trash', exact: true }).click();
  await staff
    .getByRole('dialog')
    .getByRole('button', { name: 'Move to trash', exact: true })
    .click();
  await expect(header.locator('bx-badge')).toHaveText('Trash');
  await staff.goto(directDetail.href);
  await expect(header.getByRole('button', { name: 'Restore', exact: true })).toBeDisabled();
  await header.getByRole('button', { name: 'Delete permanently', exact: true }).click();
  await staff
    .getByRole('dialog')
    .getByRole('button', { name: 'Delete permanently', exact: true })
    .click();
  await expect(staff).toHaveURL(
    url => url.pathname === '/admin/customers' && url.searchParams.get('view') === 'trash',
  );
  await expect(staff.locator('bx-person-list')).toBeVisible();
  await expect(staff.getByRole('tab', { name: /^Trash \(/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(staff.getByText('Customer deleted permanently', { exact: true })).toBeVisible();
  await expect(detail).toHaveCount(0);
  await expect(staff.getByRole('link', { name, exact: true })).toHaveCount(0);
  expect((await api.get(`${API}/api/admin/legacy-customers/${id}`)).status()).toBe(404);
  await navigate(staff, 'Modules');
  await switchModule(true);
}
