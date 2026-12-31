import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type APIRequestContext, expect, type Locator, type Page } from '@playwright/test';

import { type AdminAccount } from '../helpers/admin';
import { adminText } from '../helpers/admin-text';
import { gotoHydrated, test, withTakenAddress } from '../helpers/browser';
import { withActiveModule } from '../helpers/modules';
import {
  ROOT,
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
  navigateIn,
  REAL_ADMIN,
  SITE_ORIGIN,
  signIn,
} from '../helpers/real-admin';
import { ENABLED_LOCALES } from '../helpers/site-languages';
import { capture, MAIL_DELIVERY_TIMEOUT, mailPart } from '../helpers/smtp4dev';
import { waitForTable } from '../helpers/table';

// Invitation links contain credentials. Keep them out of browser recordings.
test.use({ trace: 'off', video: 'off', screenshot: 'off' });

/** What the run is set up for, the same host key as the stack. */
const customerArea = (process.env['APP_MODULES_AVAILABLE'] ?? '')
  .split(',')
  .some(module => module.trim() === 'customer_account');

interface Staff {
  api: APIRequestContext;
  admin: AdminAccount;
  attempt: string;
}

/** Issue 2905: both installations serve the directory. Only account capabilities differ. */
async function onPersonModel(
  label: string,
  journey: (staff: Staff) => Promise<void>,
): Promise<void> {
  const attempt = randomBytes(8).toString('hex');
  resetLimits();
  const admin = createAdmin(label + '-' + attempt);
  const api = await apiSession(admin);
  try {
    await withActiveModule(api, API, test.info(), 'customers', async available => {
      expect(available).toBe(true);
      const list = await api.get(API + '/api/admin/customer-records?page=1&size=20');
      expect(list.status()).toBe(200);
      expect(await list.json()).toMatchObject({ model: 'person', customerArea });
      await journey({ api, admin, attempt });
    });
  } finally {
    await api.dispose();
  }
}

async function openList(page: Page, admin: AdminAccount): Promise<Locator> {
  await signIn(page, admin);
  // These journeys are written in English, which the admin speaks on every site (issue 3051).
  await page.goto(new URL('?lang=en', REAL_ADMIN).href);
  await navigateIn(page, 'Customers', 'Customers');
  const people = page.locator('bx-person-list');
  await expect(people).toBeVisible();
  return people;
}

/** Searches and waits for the answer of the list. */
async function search(page: Page, people: Locator, term: string): Promise<void> {
  const answered = page.waitForResponse(response => {
    const url = new URL(response.url());
    return (
      url.pathname.endsWith('/api/admin/customer-records') && url.searchParams.get('q') === term
    );
  });
  await people.locator('bx-search-field input').fill(term);
  await answered;
  const rows = people.locator('bx-list-rows');
  await expect(rows).toHaveAttribute('aria-busy', 'false');
  await expect(rows).not.toHaveAttribute('data-settling', '');
}

async function openCustomer(
  page: Page,
  people: Locator,
  term: string,
  name: string,
): Promise<string> {
  await search(page, people, term);
  // Rows or cards by width; the name is a link in both.
  await people.getByRole('link', { name, exact: true }).first().click();
  await expect(page.locator('bx-person-detail .form')).toBeVisible();
  return new URL(page.url()).pathname.split('/').at(-1) ?? '';
}

async function addAddress(page: Page): Promise<void> {
  const book = page.locator('bx-person-addresses');
  await book.getByRole('button', { name: 'Add address', exact: true }).first().click();
  const entry = page.getByRole('dialog', { name: 'Add address', exact: true });
  for (const [field, value] of [
    ['Street address', 'Home Street 1'],
    ['Postal code', '41542'],
    ['City', 'Dormagen'],
  ] as const)
    await entry.getByRole('textbox', { name: field }).fill(value);
  await entry.getByRole('combobox', { name: 'Country' }).selectOption('DE');
  await entry.getByRole('button', { name: 'Save address', exact: true }).click();
  await expect(entry).toBeHidden();
  await expect(book).toContainText('Home Street 1');
}

async function checkSharing(page: Page): Promise<void> {
  const book = page.locator('bx-person-addresses');
  if (customerArea) await expect(book).toContainText('Not shared');
  else {
    await expect(book).not.toContainText('Not shared');
    await expect(
      page.getByRole('button', { name: 'Share with customer', exact: true }),
    ).toHaveCount(0);
  }
}

async function share(page: Page): Promise<void> {
  await page
    .locator('.page-header')
    .getByRole('button', { name: 'Share with customer', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: /^Share with .+\?$/ });
  await dialog.getByRole('button', { name: 'Share with customer', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('bx-person-detail')).not.toContainText('Not shared');
}

async function save(page: Page): Promise<void> {
  const answered = page.waitForResponse(response => response.request().method() === 'PATCH');
  await page
    .locator('bx-person-detail')
    .getByRole('button', { name: 'Save changes', exact: true })
    .click();
  expect((await answered).status()).toBe(200);
}

test('staff add, find, change, trash, restore and delete a private customer without account', async ({
  page,
}) => {
  await onPersonModel('people-operator', async ({ api, admin, attempt }) => {
    const email = address('guest-' + attempt);
    const name = 'Grace Hopper ' + attempt;
    const people = await openList(page, admin);
    // An empty list offers the action a second time; the journey takes the one of the page header.
    const header = page.locator('.page-header');
    const add = header.getByRole('button', { name: 'Add customer', exact: true });
    // Nothing of the account model is offered.
    await expect(page.getByRole('button', { name: 'Invite customer', exact: true })).toHaveCount(0);

    await add.click();
    const dialog = page.getByRole('dialog', { name: 'Add customer', exact: true });
    await dialog
      .getByRole('textbox', { name: 'E-mail address (optional)', exact: true })
      .fill(email);
    await dialog.getByRole('textbox', { name: 'First name (optional)', exact: true }).fill('Grace');
    await dialog
      .getByRole('textbox', { name: 'Last name (optional)', exact: true })
      .fill('Hopper ' + attempt);
    await dialog
      .getByRole('textbox', { name: 'Phone (optional)', exact: true })
      .fill('+49/2133.000');
    await dialog.getByRole('button', { name: 'Add customer', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/Customer number · [0-9]+/).first()).toBeVisible();
    await page.getByRole('link', { name: 'Back to customers' }).first().click();

    // A second customer with the same address is refused and names the first.
    await add.click();
    await dialog
      .getByRole('textbox', { name: 'E-mail address (optional)', exact: true })
      .fill(email);
    const refused = await withTakenAddress(page, async () => {
      await dialog.getByRole('button', { name: 'Add customer', exact: true }).click();
      await expect(dialog.getByRole('alert')).toContainText(
        'This address already belongs to a customer.',
      );
    });
    expect(await refused.json()).toMatchObject({ code: 'customer_exists' });
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
    const discard = page.getByRole('dialog', { name: 'Discard unsaved changes?', exact: true });
    await cancel.click();
    await discard.getByRole('button', { name: 'Keep editing', exact: true }).click();
    await expect(discard).toBeHidden();
    await expect(
      dialog.getByRole('textbox', { name: 'E-mail address (optional)', exact: true }),
    ).toHaveValue(email);
    await cancel.click();
    await discard.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(discard).toBeHidden();
    await expect(dialog).toBeHidden();

    await add.click();
    await dialog
      .getByRole('textbox', { name: 'E-mail address (optional)', exact: true })
      .fill(email);
    await dialog.getByRole('textbox', { name: 'First name (optional)' }).fill('Grace');
    // A modal question makes the underlying form inert, so inspect its native controls.
    const form = page.locator('bx-person-create dialog:has(form)');
    const checkDraft = async (): Promise<void> => {
      // Let the browser deliver a queued native close and Angular render the result.
      await page.evaluate(
        () =>
          new Promise<void>(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await expect(form).toBeVisible();
      await expect(form.locator('input[type="email"]')).toHaveValue(email);
      await expect(form.getByLabel('First name (optional)')).toHaveValue('Grace');
    };
    const answerDiscard = async (name: 'Keep editing' | 'Discard changes'): Promise<void> => {
      await expect(discard).toBeVisible();
      await discard.getByRole('button', { name, exact: true }).click({ timeout: 1_000 });
      await expect(discard).toBeHidden();
    };
    await page.keyboard.press('Escape');
    await expect(discard).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(discard).toBeHidden();
    await expect(cancel).toBeVisible();
    await page.keyboard.press('Escape');
    await checkDraft();
    await answerDiscard('Keep editing');
    // Repeated downs without an intervening up send keydown with repeat set.
    try {
      for (let press = 0; press < 4; press++) await page.keyboard.down('Escape');
    } finally {
      await page.keyboard.up('Escape');
    }
    await checkDraft();
    await answerDiscard('Discard changes');
    await expect(form).toBeHidden();

    const guests = page.getByRole('tab', { name: /^Without account \(\d+\)$/ });
    if (customerArea) await guests.click();
    else await expect(guests).toHaveCount(0);
    await search(page, people, email);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect(people.getByRole('link', { name, exact: true }).first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    const desktop = await waitForTable(people);
    await expect(desktop).toContainText('Customer number');
    if (customerArea) await expect(desktop).toContainText('Last sign-in');
    for (const cell of await desktop.locator('.contact').all()) {
      expect(await cell.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    if (customerArea) {
      await expect(
        people.getByText('No account', { exact: true }).filter({ visible: true }),
      ).toBeVisible();
      await page.setViewportSize({ width: 1920, height: 1000 });
    }
    const table = await waitForTable(people);
    if (customerArea) await expect(table).toContainText('No account');
    else await expect(table).not.toContainText('No account');
    expect(page.url()).not.toContain(attempt);
    await table.getByRole('link', { name, exact: true }).click();

    const detail = page.locator('bx-person-detail');
    await expect(detail).toBeVisible();
    const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    // The telephone typed with the new customer is the first contact detail.
    await expect(page.locator('bx-person-contacts')).toContainText('+49 2133 000');
    await detail
      .getByRole('textbox', { name: 'First name (optional)', exact: true })
      .fill('Grace B.');
    await save(page);
    await expect(page.getByText('Changes saved.')).toBeVisible();
    const stored = await api.get(`${API}/api/admin/customer-records/${id}`);
    const record: unknown = await stored.json();
    expect(record).toMatchObject({
      model: 'person',
      kind: 'person',
      mainPerson: { email, firstName: 'Grace B.', profileSource: 'staff' },
    });

    if (customerArea) expect(record).toMatchObject({ mainPerson: { account: null } });
    else expect(record).not.toHaveProperty('mainPerson.account');

    // One address of the book: it is not shared until staff share it.
    await addAddress(page);
    await checkSharing(page);
    if (customerArea) await share(page);
    const books = await api.get(`${API}/api/admin/customer-records/${id}/addresses`);
    expect(await books.json()).toMatchObject({
      total: 1,
      items: [{ street: 'Home Street 1', isDefaultBilling: true, source: 'staff' }],
    });

    const downloading = page.waitForEvent('download');
    await header.getByRole('button', { name: 'Export data', exact: true }).click();
    const file = await downloading;
    expect(file.suggestedFilename()).toBe('customer.json');
    expect(JSON.parse(readFileSync(await file.path(), 'utf8'))).toMatchObject({
      customer: { kind: 'person', source: 'staff' },
      persons: [{ email, contacts: [{ kind: 'phone', value: '+49 2133 000' }] }],
      addresses: [{ street: 'Home Street 1', source: 'staff' }],
    });

    const confirm = page.getByRole('dialog');
    // A truncated reply leaves the outcome unknown. Only the next request reaches the server.
    await page.route(
      `**/api/admin/customer-records/${id}/trash`,
      route => route.fulfill({ contentType: 'application/json', body: '{' }),
      { times: 1 },
    );
    await header.getByRole('button', { name: 'Move to trash', exact: true }).click();
    const action = confirm.getByRole('button', { name: 'Move to trash', exact: true });
    await action.focus();
    await action.press('Enter');
    await expect(confirm.getByRole('alert')).toContainText('Result unknown.');
    const reload = confirm.getByRole('button', { name: 'Reload', exact: true });
    await expect(reload).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(confirm).toBeHidden();

    await header.getByRole('button', { name: 'Move to trash', exact: true }).click();
    await confirm.getByRole('button', { name: 'Move to trash', exact: true }).click();
    await expect(detail).toContainText('In the trash since');
    await expect(detail.getByRole('button', { name: 'Save changes', exact: true })).toHaveCount(0);

    await header.getByRole('button', { name: 'Restore', exact: true }).click();
    await confirm.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(detail.getByRole('button', { name: 'Save changes', exact: true })).toBeVisible();

    await header.getByRole('button', { name: 'Move to trash', exact: true }).click();
    await confirm.getByRole('button', { name: 'Move to trash', exact: true }).click();
    await expect(detail).toContainText('In the trash since');
    await header.getByRole('button', { name: 'Delete permanently', exact: true }).click();
    await confirm.getByRole('button', { name: 'Delete permanently', exact: true }).click();
    await expect(people).toBeVisible();
    await expect(page).toHaveURL(url => url.searchParams.get('view') === 'trash');
    // Right after the message of the trash, and while the list opens (issue 3050).
    await expect(page.getByText('Customer deleted permanently', { exact: true })).toBeVisible();
    await expect(people.getByRole('link', { name, exact: true })).toHaveCount(0);
    expect((await api.get(`${API}/api/admin/customer-records/${id}`)).status()).toBe(404);
  });
});

test('staff manage three contact persons without creating an account', async ({ page }) => {
  await onPersonModel('directory', async ({ api, admin, attempt }) => {
    const company = 'Directory Transportlogistikdienstleistungen ' + attempt;
    const created = await api.post(API + '/api/admin/customer-records', {
      data: { kind: 'company', companyName: company },
    });
    expect(created.status()).toBe(201);
    const people = await openList(page, admin);
    const directory = new URL(page.url());
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const locale of ENABLED_LOCALES) {
      directory.searchParams.set('lang', locale);
      await page.goto(directory.href);
      await expect(page.locator('.sidebar-toggle')).toHaveAttribute('aria-expanded', 'true');
      const table = await waitForTable(people);
      await expect(table.locator('thead')).toContainText(
        adminText('admin.people.number.label', {}, locale),
      );
      await expect(table.locator('tbody tr').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(
        await table.evaluate(
          element => element.scrollWidth <= (element.parentElement?.clientWidth ?? 0),
        ),
        locale,
      ).toBe(true);
    }
    directory.searchParams.set('lang', 'en');
    await page.setViewportSize({ width: 390, height: 900 });
    directory.hash = 'text200';
    await page.addInitScript(() => {
      if (location.hash !== '#text200') return;
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('html{font-size:200% !important}');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    });
    await page.goto(directory.href);
    await search(page, people, attempt);
    const longName = people.getByRole('link', { name: company, exact: true });
    await expect(longName).toBeVisible();
    await expect(page.locator('html')).toHaveCSS('font-size', '32px');
    expect(await longName.evaluate(link => link.scrollWidth <= link.clientWidth)).toBe(true);
    directory.hash = '';
    await page.goto(directory.href);
    const id = await openCustomer(page, people, company, company);
    const list = page.locator('bx-company-people');
    await expect(list).toContainText('No contact persons yet');
    for (const [index, name] of ['First', 'Second', 'Third'].entries()) {
      await page.setViewportSize({ width: index === 1 ? 1440 : 390, height: 900 });
      const add = list.getByRole('button', { name: 'Add contact person', exact: true });
      await expect(add).toBeEnabled();
      await add.click();
      const dialog = page.getByRole('dialog', { name: 'Add contact person', exact: true });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('textbox', { name: /Last name/ }).fill(name);
      await dialog
        .getByRole('textbox', { name: 'Function (optional)', exact: true })
        .fill('Purchasing');
      await dialog.getByRole('button', { name: 'Add contact person', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(list.getByRole('button', { name, exact: true })).toBeVisible();
      await expect(list.getByRole('button', { name, exact: true })).toBeFocused();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
    }
    // The menu closes on scroll or resize. Reach the trigger in the intended layout first.
    const choose = async (layout: Locator, action: string): Promise<void> => {
      const trigger = layout.getByRole('button', { name: 'Actions for Third', exact: true });
      await expect(trigger).toBeVisible();
      await trigger.scrollIntoViewIfNeeded();
      await expect(trigger).toBeInViewport({ ratio: 1 });
      await trigger.click();
      const item = layout.getByRole('menuitem', { name: action, exact: true });
      await expect(item).toBeEnabled();
      await item.click();
    };
    await choose(
      list.getByRole('list', { name: 'Contact persons', exact: true }),
      'Make main contact',
    );
    await expect(list.locator('.select:visible').first()).toHaveText('Third');
    // Issue 2905: the oldest remaining contact succeeds Third. IDs break same-second ties.
    const successor = sql(
      'SELECT last_name FROM customer_person WHERE customer_id = ? AND last_name <> ? ORDER BY created_at, id',
      id,
      'Third',
    )[0]?.['last_name'];
    if (successor !== 'First' && successor !== 'Second') throw new Error('Missing successor');
    await page.setViewportSize({ width: 1440, height: 900 });
    // Issue 3050: one of them asks what is stored, then to be deleted. An address and a text of the company name them.
    const records = `${API}/api/admin/customer-records/${id}`;
    for (const [path, data] of [
      [
        'addresses',
        { firstName: '', lastName: 'Third', company: '', street: 'Gate 3', line2: '' } as const,
      ],
      ['contacts', { personId: null, kind: 'phone', value: '+49 2133 3', label: 'Third, gate' }],
    ] as const) {
      const { version } = (await (await api.get(records)).json()) as { version: number };
      const place = { postalCode: '41542', city: 'Dormagen', region: '', country: 'DE', phone: '' };
      const added = await api.post(`${records}/${path}`, {
        data: { version, ...(path === 'addresses' ? place : {}), ...data },
      });
      expect(added.status(), await added.text()).toBe(201);
    }
    await page.reload();
    await choose(await waitForTable(list), 'Export data');
    const request = page.getByRole('dialog', { name: 'Export the data of Third', exact: true });
    // What staff typed is not in the file, so all of it is listed, first what names the person.
    await expect(request.getByRole('listitem')).toHaveText([
      /^\s*Address: Third, Gate 3, 41542, Dormagen, DE\s*$/,
      /^\s*Contact detail: \+49 2133 3, Third, gate\s*$/,
      /^\s*Function: Purchasing\s*$/,
      new RegExp(`^\\s*Company name: ${company}\\s*$`),
    ]);
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      request.getByRole('button', { name: 'Export data', exact: true }).click(),
    ]);
    await expect(request).toBeHidden();
    expect(file.suggestedFilename()).toBe('contact-person.json');
    const held = readFileSync(await file.path(), 'utf8');
    expect(JSON.parse(held)).toMatchObject({
      customer: { kind: 'company' },
      persons: [{ lastName: 'Third' }],
    });
    expect(held).not.toMatch(/First|Second|Third, gate|Gate 3|Purchasing/);
    expect(held).not.toContain(company);
    await page
      .locator('.page-header')
      .getByRole('button', { name: 'Export data', exact: true })
      .click();
    const everybody = page.getByRole('dialog', { name: /^Export the data of Directory/ });
    await expect(everybody).toContainText('all contact persons of the company (3)');
    await everybody.getByRole('button', { name: 'Cancel', exact: true }).click();

    await choose(await waitForTable(list), 'Remove contact person');
    const removal = page.getByRole('dialog', { name: /as contact person\?$/ });
    await expect(removal).toContainText('The name disappears from the addresses');
    await expect(removal.getByRole('listitem')).toHaveText(['Contact detail: Third, gate']);
    await removal.getByRole('button', { name: 'Remove contact person', exact: true }).click();
    await expect(page.locator('bx-person-addresses')).toContainText('Gate 3');
    await expect(page.locator('bx-person-addresses')).not.toContainText('Third');
    await expect(list.locator('.select:visible').first()).toHaveText(successor);
    const stored = await api.get(API + '/api/admin/customer-records/' + id + '/persons');
    const { total, items } = (await stored.json()) as {
      total: number;
      items: { lastName: string; main: boolean }[];
    };
    expect(total).toBe(2);
    expect(items.sort((a, b) => a.lastName.localeCompare(b.lastName))).toMatchObject([
      { lastName: 'First', main: successor === 'First' },
      { lastName: 'Second', main: successor === 'Second' },
    ]);
    if (!customerArea)
      await expect(page.locator('bx-person-detail')).not.toContainText(
        /account|invitation|sign in/i,
      );
  });
});

test('staff keep a company, correct its contact person’s address and find it again', async ({
  page,
}) => {
  // Every step of a company journey is a write followed by a read.
  test.slow();
  await onPersonModel('company-operator', async ({ api, admin, attempt }) => {
    const company = 'Analytical Engines ' + attempt;
    const contact = 'Lovelace ' + attempt;
    const phone = '+49 2133 ' + String(Number.parseInt(attempt.slice(0, 6), 16));
    const people = await openList(page, admin);
    await page
      .locator('.page-header')
      .getByRole('button', { name: 'Add customer', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Add customer', exact: true });
    await dialog.getByRole('combobox', { name: 'Type', exact: true }).selectOption('company');
    await dialog.getByRole('textbox', { name: 'Company name', exact: true }).fill(company);
    await dialog
      .getByRole('textbox', { name: 'Company phone (optional)', exact: true })
      .fill(phone);
    await dialog.getByRole('button', { name: 'Add contact person', exact: true }).click();
    await dialog
      .getByRole('textbox', { name: 'Function (optional)', exact: true })
      .fill('Purchasing');
    await dialog
      .getByRole('textbox', { name: 'E-mail address (optional)', exact: true })
      .fill(address('typo-' + attempt));
    await dialog.getByRole('textbox', { name: 'Last name (optional)', exact: true }).fill(contact);
    await dialog.getByRole('button', { name: 'Add customer', exact: true }).click();
    await expect(dialog).toBeHidden();

    await expect(page.getByText(/Customer number · [0-9]+/).first()).toBeVisible();
    await page.getByRole('link', { name: 'Back to customers' }).first().click();
    const id = await openCustomer(page, people, contact, company);
    const contacts = page.locator('bx-person-contacts');
    await contacts.getByRole('button', { name: 'Add contact detail', exact: true }).click();
    const entry = page.getByRole('dialog', { name: 'Add contact detail', exact: true });
    await entry.getByRole('combobox', { name: 'Kind of contact' }).selectOption('email');
    await entry.getByRole('textbox', { name: 'E-mail' }).fill(address('info-' + attempt));
    await entry.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(entry).toBeHidden();
    await expect(contacts).toContainText(address('info-' + attempt));
    await addAddress(page);
    if (customerArea) await share(page);

    // The corrected address gets a new holder: everything is hidden again until staff share it.
    const detail = page.locator('bx-person-detail');
    await expect(detail.locator('bx-company-people')).toContainText('Purchasing');
    await detail.getByRole('button', { name: contact, exact: true }).click();
    const edit = page.getByRole('dialog', { name: contact, exact: true });
    await edit
      .getByRole('textbox', { name: 'E-mail address (optional)', exact: true })
      .fill(address('right-' + attempt));
    await edit.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(edit).toBeHidden();
    await expect(detail.getByRole('button', { name: contact, exact: true })).toBeFocused();
    await checkSharing(page);
    const stored = await api.get(`${API}/api/admin/customer-records/${id}`);
    expect(await stored.json()).toMatchObject({
      sharedAt: null,
      mainPerson: { email: address('right-' + attempt), sharedAt: null },
    });
    const details = await api.get(`${API}/api/admin/customer-records/${id}/contacts`);
    const { items } = (await details.json()) as { items: { sharedAt: string | null }[] };
    expect(items.map(item => item.sharedAt)).toEqual([null, null]);
    if (customerArea) await share(page);

    await page.getByRole('link', { name: 'Back to customers' }).first().click();
    for (const term of [phone, contact]) {
      await search(page, people, term);
      await expect(people.getByRole('link', { name: company, exact: true }).first()).toBeVisible();
      // Found, and nothing else with it.
      await expect(people).toContainText('1 customer shown');
    }

    // Reserve a different address without creating an account.
    const taken = address('taken-' + attempt);
    const other = await api.post(API + '/api/admin/customer-records', {
      headers: { 'Content-Type': 'application/json' },
      data: { kind: 'person', mainPerson: { email: taken } },
    });
    expect(other.status()).toBe(201);
    const path = `/api/admin/customer-records/${id}`;
    // The record opens the form. Hold the independent contact read until the draft has changed.
    let release!: () => void;
    const edited = new Promise<void>(resolve => {
      release = resolve;
    });
    let pending = false;
    await page.route(
      url => url.pathname === path + '/contacts',
      async route => {
        expect(route.request().method()).toBe('GET');
        const response = await route.fetch();
        pending = true;
        await edited;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await people.getByRole('link', { name: company, exact: true }).first().click();
    const type = detail.getByRole('combobox', { name: 'Type', exact: true });
    const last = detail.getByRole('textbox', { name: 'Last name (optional)', exact: true });
    const email = detail.getByRole('textbox', { name: 'E-mail address', exact: true });
    const changed = 'Byron ' + attempt;
    try {
      await expect.poll(() => pending).toBe(true);
      await type.selectOption('person');
      await last.fill(changed);
      await expect(contacts).not.toContainText(address('info-' + attempt));
    } finally {
      release();
    }
    await expect(contacts).toContainText(address('info-' + attempt));
    await expect(type).toHaveValue('person');
    await expect(last).toHaveValue(changed);
    await email.fill(taken);
    const turnPrivate = async (): Promise<void> => {
      await detail.getByRole('button', { name: 'Save changes', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'Continue as a private customer?', exact: true })
        .getByRole('button', { name: 'Continue as private customer', exact: true })
        .click();
    };
    const refusal = await withTakenAddress(
      page,
      async () => {
        await turnPrivate();
        await expect(detail.getByRole('alert')).toContainText(
          'This address already belongs to a customer.',
        );
      },
      id,
    );
    expect(await refusal.json()).toMatchObject({ code: 'customer_exists' });
    await expect(type).toHaveValue('person');
    await expect(last).toHaveValue(changed);
    await expect(email).toHaveValue(taken);
    await email.fill(address('right-' + attempt));
    const saved = page.waitForResponse(
      response =>
        new URL(response.url()).pathname === path && response.request().method() === 'PATCH',
    );
    await turnPrivate();
    expect((await saved).status()).toBe(200);
    const updated = await api.get(API + path);
    expect(await updated.json()).toMatchObject({
      kind: 'person',
      companyName: null,
      mainPerson: { email: address('right-' + attempt), lastName: changed },
    });
  });
});

test('staff replace a mistyped address that already has an account, as the handbook describes', {
  tag: ['@person-model', '@customer-account'],
}, async ({ page }) => {
  test.skip(!customerArea, 'Requires the customer area.');
  await onPersonModel('wrong-address-operator', async ({ api, admin, attempt }) => {
    const typed = address('stranger-' + attempt);
    const right = address('owner-' + attempt);
    const name = 'Hopper ' + attempt;
    const headers = { 'Content-Type': 'application/json' };
    const created = await api.post(`${API}/api/admin/customers`, {
      headers,
      data: { mainPerson: { email: typed, lastName: name } },
    });
    expect(created.status(), await created.text()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const added = await api.post(`${API}/api/admin/customers/${id}/addresses`, {
      headers,
      data: {
        version: 1,
        lastName: name,
        street: 'Home Street 1',
        postalCode: '41542',
        city: 'Dormagen',
        country: 'DE',
      },
    });
    expect(added.status(), await added.text()).toBe(201);

    await withActiveModule(api, API, test.info(), 'customer_account', async () => {
      grantAccount(typed);
      const people = await openList(page, admin);
      await openCustomer(page, people, typed, name);
      const detail = page.locator('bx-person-detail');
      await expect(detail).toContainText('This customer has an account');

      const type = detail.getByRole('combobox', { name: 'Type', exact: true });
      await type.selectOption('company');
      await detail.getByRole('textbox', { name: 'Company name', exact: true }).fill(name);
      await save(page);
      await detail.getByRole('button', { name: 'Actions for ' + name, exact: true }).click();
      await detail.getByRole('menuitem', { name: 'Remove contact person', exact: true }).click();
      const removal = page.getByRole('dialog', { name: /as contact person\?$/ });
      await removal.getByRole('button', { name: 'Remove contact person', exact: true }).click();
      await expect(removal).toBeHidden();
      await detail.getByRole('button', { name: 'Add contact person', exact: true }).click();
      await detail
        .getByRole('textbox', { name: 'E-mail address (optional)', exact: true })
        .fill(right);
      await detail.getByRole('textbox', { name: 'Last name (optional)', exact: true }).fill(name);
      const add = page.getByRole('dialog', { name: 'Add contact person', exact: true });
      await add.getByRole('button', { name: 'Add contact person', exact: true }).click();
      await expect(add).toBeHidden();
      await type.selectOption('person');
      const saved = page.waitForResponse(
        response =>
          new URL(response.url()).pathname === `/api/admin/customer-records/${id}` &&
          response.request().method() === 'PATCH',
      );
      await detail.getByRole('button', { name: 'Save changes', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'Continue as a private customer?', exact: true })
        .getByRole('button', { name: 'Continue as private customer', exact: true })
        .click();
      expect((await saved).status()).toBe(200);
      await expect(type).toHaveValue('person');
      await expect(detail).toContainText(right);

      const stored = await api.get(`${API}/api/admin/customers/${id}`);
      expect(await stored.json()).toMatchObject({
        kind: 'person',
        companyName: null,
        mainPerson: { email: right, account: null },
      });
      const book = await api.get(`${API}/api/admin/customers/${id}/addresses`);
      expect(await book.json()).toMatchObject({ total: 1, items: [{ street: 'Home Street 1' }] });
    });
  });
});

// Keep the mail journey when the website starts accepting customer area links (issue 2906).
test.describe('customer area mail sent by staff', () => {
  test('each mail opens its intended page', {
    tag: ['@person-model', '@customer-account'],
  }, async ({ page }) => {
    test.skip(!customerArea, 'Requires the customer area.');
    await onPersonModel('customer-mail', async ({ api, attempt }) => {
      await withActiveModule(api, API, test.info(), 'customer_account', async available => {
        expect(available).toBe(true);
        const base = API + '/api/admin/customers';
        const list = await api.get(base);
        const { customerAccountPages } = (await list.json()) as { customerAccountPages: boolean };
        expect(typeof customerAccountPages).toBe('boolean');
        const fresh = address('fresh-' + attempt);
        const guest = address('guest-' + attempt);
        const corrected = address('corrected-' + attempt);
        const active = address('active-' + attempt);
        resetMailBudgetWindow([fresh, guest, corrected, active]);
        const worker = workerRunning() ? undefined : startWorker();
        const fields = (email: string) => ({ mainPerson: { email, locale: 'en' } });
        const add = async (email: string) => {
          const created = await api.post(base, { data: fields(email) });
          expect(created.status()).toBe(201);
          const { id, mainPerson } = (await created.json()) as {
            id: string;
            mainPerson: { id: string };
          };
          return {
            customer: base + '/' + id,
            person: base + '/' + id + '/persons/' + mainPerson.id,
          };
        };
        try {
          const invitation = await api.post(base + '/invitations', { data: fields(fresh) });
          const { customer, person: target } = await add(guest);
          const existing = await api.post(target + '/invite', { data: { version: 1 } });
          if (customerAccountPages) {
            expect(invitation.status()).toBe(201);
            expect(existing.status()).toBe(200);
            await openMail(page, fresh, 'invitation');
            await openMail(page, guest, 'invitation');
            const change = await api.patch(customer, {
              data: { version: 2, mainPerson: { email: corrected } },
            });
            expect(change.status()).toBe(200);
            const resend = await api.post(target + '/invite/resend', { data: { version: 3 } });
            expect(resend.status()).toBe(202);
            await openMail(page, corrected, 'invitation');
          } else {
            const resend = await api.post(target + '/invite/resend', { data: { version: 1 } });
            for (const response of [invitation, existing, resend]) {
              expect(response.status()).toBe(409);
              expect(await response.json()).toMatchObject({ type: 'customer_pages_unavailable' });
            }
          }
          const holder = await add(active);
          grantAccount(active);
          const detail = await api.get(holder.customer);
          const { version } = (await detail.json()) as { version: number };
          const shut = await api.post(holder.person + '/deactivate', { data: { version } });
          expect(shut.status()).toBe(200);
          const opened = await api.post(holder.person + '/reactivate', {
            data: { version: version + 1, notify: true },
          });
          expect(opened.status()).toBe(200);
          await openMail(page, active, 'sign-in');
          if (!customerAccountPages) {
            const inbox = await capture('Default', 'INBOX');
            for (const email of [fresh, guest])
              expect(inbox.some(mail => mail.headers['to']?.includes(email))).toBe(false);
          }
        } finally {
          await stopWorker(worker);
        }
      });
    });
  });
});

async function openMail(
  page: Page,
  email: string,
  action: 'invitation' | 'sign-in',
): Promise<void> {
  const received = async () =>
    (await capture('Default', 'INBOX')).filter(mail => mail.headers['to']?.includes(email));
  await expect
    .poll(async () => (await received()).length, { timeout: MAIL_DELIVERY_TIMEOUT })
    .toBe(1);
  const [message] = await received();
  if (!message) throw new Error('Missing customer mail');
  const body = await mailPart(message.id, 'plaintext');
  const path = '/en/account/' + action;
  const link = body.match(/https?:\/\/[^\s<>]+/g)?.find(value => new URL(value).pathname === path);
  if (!link || new URL(link).origin !== SITE_ORIGIN) throw new Error('Missing local customer link');
  if (action === 'invitation' && !new URL(link).searchParams.has('token'))
    throw new Error('Missing invitation token');
  await gotoHydrated(page, link);
  if (action === 'invitation')
    await expect(page.getByLabel('New password', { exact: true })).toBeVisible();
  else await expect(page.locator('bx-customer-sign-in input[type="password"]')).toBeVisible();
}

/** A sign-in for a customer staff added, as somebody who registered would have it; the password is never used. */
function grantAccount(email: string): void {
  execFileSync(join(ROOT, 'bin', 'dev-native-console.sh'), ['app:customer:grant-account', email], {
    input: `${randomBytes(24).toString('base64url')}\n`,
    encoding: 'utf8',
  });
}
