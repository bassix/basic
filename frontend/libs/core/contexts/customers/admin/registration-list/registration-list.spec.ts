import { TestBed } from '@angular/core/testing';
import { convertToParamMap, Router } from '@angular/router';
import { type RouterTestingHarness } from '@angular/router/testing';
import { ApiError, ModuleState } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type Registration, RegistrationsApi } from '@basic/contexts/customers/api';
import { type FakeRegistrationsApi } from '@basic/contexts/customers/api/fake';
import { Subject, switchMap, throwError } from 'rxjs';

import { activeFilters, find, frame, plainText } from '../../../../testing/dom';
import { button, personTesting, quiet, searched, type } from '../person-testing';
import { registrationListState } from '../registration-data';

const PATH = '/customers/registrations';
const HOUR = 3_600_000;
const at = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString();

function registration(name: string, fields: Partial<Registration> = {}): Registration {
  return {
    id: 'id-' + name,
    email: name + '-canary@example.invalid',
    firstName: null,
    lastName: null,
    locale: 'pl',
    status: 'pending',
    linkExpiresAt: at(5),
    pendingSince: at(-1),
    createdAt: at(-1),
    version: 1,
    ...fields,
  };
}

const fake = (): FakeRegistrationsApi => TestBed.inject(RegistrationsApi) as FakeRegistrationsApi;

async function open(
  registrations: Registration[],
  path = PATH,
): Promise<{ harness: RouterTestingHarness; root: HTMLElement }> {
  const harness = await personTesting(path, 'person', () => {
    fake().registrations = registrations;
  });
  const root = harness.fixture.nativeElement as HTMLElement;
  document.body.append(root);
  return { harness, root };
}

const cells = (root: HTMLElement): string[][] =>
  [...root.querySelectorAll('bx-table tbody tr')].map(row =>
    [...row.querySelectorAll('th, td')].slice(0, 5).map(plainText),
  );
const menuOf = (root: HTMLElement, name: string): HTMLButtonElement =>
  find<HTMLButtonElement>(root, `table [data-entry="id-${name}"] button`);

async function act(
  { harness, root }: { harness: RouterTestingHarness; root: HTMLElement },
  name: string,
  action: string,
): Promise<HTMLElement> {
  menuOf(root, name).click();
  await quiet(harness);
  button(find(root, `table [data-entry="id-${name}"]`), action).click();
  await quiet(harness);
  return find(root, 'dialog[open]');
}

async function later({ harness }: { harness: RouterTestingHarness }): Promise<void> {
  await quiet(harness);
  await frame();
  await quiet(harness);
}

describe('registrations', () => {
  afterEach(() => document.body.replaceChildren());

  it('says who waits since when, and when the link of the mail expires', async () => {
    const { root } = await open([
      registration('fresh', { firstName: 'Ada', lastName: 'Canary' }),
      registration('late', { linkExpiresAt: at(-1), pendingSince: at(-60) }),
      registration('restored', { linkExpiresAt: null, pendingSince: at(-70) }),
      registration('old', { status: 'expired', linkExpiresAt: null, pendingSince: at(-400) }),
      registration('gone', { status: 'trash', linkExpiresAt: null }),
    ]);
    const rows = cells(root);
    // The newest first, without the trash; the name stands below the address and only where there is one.
    expect(rows.map(row => row[0])).toEqual([
      expect.stringMatching(/^fresh-canary@example\.invalid\s*Ada Canary$/),
      'late-canary@example.invalid',
      'restored-canary@example.invalid',
      'old-canary@example.invalid',
    ]);
    expect(rows.map(row => row[1])).toEqual(['Pending', 'Pending', 'Pending', 'Expired']);
    expect(rows.map(row => row[2])).toEqual(['Polish', 'Polish', 'Polish', 'Polish']);
    expect(rows[0]?.[4]).toMatch(/^Expires \d\d\/\d\d\/\d{4}, \d\d:\d\d$/);
    expect(rows.slice(1).map(row => row[4])).toEqual([
      'No valid link',
      'No valid link',
      'No valid link',
    ]);
    // No detail page, so no address is a link; nothing personal in the address of the page.
    expect(root.querySelector('bx-table a')).toBeNull();
    expect(root.textContent).toContain('You do not need to do anything');
    for (const tab of ['All (4)', 'Pending (3)', 'Expired (1)', 'Trash (1)'])
      expect(root.textContent).toContain(tab);
    expect(root.textContent).toContain('4 registrations shown');
    expect(find(root, '.back').getAttribute('href')).toBe('/customers');
  });

  it('moves one to the trash with the version of the list and hands the focus to the next entry', async () => {
    const page = await open([
      registration('first', { pendingSince: at(-1), version: 4 }),
      registration('second', { pendingSince: at(-2) }),
      registration('third', { pendingSince: at(-3) }),
    ]);
    const call = jest.spyOn(fake(), 'act');
    const dialog = await act(page, 'first', 'Move to trash');
    expect(dialog.textContent).toContain('This address cannot register again until you restore');
    expect(call).not.toHaveBeenCalled();
    button(dialog, 'Move to trash').click();
    await later(page);
    expect(call.mock.calls.map(([one, action]) => [one.id, one.version, action])).toEqual([
      ['id-first', 4, 'trash'],
    ]);
    expect(page.root.querySelector('dialog[open]')).toBeNull();
    expect(
      TestBed.inject(ToastService)
        .toasts()
        .map(toast => toast.message),
    ).toEqual(['"first-canary@example.invalid" is in the trash.']);
    expect(page.root.textContent).toContain('Trash (1)');
    expect(document.activeElement).toBe(menuOf(page.root, 'second'));

    // Nothing follows the last entry: the page heading takes the focus.
    const heading = document.createElement('h1');
    document.body.prepend(heading);
    button(await act(page, 'third', 'Move to trash'), 'Move to trash').click();
    await later(page);
    expect(cells(page.root)).toHaveLength(1);
    expect(document.activeElement).toBe(heading);
  });

  it('leaves the focus with a person who went on to the search while the list loaded', async () => {
    const page = await open([registration('one'), registration('two', { pendingSince: at(-2) })]);
    const dialog = await act(page, 'one', 'Move to trash');
    const load = fake().page.bind(fake());
    const held = new Subject<void>();
    jest.spyOn(fake(), 'page').mockImplementation(query => held.pipe(switchMap(() => load(query))));
    button(dialog, 'Move to trash').click();
    // The page is not stable while its list is held back, so render frame by frame.
    for (let turn = 0; turn < 5; turn += 1) {
      await frame();
      page.harness.detectChanges();
    }
    expect(page.root.querySelector('dialog[open]')).toBeNull();
    expect(cells(page.root)).toHaveLength(2);
    const search = find<HTMLInputElement>(page.root, 'bx-search-field input');
    expect(search.closest('bx-form-field')?.textContent).toContain('Search by name or e-mail');
    search.focus();
    held.next();
    await later(page);
    expect(cells(page.root)).toHaveLength(1);
    expect(document.activeElement).toBe(search);
  });

  it('deletes for good only what has ended or lies in the trash', async () => {
    const page = await open([
      registration('waiting'),
      registration('ended', { status: 'expired', linkExpiresAt: null, pendingSince: at(-400) }),
    ]);
    const offered = (name: string): string[] =>
      [...page.root.querySelectorAll(`table [data-entry="id-${name}"] [role="menuitem"]`)].map(
        plainText,
      );
    expect(offered('waiting')).toEqual(['Move to trash']);
    expect(offered('ended')).toEqual(['Move to trash', 'Delete permanently']);
    const dialog = await act(page, 'ended', 'Delete permanently');
    expect(dialog.textContent).toContain('is deleted for good with name and e-mail address');
    button(dialog, 'Delete permanently').click();
    await later(page);
    expect(fake().registrations.map(one => one.id)).toEqual(['id-waiting']);
  });

  it.each([
    ['pending', 'Another registration for this address is already waiting'],
    ['has_account', 'This address has a customer account by now'],
  ])('says why a restore is refused: %s', async (reason, sentence) => {
    const trashed = registration('twice', { status: 'trash', linkExpiresAt: null, version: 2 });
    const page = await open([trashed], PATH + '?view=trash');
    const other = registration('other', { email: trashed.email });
    if (reason === 'pending') fake().registrations = [trashed, other];
    else fake().accounts = [trashed.email];
    const dialog = await act(page, 'twice', 'Restore');
    expect(dialog.textContent).toContain('the person has to register again to get a new link');
    button(dialog, 'Restore').click();
    await later(page);
    expect(find(dialog, 'bx-alert').textContent).toContain(sentence);
    // A reload would not change it, so it is not offered; closing the dialog loads the list again.
    expect(dialog.textContent).not.toContain('Reload');
    const load = jest.spyOn(fake(), 'page');
    button(dialog, 'Cancel').click();
    await later(page);
    expect(load).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(menuOf(page.root, 'twice'));
  });

  it.each([
    [409, 'version_conflict', 'This registration has changed.', true],
    [404, undefined, 'This registration no longer exists.', false],
    [503, 'store_unavailable', 'Nothing was deleted', false],
    [500, undefined, 'The change could not be saved', false],
  ])('keeps the dialog open after %s %s', async (status, code, sentence, reload) => {
    const page = await open([registration('ended', { status: 'expired', linkExpiresAt: null })]);
    jest.spyOn(fake(), 'act').mockReturnValue(throwError(() => new ApiError(status, { code })));
    const dialog = await act(page, 'ended', 'Delete permanently');
    button(dialog, 'Delete permanently').click();
    await later(page);
    expect(find(dialog, 'bx-alert').textContent).toContain(sentence);
    const labels = [...dialog.querySelectorAll('footer button')].map(plainText);
    expect(labels).toEqual(['Cancel', reload ? 'Reload' : 'Delete permanently']);
    expect(page.root.querySelector('dialog[open]')).toBe(dialog);
  });

  it('keeps reading and deletion while the customer area is off', async () => {
    const page = await open([
      registration('waiting'),
      registration('ended', { status: 'expired', linkExpiresAt: null, pendingSince: at(-400) }),
    ]);
    expect(find(page.root, 'bx-customer-module-notice').textContent).toBe('');
    TestBed.inject(ModuleState).adopt(['customers']);
    await later(page);
    const notice = find(page.root, '#customer-area-off');
    expect(notice.textContent).toContain('The module Customer area is switched off.');
    expect(notice.textContent).toContain('You can still read this list and delete registrations');
    expect(notice.querySelector('a')?.getAttribute('href')).toBe('/modules#m-customer_account');
    const items = [...page.root.querySelectorAll<HTMLButtonElement>('table [role="menuitem"]')].map(
      item => [plainText(item), item.disabled, item.getAttribute('aria-describedby')],
    );
    expect(items).toEqual([
      ['Move to trash', true, 'customer-area-off'],
      ['Move to trash', true, 'customer-area-off'],
      ['Delete permanently', false, null],
    ]);
  });

  it('shows no row menu without the right to delete', async () => {
    const page = await open([registration('one')]);
    const session = TestBed.inject(AdminSession);
    const account = session.me();
    if (!account) throw new Error('Missing fixture staff session');
    await session.update({ ...account, permissions: ['admin.access', 'customers.read'] });
    await later(page);
    expect(cells(page.root)).toHaveLength(1);
    expect(page.root.querySelector('[role="menuitem"]')).toBeNull();
  });

  it('searches in memory, keeps the view and clears the search again', async () => {
    const page = await open([registration('one')], PATH + '?view=pending&page=1');
    await searched(page.harness, fake(), 'nobody-canary', () =>
      type(page.root, 'bx-search-field input', 'nobody-canary'),
    );
    await later(page);
    expect(page.root.textContent).toContain('No registration matches this search');
    expect(activeFilters(page.root).chips).toEqual(['Search by name or e-mail: nobody-canary']);
    expect(TestBed.inject(Router).url).not.toContain('canary');
    await searched(page.harness, fake(), '', () =>
      button(find(page.root, 'bx-empty-state'), 'Clear filters').click(),
    );
    await later(page);
    expect(cells(page.root)).toHaveLength(1);
    expect(TestBed.inject(Router).url).toContain('view=pending');
  });

  it.each([
    ['all', 'No unconfirmed registrations', 'appears here until the e-mail address is confirmed'],
    ['pending', 'No pending registrations', ''],
    ['expired', 'No expired registrations', 'expires when nobody confirms it within 14 days'],
    ['trash', 'The trash is empty', ''],
  ])('says without a button that the view %s is empty', async (view, heading, text) => {
    const { root } = await open([], PATH + '?view=' + view);
    const empty = find(root, 'bx-empty-state');
    expect(empty.textContent).toContain(heading);
    expect(empty.textContent).toContain(text);
    expect(empty.querySelector('button')).toBeNull();
  });

  it('offers to load again after a failure', async () => {
    const page = await open([registration('one')]);
    const load = jest.spyOn(fake(), 'page').mockReturnValue(throwError(() => new ApiError(503)));
    await page.harness.navigateByUrl(PATH + '?view=pending');
    await later(page);
    expect(page.root.textContent).toContain('The registrations could not be loaded');
    load.mockRestore();
    button(find(page.root, 'bx-error-state'), 'Try again').click();
    await later(page);
    expect(cells(page.root)).toHaveLength(1);
  });

  it('leads back to the customer list on an installation with the accounts of today', async () => {
    const harness = await personTesting(PATH, 'account');
    await quiet(harness);
    expect(TestBed.inject(Router).url).toBe('/customers');
  });

  it('is linked from the customer list of the person model while Customers is on', async () => {
    const harness = await personTesting();
    const root = harness.fixture.nativeElement as HTMLElement;
    const link = find(root, '.page-actions a');
    expect([plainText(link), link.getAttribute('href')]).toEqual(['Registrations', PATH]);
    TestBed.inject(ModuleState).adopt([]);
    await quiet(harness);
    expect(root.querySelector('.page-actions a')).toBeNull();
  });
});

it('reads only bounded values from the address and shows the newest first by itself', () => {
  expect(registrationListState(convertToParamMap({})).query).toEqual({
    page: 1,
    size: 25,
    sort: 'created',
    direction: 'desc',
  });
  expect(
    registrationListState(
      convertToParamMap({
        page: '-1',
        size: '7',
        sort: 'token',
        direction: 'up',
        view: 'x',
        q: 'a',
      }),
    ),
  ).toEqual({
    view: 'all',
    query: { page: 1, size: 25, sort: 'created', direction: 'desc' },
    params: { page: 1, size: 25, sort: 'created', direction: 'desc', view: 'all' },
  });
  expect(
    registrationListState(
      convertToParamMap({ page: '2', size: '50', sort: 'email', direction: 'asc', view: 'trash' }),
    ).query,
  ).toEqual({ page: 2, size: 50, sort: 'email', direction: 'asc', view: 'trash' });
});
