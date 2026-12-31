import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ApiError, ModuleState, SiteApi } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession, adminAuthInterceptor } from '@basic/contexts/accounts/admin/auth';
import { PasswordConfirmation } from '@basic/contexts/accounts/shared';
import { type ContactPerson, CustomersApi, PeopleApi } from '@basic/contexts/customers/api';
import type { FakePeopleApi } from '@basic/contexts/customers/api/fake';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { firstValueFrom, of, throwError } from 'rxjs';

import {
  activeFilters,
  find,
  frame,
  plainText,
  removeFilter,
  settleAlerts,
} from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { useLanguage } from '../../../../testing/texts';
import { PersonCreateDialog } from '../person-create/person-create';
import { nextInvitation } from '../person-data';
import { button, fakePerson, personTesting, quiet, searched, type } from '../person-testing';

const toasts = (): string[] =>
  TestBed.inject(ToastService)
    .toasts()
    .map(toast => toast.message);

describe('customer list of the person model', () => {
  it('fits both account sorts and the full contact in 1136 pixels in every language', async () => {
    const view = document.defaultView;
    if (!view) throw new Error('Missing view');
    const original = Object.getOwnPropertyDescriptor(view, 'ResizeObserver');
    class Measure {
      constructor(
        private readonly callback: (entries: { contentRect: { width: number } }[]) => void,
      ) {}
      public observe(): void {
        this.callback([{ contentRect: { width: 1136 } }]);
      }
      public disconnect = jest.fn();
    }
    Object.defineProperty(view, 'ResizeObserver', { configurable: true, value: Measure });
    const previousSize = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = '16px';
    try {
      const harness = await personTesting();
      const email = 'workshop-contact-with-a-long-address@example.invalid';
      await fakePerson(email, { lastName: 'Smith' });
      await harness.navigateByUrl('/customers?sort=name');
      await quiet(harness);
      const root = harness.fixture.nativeElement as HTMLElement;
      for (const locale of SUPPORTED_LOCALES) {
        await useLanguage(locale);
        await quiet(harness);
        const table = find(root, 'bx-table .table');
        expect(table.hasAttribute('data-measured')).toBe(true);
        expect(table.hasAttribute('data-stacked')).toBe(false);
        expect(table.querySelectorAll('thead th')).toHaveLength(8);
        expect(table.querySelectorAll('thead button.sort')).toHaveLength(4);
        expect(find(table, 'tbody .contact').textContent).toBe(email);
        expect(find(table, '.cards .contact').textContent).toBe(email);
      }
      await useLanguage('en');
      await quiet(harness);
      for (const [label, key] of [
        ['Customer number', 'number'],
        ['Last sign-in', 'lastLogin'],
      ] as const) {
        expect(find(root, 'option[value="' + key + '"]').textContent).toContain(label);
        button(find(root, 'thead'), label).click();
        await quiet(harness);
        expect(TestBed.inject(Router).url).toContain('sort=' + key);
        expect(button(find(root, 'thead'), label).closest('th')?.getAttribute('aria-sort')).toBe(
          'ascending',
        );
      }
    } finally {
      document.documentElement.style.fontSize = previousSize;
      if (original) Object.defineProperty(view, 'ResizeObserver', original);
      else Reflect.deleteProperty(view, 'ResizeObserver');
    }
  });

  it('shows records and a distinct legacy link with the area unavailable', async () => {
    const harness = await personTesting('/customers?view=account', 'person', () => {
      const api = TestBed.inject(PeopleApi) as FakePeopleApi;
      api.customerArea = false;
    });
    TestBed.inject(ModuleState).adopt(['customers']);
    const api = TestBed.inject(PeopleApi) as FakePeopleApi;
    const record = await fakePerson('directory@example.invalid');
    api.people.push({
      ...record,
      owner: 'legacy',
      customerNumber: 'LEG-2',
      mainPerson: record.mainPerson && { ...record.mainPerson, account: 'active' },
    });
    await harness.navigateByUrl('/customers?sort=name');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Existing customer');
    expect(root.textContent).not.toMatch(/account|invit|sign.in/i);
    expect(root.textContent).toContain('LEG-2');
    expect(root.textContent).toContain('10001');
    expect(root.querySelector('a[href^="/customers/legacy/' + record.id + '"]')).not.toBeNull();
    expect(root.querySelector('a[href^="/customers/' + record.id + '"]')).not.toBeNull();
    expect(root.textContent).not.toMatch(
      /With account|Without account|Invite customer|Registrations|Last sign-in/,
    );
    await harness.navigateByUrl('/customers/' + record.id + '?owner=record');
    await quiet(harness);
    expect(root.textContent).not.toMatch(
      /No account|Share with customer|Visible to the customer|Address confirmed/,
    );
    expect(root.textContent).toContain('Contact details');
    await harness.navigateByUrl('/customers/' + record.id);
    await quiet(harness);
    expect(root.querySelector('bx-customer-detail')).not.toBeNull();
    expect(root.querySelector('bx-person-detail')).toBeNull();
    const pending = await firstValueFrom(
      TestBed.inject(CustomersApi).invite({ email: 'legacy-number@example.invalid' }),
    );
    await harness.navigateByUrl('/customers/legacy/' + pending.id);
    await quiet(harness);
    await settleAlerts(harness.fixture);
    expect(root.textContent).toContain(pending.email);
    expect(root.textContent).toContain('The customer manages');
    expect(root.textContent).not.toMatch(/account|invit|sign.in|registered/i);
    expect(button(root, 'Export data').disabled).toBe(false);
    button(root, 'Deactivate').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('Block website access');
    expect(dialog.textContent).not.toMatch(/account|invit|sign.in/i);
  });

  it('keeps existing customer invitation details where the area is available', async () => {
    const harness = await personTesting();
    const pending = await firstValueFrom(
      TestBed.inject(CustomersApi).invite({ email: 'legacy-number@example.invalid' }),
    );
    await harness.navigateByUrl('/customers/legacy/' + pending.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    await settleAlerts(harness.fixture);
    expect(root.textContent).toContain('The account holder confirms');
    expect(root.textContent).toContain('Last sign-in');
    expect(button(root, 'Invite again').disabled).toBe(false);
  });

  it.each(['Escape', 'X', 'Cancel'])(
    'asks before %s discards a new customer or invitation',
    async way => {
      await personTesting();
      const fixture = TestBed.createComponent(PersonCreateDialog);
      const root = fixture.nativeElement as HTMLElement;
      for (const invite of [false, true]) {
        fixture.componentRef.setInput('invite', invite);
        fixture.componentInstance.open.set(true);
        await settle(fixture);
        const dialog = find(root, 'dialog[open]');
        type(dialog, 'input[type=email]', 'draft@example.invalid');
        await settle(fixture);
        const dismiss = (): void => {
          if (way === 'Escape') dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
          else if (way === 'X') find(dialog, 'header button').click();
          else button(dialog, 'Cancel').click();
        };
        dismiss();
        await settle(fixture);
        button(root, 'Keep editing').click();
        await settle(fixture);
        expect(find<HTMLInputElement>(dialog, 'input[type=email]').value).toBe(
          'draft@example.invalid',
        );
        dismiss();
        await settle(fixture);
        button(root, 'Discard changes').click();
        await settle(fixture);
        expect(root.querySelector('dialog[open]')).toBeNull();
        expect(find<HTMLInputElement>(dialog, 'input[type=email]').value).toBe('');
      }
    },
  );

  it('keeps the draft under one question when the browser forces the third Escape', async () => {
    await personTesting();
    const fixture = TestBed.createComponent(PersonCreateDialog);
    const root = fixture.nativeElement as HTMLElement;
    fixture.componentInstance.open.set(true);
    await settle(fixture);
    const form = find<HTMLDialogElement>(root, 'dialog[open]');
    type(form, 'input[type=email]', 'draft@example.invalid');
    await settle(fixture);
    form.dispatchEvent(new Event('cancel', { cancelable: true }));
    await settle(fixture);
    const question = find<HTMLDialogElement>(root, 'bx-dialog:last-of-type dialog[open]');
    expect(root.querySelectorAll('dialog[open]')).toHaveLength(2);
    question.dispatchEvent(new Event('cancel'));
    question.close();
    await settle(fixture);
    expect(question.open).toBe(false);
    expect(form.open).toBe(true);

    // The browser removes open immediately but queues close. The question must open last.
    form.dispatchEvent(new Event('cancel'));
    form.open = false;
    await settle(fixture);
    expect(question.open).toBe(false);
    form.dispatchEvent(new Event('close'));
    await settle(fixture);
    expect(form.open).toBe(true);
    expect(question.open).toBe(true);
    expect(root.querySelectorAll('dialog[open]')).toHaveLength(2);
    // A legacy browser can force the form closed while the guard is still awaiting its answer.
    const showForm = jest.spyOn(form, 'showModal');
    const showQuestion = jest.spyOn(question, 'showModal');
    form.dispatchEvent(new Event('cancel'));
    form.close();
    await settle(fixture);
    expect(form.open).toBe(true);
    expect(showForm).toHaveBeenCalledTimes(1);
    expect(showQuestion).toHaveBeenCalledTimes(1);
    expect(showQuestion.mock.invocationCallOrder[0]).toBeGreaterThan(
      showForm.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(question.open).toBe(true);
    expect(question.contains(document.activeElement)).toBe(true);
    const escape = (target: HTMLElement, repeat = false): boolean =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape', repeat }),
      );
    expect(escape(form)).toBe(true);
    expect(escape(question, true)).toBe(false);
    expect(escape(question)).toBe(true);
    question.dispatchEvent(new Event('cancel', { cancelable: true }));
    await settle(fixture);
    expect(form.open).toBe(true);
    expect(question.open).toBe(false);
    expect(escape(form)).toBe(false);
    await settle(fixture);
    expect(question.open).toBe(true);
    button(question, 'Keep editing').click();
    await settle(fixture);
    expect(question.open).toBe(false);
    expect(form.open).toBe(true);
    expect(find<HTMLInputElement>(form, 'input[type=email]').value).toBe('draft@example.invalid');
    button(form, 'Cancel').click();
    await settle(fixture);
    expect(question.open).toBe(true);
    button(question, 'Discard changes').click();
    await settle(fixture);
    expect(form.open).toBe(false);
  });

  it('omits language on a card without a person and uses admin language for choices and facts', async () => {
    const harness = await personTesting();
    await firstValueFrom(
      TestBed.inject(PeopleApi).create({ kind: 'company', companyName: 'Office Ltd' }),
    );
    const guest = await fakePerson('language@example.invalid', { locale: 'de' });
    await harness.navigateByUrl('/customers?sort=name');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const card = [...root.querySelectorAll('.cards > li')].find(row =>
      row.textContent.includes('Office Ltd'),
    );
    expect(card).toBeDefined();
    expect(card?.textContent).not.toContain('Language');
    expect(find(root, '.cards').textContent).toContain('German');
    expect(find(root, 'bx-person-create option[value="de"]').textContent).toContain('German');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    expect(find(root, '.facts').textContent).not.toContain('Language');
    expect(find(root, 'form select[name$="locale"] option:checked').textContent).toContain(
      'German',
    );
    expect(find(root, 'form option[value="de"]').textContent).toContain('German');
  });

  it('moves a selection to the trash, restores it and deletes it for good', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const guest = await fakePerson('bulk-canary@example.invalid', { firstName: 'Bulk' });
    await harness.navigateByUrl('/customers?view=guest');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const bulk = jest.spyOn(api, 'bulk');
    find<HTMLInputElement>(root, 'bx-table tbody input[type="checkbox"]').click();
    await quiet(harness);
    button(find(root, 'bx-list-toolbar .bulk'), 'Move to trash').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('leave the list and wait in the trash');
    expect(bulk).not.toHaveBeenCalled();
    button(dialog, 'Move to trash').click();
    await quiet(harness);
    expect(bulk).toHaveBeenCalledWith([{ id: guest.id, version: guest.version }], 'trash', false);
    await frame();
    await quiet(harness);
    // Everything was changed: a toast says so, and no report pushes the list down.
    expect(toasts()).toEqual(['1 moved to the trash.']);
    expect(root.querySelector('bx-list-report')).toBeNull();
    expect(root.textContent).toContain('Trash (1)');

    await harness.navigateByUrl('/customers?view=trash');
    await quiet(harness);
    expect(root.textContent).toContain('bulk-canary@example.invalid');
    find<HTMLInputElement>(root, 'bx-table tbody input[type="checkbox"]').click();
    await quiet(harness);
    const labels = [...root.querySelectorAll('bx-list-toolbar .action .text')].map(plainText);
    expect(labels).toEqual(expect.arrayContaining(['Restore', 'Delete permanently']));
    expect(labels).not.toContain('Move to trash');
    button(find(root, 'bx-list-toolbar .bulk'), 'Restore').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Restore').click();
    await quiet(harness);
    await frame();
    await quiet(harness);
    expect(bulk).toHaveBeenLastCalledWith([{ id: guest.id, version: 2 }], 'restore', false);
    expect(toasts().at(-1)).toBe('1 restored.');
    expect(root.textContent).toContain('The trash is empty');
    expect((await firstValueFrom(api.one(guest.id))).status).toBe('active');

    // Back to the trash and gone for good, both through the screen.
    await harness.navigateByUrl('/customers?view=guest');
    await quiet(harness);
    find<HTMLInputElement>(root, 'bx-table tbody input[type="checkbox"]').click();
    await quiet(harness);
    button(find(root, 'bx-list-toolbar .bulk'), 'Move to trash').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Move to trash').click();
    await quiet(harness);
    await frame();
    await quiet(harness);
    await harness.navigateByUrl('/customers?view=trash');
    await quiet(harness);
    find<HTMLInputElement>(root, 'bx-table tbody input[type="checkbox"]').click();
    await quiet(harness);
    button(find(root, 'bx-list-toolbar .bulk'), 'Delete permanently').click();
    await quiet(harness);
    expect(find(root, 'dialog[open]').textContent).toContain('deleted for good');
    button(find(root, 'dialog[open]'), 'Delete permanently').click();
    await quiet(harness);
    await frame();
    await quiet(harness);
    expect(bulk).toHaveBeenLastCalledWith([{ id: guest.id, version: 4 }], 'delete', false);
    await expect(firstValueFrom(api.one(guest.id))).rejects.toMatchObject({ status: 404 });
    expect(root.textContent).toContain('The trash is empty');
    expect(TestBed.inject(Router).url).not.toContain('canary');
  });

  it('asks for no password when the refusal arrives after the list is left', async () => {
    const harness = await personTesting('/customers', 'person', () => {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(withInterceptors([adminAuthInterceptor])),
          provideHttpClientTesting(),
        ],
      });
    });
    const api = TestBed.inject(PeopleApi);
    const guest = await fakePerson('late@example.invalid');
    await harness.navigateByUrl('/customers?view=guest');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const url = '/api/admin/customers/bulk';
    jest.spyOn(api, 'bulk').mockReturnValue(TestBed.inject(HttpClient).post<never>(url, {}));
    find<HTMLInputElement>(root, 'bx-table tbody input[type="checkbox"]').click();
    await quiet(harness);
    button(find(root, 'bx-list-toolbar .bulk'), 'Move to trash').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Move to trash').click();
    const backend = TestBed.inject(HttpTestingController);
    const request = backend.expectOne(url);
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    request.flush(
      { code: 'password_confirmation_required' },
      { status: 403, statusText: 'Forbidden' },
    );
    await quiet(harness);

    expect(TestBed.inject(PasswordConfirmation).open()).toBe(false);
    backend.verify();
  });

  it('reports the row that changed elsewhere and keeps the others', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const stale = await fakePerson('stale@example.invalid');
    await fakePerson('fresh@example.invalid');
    await harness.navigateByUrl('/customers?view=guest');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    await firstValueFrom(api.edit(stale, { mainPerson: { firstName: 'Elsewhere' } }));
    // One click at a time: the table reports the whole selection after each.
    for (const index of [0, 1]) {
      root
        .querySelectorAll<HTMLInputElement>('bx-table tbody input[type="checkbox"]')
        .item(index)
        .click();
      await quiet(harness);
    }
    expect(root.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '2 selected',
    );
    button(find(root, 'bx-list-toolbar .bulk'), 'Move to trash').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Move to trash').click();
    await quiet(harness);
    await frame();
    await quiet(harness);
    // Something was refused: the report stands in the place of the bar and names the reason.
    const report = plainText(find(root, 'bx-list-report'));
    expect(report).toContain('1 moved to the trash');
    expect(report).toContain('1 failed');
    expect(report).toContain('This customer has changed. Reload before continuing.');
    expect(toasts()).toEqual([]);
    expect((await firstValueFrom(api.one(stale.id))).status).toBe('active');
  });

  it('offers only what the permissions and the module allow', async () => {
    const harness = await personTesting();
    await fakePerson('rights@example.invalid');
    const session = TestBed.inject(AdminSession);
    const account = session.me();
    if (!account) throw new Error('Missing fixture staff session');
    await session.update({
      ...account,
      permissions: ['admin.access', 'customers.read'],
    });
    await harness.navigateByUrl('/customers?view=guest');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('rights@example.invalid');
    expect(root.querySelector('.page-actions bx-button')).toBeNull();
    expect(root.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
    expect(root.querySelector('bx-table input[type="checkbox"]')).toBeNull();
    expect(root.querySelector('[role="menuitem"]')).toBeNull();

    await session.update(account);
    TestBed.inject(ModuleState).adopt([]);
    await quiet(harness);
    await frame();
    await quiet(harness);
    expect(root.textContent).toContain('The module Customers is switched off.');
    expect(button(find(root, '.page-actions'), 'Add customer').disabled).toBe(true);
    find<HTMLInputElement>(root, 'bx-table tbody input[type="checkbox"]').click();
    await quiet(harness);
    // The trash stays possible with the module off; only restoring waits for it.
    expect(button(find(root, 'bx-list-toolbar .bulk'), 'Move to trash').disabled).toBe(false);
  });

  it('offers to add a customer to an empty list and to clear the filters only where some are set', async () => {
    const harness = await personTesting();
    await harness.navigateByUrl('/customers');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const empty = (): HTMLElement => find(root, 'bx-empty-state');
    const offered = (): string[] =>
      [...empty().querySelectorAll('button')].map(found => plainText(found));
    // Nothing is filtered: the list is empty because nobody was added yet.
    expect(empty().textContent).toContain('No customers yet');
    expect(empty().textContent).toContain('Add a private customer or a company.');
    expect(offered()).toEqual(['Add customer']);
    button(empty(), 'Add customer').click();
    await quiet(harness);
    expect(root.querySelector('bx-person-create dialog[open]')).not.toBeNull();

    // A tab that holds nobody is no filter. A new customer has no account, so that tab offers nothing.
    await harness.navigateByUrl('/customers?view=account');
    await quiet(harness);
    expect(empty().textContent).toContain('No customers with an account');
    expect(offered()).toEqual([]);
    await harness.navigateByUrl('/customers?view=guest');
    await quiet(harness);
    expect(empty().textContent).toContain('No customers without an account');
    expect(offered()).toEqual(['Add customer']);

    // A search that finds nobody keeps the way back.
    await fakePerson('weber@example.invalid');
    await harness.navigateByUrl('/customers');
    await quiet(harness);
    const list = TestBed.inject(PeopleApi);
    await searched(harness, list, 'nobody', () => type(root, 'bx-search-field input', 'nobody'));
    expect(empty().textContent).toContain('No customer matches these filters');
    expect(offered()).toEqual(['Clear filters']);
    await searched(harness, list, '', () => button(empty(), 'Clear filters').click());
    expect(root.textContent).toContain('weber@example.invalid');

    // Without the right to write nothing is offered.
    const session = TestBed.inject(AdminSession);
    const account = session.me();
    if (!account) throw new Error('Missing fixture staff session');
    await session.update({ ...account, permissions: ['admin.access', 'customers.read'] });
    await harness.navigateByUrl('/customers?view=trash');
    await quiet(harness);
    expect(empty().textContent).toContain('The trash is empty');
    expect(offered()).toEqual([]);
    await harness.navigateByUrl('/customers?view=guest&locale=pl');
    await quiet(harness);
    expect(offered()).toEqual(['Clear filters']);
  });

  it('shows an account in a state it does not know as an account', async () => {
    const harness = await personTesting();
    await fakePerson('later@example.invalid', { account: 'unknown' });
    await harness.navigateByUrl('/customers?view=account');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(find(root, 'bx-table tbody').textContent).toContain('Unknown state');
    await harness.navigateByUrl('/customers?view=guest');
    await quiet(harness);
    expect(root.textContent).not.toContain('later@example.invalid');
  });

  const offers = (root: HTMLElement): string[] =>
    [...find(root, 'bx-table tbody').querySelectorAll('[role="menuitem"]')].map(plainText);

  it('keeps invited customers editable without offering any invitation before the website is ready', async () => {
    const harness = await personTesting('/customers', 'person', () => {
      jest
        .spyOn(TestBed.inject(PeopleApi), 'model')
        .mockReturnValue(of({ model: 'person', customerArea: true, customerAccountPages: false }));
    });
    const root = harness.fixture.nativeElement as HTMLElement;
    const notice =
      'You can manage customers without an account and invite them once the website has customer pages.';
    expect(root.textContent?.split(notice)).toHaveLength(2);
    expect(find(root, '.page-actions').textContent).not.toContain('Invite customer');
    button(root, 'Add customer').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).not.toContain('Send invitation');
    button(dialog, 'Cancel').click();
    await quiet(harness);
    const invited = await fakePerson('invited@example.invalid', {
      account: 'invited',
      firstName: 'Ada',
      invitationDelivery: 'accepted',
    });
    const guest = await fakePerson('guest@example.invalid');
    for (const [view, person] of [
      ['account', invited],
      ['guest', guest],
    ] as const) {
      await harness.navigateByUrl('/customers?view=' + view);
      await quiet(harness);
      const table = find(root, 'bx-table');
      if (view === 'account') expect(table.textContent).toContain('Invited');
      find(table, 'tbody bx-menu-button button').click();
      await quiet(harness);
      expect(offers(root)).toEqual(
        view === 'account' ? ['Deactivate', 'Move to trash'] : ['Move to trash'],
      );
      await harness.navigateByUrl('/customers/' + person.id);
      await quiet(harness);
      expect(root.textContent?.split(notice)).toHaveLength(2);
      expect(root.textContent).not.toMatch(/Invite again|Invite to an account/);
      if (view === 'account') {
        type(root, 'form input[type="email"]', 'correct@example.invalid');
        await quiet(harness);
        button(find(root, 'form'), 'Save changes').click();
        await quiet(harness);
        expect(
          (await firstValueFrom(TestBed.inject(PeopleApi).one(person.id))).mainPerson,
        ).toMatchObject({
          account: 'invited',
          firstName: 'Ada',
          email: 'correct@example.invalid',
          invitationDelivery: 'cancelled',
        });
      }
    }

    TestBed.inject(ModuleState).adopt(['customers']);
    await quiet(harness);
    expect(root.textContent).not.toContain(notice);
    TestBed.inject(ModuleState).adopt(['customers', 'customer_account']);
    const session = TestBed.inject(AdminSession);
    const me = session.me();
    if (!me) throw new Error('Missing fixture staff session');
    await session.update({ ...me, permissions: ['admin.access', 'customers.read'] });
    await quiet(harness);
    expect(root.textContent).not.toContain(notice);
    expect(root.textContent).not.toMatch(/Invite again|Invite to an account/);
  });

  it.each([
    [undefined, ['Invite to an account', 'Move to trash']],
    ['invited', ['Invite again', 'Deactivate', 'Move to trash']],
    ['active', ['Deactivate', 'Move to trash']],
    ['deactivated', ['Reactivate', 'Move to trash']],
    // A later version may know more states; this one leaves such an account alone.
    ['paused' as ContactPerson['account'], ['Move to trash']],
  ] as const)(
    'offers for the account state %s only what can be done',
    async (account, expected) => {
      const harness = await personTesting();
      await fakePerson('state@example.invalid', account === undefined ? {} : { account });
      await harness.navigateByUrl('/customers?view=all&size=50');
      await quiet(harness);
      const root = harness.fixture.nativeElement as HTMLElement;
      find(root, 'bx-table tbody bx-menu-button button').click();
      await quiet(harness);
      expect(offers(root)).toEqual(expected);

      TestBed.inject(ModuleState).adopt(['customers']);
      await quiet(harness);
      expect(offers(root)).toEqual(['Move to trash']);
      expect(find(root, '.page-actions').textContent).not.toContain('Invite customer');
    },
  );

  it('keeps the combined filters on return from an existing customer', async () => {
    const harness = await personTesting();
    const legacy = await firstValueFrom(
      TestBed.inject(CustomersApi).invite({ email: 'back@example.invalid' }),
    );
    await harness.navigateByUrl(
      '/customers/legacy/' + legacy.id + '?kind=person&view=account&sort=number&direction=desc',
    );
    await quiet(harness);
    const link = find<HTMLAnchorElement>(harness.fixture.nativeElement as HTMLElement, 'a.back');
    expect(
      TestBed.inject(Router).parseUrl(link.getAttribute('href') ?? '').queryParams,
    ).toMatchObject({
      kind: 'person',
      view: 'account',
      sort: 'number',
      direction: 'desc',
    });
  });

  it.each(['skipped', 'offline'])(
    'keeps both bulk results for identical ids across sources (%s)',
    async failure => {
      const harness = await personTesting();
      const api = TestBed.inject(PeopleApi) as FakePeopleApi;
      const record = await fakePerson('guest@example.invalid', { firstName: 'Guest' });
      const legacy = {
        ...record,
        owner: 'legacy' as const,
        version: 8,
        mainPerson: record.mainPerson && {
          ...record.mainPerson,
          firstName: 'Existing',
          account: 'active' as const,
        },
      };
      api.people.unshift(legacy);
      const existing = jest
        .spyOn(TestBed.inject(CustomersApi), 'bulk')
        .mockReturnValue(of([{ id: legacy.id, status: 'ok' }]));
      const records = jest
        .spyOn(api, 'bulk')
        .mockReturnValue(
          failure === 'offline'
            ? throwError(() => new ApiError(0, {}))
            : of([{ id: record.id, status: 'skipped', code: 'no_account' }]),
        );
      await harness.navigateByUrl('/customers?sort=name');
      await quiet(harness);
      const root = harness.fixture.nativeElement as HTMLElement;
      for (const box of root.querySelectorAll<HTMLInputElement>(
        'bx-table tbody input[type="checkbox"]',
      )) {
        box.click();
        await quiet(harness);
        expect(button(find(root, 'bx-list-toolbar .bulk'), 'Reactivate').disabled).toBe(false);
      }
      button(find(root, 'bx-list-toolbar .bulk'), 'Deactivate').click();
      await quiet(harness);
      button(find(root, 'dialog[open]'), 'Deactivate').click();
      await quiet(harness);
      await frame();
      await quiet(harness);
      expect(existing).toHaveBeenCalledWith([{ id: legacy.id, version: 8 }], 'deactivate', false);
      expect(records).toHaveBeenCalledWith(
        [{ id: record.id, version: record.version }],
        'deactivate',
        false,
      );
      const report = plainText(find(root, 'bx-list-report'));
      expect(report).toContain('1 deactivated');
      expect(report).toContain(
        failure === 'offline' ? 'Guest: Result unknown.' : 'Guest: no account',
      );
    },
  );

  it('deactivates a selection, names who was left out and tells nobody', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const active = await fakePerson('a-active@example.invalid', { account: 'active' });
    await fakePerson('b-guest@example.invalid', { firstName: 'Gast' });
    await harness.navigateByUrl('/customers?view=all&sort=email');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const bulk = jest.spyOn(api, 'bulk');
    for (const index of [0, 1]) {
      root
        .querySelectorAll<HTMLInputElement>('bx-table tbody input[type="checkbox"]')
        .item(index)
        .click();
      await quiet(harness);
    }
    button(find(root, 'bx-list-toolbar .bulk'), 'Deactivate').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('Customers without an account are skipped.');
    expect(dialog.querySelector('input[type="checkbox"]')).toBeNull();
    button(dialog, 'Deactivate').click();
    await quiet(harness);
    await frame();
    await quiet(harness);
    expect(bulk).toHaveBeenCalledWith(expect.any(Array), 'deactivate', false);
    const report = plainText(find(root, 'bx-list-report'));
    expect(report).toContain('1 deactivated');
    expect(report).toContain('1 skipped');
    expect(report).toContain('Gast: no account');
    expect((await firstValueFrom(api.one(active.id))).mainPerson?.account).toBe('deactivated');
  });

  it('reactivates one customer, tells them on request and keeps the focus on the row', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const shut = await fakePerson('shut@example.invalid', { account: 'deactivated' });
    await fakePerson('zeta@example.invalid');
    await harness.navigateByUrl('/customers?view=all&sort=email');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const act = jest.spyOn(api, 'act');
    find(root, 'bx-table tbody bx-menu-button button').click();
    await quiet(harness);
    button(find(root, 'bx-table tbody'), 'Reactivate').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    find<HTMLInputElement>(dialog, 'input[type="checkbox"]').click();
    await quiet(harness);
    button(dialog, 'Reactivate').click();
    await quiet(harness);
    await frame();
    await quiet(harness);
    expect(act).toHaveBeenCalledWith(expect.objectContaining({ id: shut.id }), 'reactivate', true);
    expect(toasts()).toEqual(['shut@example.invalid has been reactivated.']);
    expect(document.activeElement?.getAttribute('href')).toContain('/customers/' + shut.id);
  });

  it('names what became of an invitation, and lets staff invite again at once after a failure', async () => {
    const harness = await personTesting();
    const invitedAt = new Date(Date.now() - 60_000).toISOString();
    await fakePerson('a-failed@example.invalid', {
      account: 'invited',
      invitedAt,
      invitationDelivery: 'failed',
    });
    await fakePerson('b-sent@example.invalid', {
      account: 'invited',
      invitedAt,
      invitationDelivery: 'accepted',
    });
    await fakePerson('c-active@example.invalid', { account: 'active', invitedAt });
    await harness.navigateByUrl('/customers?view=all&sort=email');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const facts = (): (string | undefined)[] =>
      [...root.querySelectorAll('bx-table tbody tr')].map(row =>
        row.querySelector('.invitation-fact')?.textContent.trim(),
      );
    expect(facts().slice(0, 3)).toEqual([
      'Invitation could not be sent',
      'Invitation sent',
      undefined,
    ]);

    const row = root.querySelectorAll<HTMLElement>('bx-table tbody tr').item(0);
    find(row, 'bx-menu-button button').click();
    await quiet(harness);
    button(row, 'Invite again').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Invite again').click();
    await quiet(harness);
    await frame();
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(facts()[0]).toBe('Invitation waiting to be sent');
  });

  it('rounds the next invitation up to a safe minute in the site time zone across midnight', () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-26T14:58:10Z'));
    try {
      expect(nextInvitation(300, 'en', 'Asia/Tokyo')).toBe('00:04');
      expect(nextInvitation(50, 'de', 'Europe/Berlin')).toBe('15:59');
    } finally {
      clock.mockRestore();
    }
  });

  it('says when a second mail of the same kind is possible, for one customer and for a selection', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const invited = await fakePerson('a-invited@example.invalid', {
      account: 'invited',
      invitedAt: new Date(Date.now() - 5.5 * 60_000).toISOString(),
    });
    const told = await fakePerson('b-told@example.invalid', { account: 'deactivated' });
    const reactivated = await firstValueFrom(
      api.act({ ...told, personId: told.mainPerson?.id }, 'reactivate', true),
    );
    if (reactivated === null) throw new Error('The customer is still there.');
    await firstValueFrom(api.act({ ...reactivated, personId: told.mainPerson?.id }, 'deactivate'));
    await harness.navigateByUrl('/customers?view=all&sort=email');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const open = async (row: number, action: string): Promise<HTMLElement> => {
      const line = root.querySelectorAll<HTMLElement>('bx-table tbody tr').item(row);
      find(line, 'bx-menu-button button').click();
      await quiet(harness);
      button(line, action).click();
      await quiet(harness);
      return find(root, 'dialog[open]');
    };
    const again = await open(0, 'Invite again');
    button(again, 'Invite again').click();
    await quiet(harness);
    expect(find(again, 'bx-alert').textContent).toMatch(
      /The last invitation to this customer was sent less than 15 minutes ago. You can send the next one from \d\d:\d\d \(in 10 minutes\). The link in the first mail is still valid./,
    );
    expect((await firstValueFrom(api.one(invited.id))).mainPerson?.invitedAt).toBe(
      invited.mainPerson?.invitedAt,
    );
    button(again, 'Cancel').click();
    await quiet(harness);

    const back = await open(1, 'Reactivate');
    find<HTMLInputElement>(back, 'input[type="checkbox"]').click();
    await quiet(harness);
    button(back, 'Reactivate').click();
    await quiet(harness);
    expect(find(back, 'bx-alert').textContent).toContain(
      'The next mail can go out in 15 minutes. Without the mail, you can reactivate the account right away.',
    );
    button(back, 'Cancel').click();
    await quiet(harness);

    root
      .querySelectorAll<HTMLInputElement>('bx-table tbody input[type="checkbox"]')
      .item(1)
      .click();
    await quiet(harness);
    button(find(root, 'bx-list-toolbar .bulk'), 'Reactivate').click();
    await quiet(harness);
    const bulk = find(root, 'dialog[open]');
    find<HTMLInputElement>(bulk, 'input[type="checkbox"]').click();
    await quiet(harness);
    button(bulk, 'Reactivate').click();
    await quiet(harness);
    await frame();
    await quiet(harness);
    expect(plainText(find(root, 'bx-list-report'))).toContain(
      'b-told@example.invalid: already notified less than 15 minutes ago, next mail possible in 15 minutes',
    );
  });

  it('gives a customer without a name the same link as every other', async () => {
    const harness = await personTesting();
    await fakePerson('a-nameless@example.invalid');
    await fakePerson('b-named@example.invalid', { firstName: 'Ada' });
    await harness.navigateByUrl('/customers?view=all&sort=email');
    await quiet(harness);
    const links = (harness.fixture.nativeElement as HTMLElement).querySelectorAll(
      'bx-table tbody .customer-identity a',
    );
    expect([...links].map(link => [link.textContent.trim(), link.className])).toEqual([
      ['a-nameless@example.invalid', links.item(1).className],
      ['Ada', links.item(1).className],
    ]);
    expect(links.item(0).classList).not.toContain('address');
  });

  it('invites a customer of the list and shows first what the customer would see', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const guest = await fakePerson('guest@example.invalid', {
      firstName: 'Ada',
    });
    await firstValueFrom(
      api.addContact(guest, guest.mainPerson?.id ?? null, {
        kind: 'phone',
        value: '+49 2133 000',
        label: '',
      }),
    );
    await harness.navigateByUrl('/customers?view=guest');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const invite = jest.spyOn(api, 'inviteExisting');
    const open = async (): Promise<HTMLElement> => {
      find(root, 'bx-table tbody bx-menu-button button').click();
      await quiet(harness);
      button(find(root, 'bx-table tbody'), 'Invite to an account').click();
      await quiet(harness);
      return find(root, 'dialog[open]');
    };
    let dialog = await open();
    expect([...dialog.querySelectorAll('.fact, li')].map(plainText)).toEqual([
      'First name Ada',
      'Phone: +49 2133 000',
    ]);
    const share = (): HTMLInputElement => find<HTMLInputElement>(dialog, 'input[type="checkbox"]');
    expect(share().checked).toBe(false);
    // A box that was ticked and then dropped with the dialog does not come back ticked.
    share().click();
    button(dialog, 'Cancel').click();
    await quiet(harness);
    dialog = await open();
    expect(share().checked).toBe(false);
    invite.mockReturnValueOnce(
      throwError(() => new ApiError(409, { code: 'registration_closed' })),
    );
    button(dialog, 'Send invitation').click();
    await quiet(harness);
    expect(dialog.textContent).toContain('New accounts are off.');
    button(dialog, 'Send invitation').click();
    await quiet(harness);
    await frame();
    await quiet(harness);
    expect(invite).toHaveBeenLastCalledWith(expect.objectContaining({ id: guest.id }), false);
    expect(toasts()).toEqual(['Ada has been invited.']);
    expect(await firstValueFrom(api.one(guest.id))).toMatchObject({
      mainPerson: { account: 'invited', sharedAt: null },
    });
    expect(root.textContent).toContain('With account (1)');
  });

  it('offers no invitation while the site takes no new accounts, and none without the right', async () => {
    const harness = await personTesting('/customers', 'person', () =>
      TestBed.overrideProvider(SiteApi, {
        useValue: { get: () => of({ account: { registration: 'off' } }) },
      }),
    );
    await fakePerson('guest@example.invalid');
    await harness.navigateByUrl('/customers?view=guest');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(button(find(root, '.page-actions'), 'Invite customer').disabled).toBe(true);
    expect(root.textContent).toContain('New accounts are off.');
    find(root, 'bx-table tbody bx-menu-button button').click();
    await quiet(harness);
    expect(offers(root)).toEqual(['Move to trash']);

    const session = TestBed.inject(AdminSession);
    const account = session.me();
    if (!account) throw new Error('Missing fixture staff session');
    await session.update({
      ...account,
      permissions: ['admin.access', 'customers.read', 'customers.write'],
    });
    await quiet(harness);
    expect(find(root, '.page-actions').textContent).not.toContain('Invite customer');
    expect(root.textContent).not.toContain('New accounts are off.');
  });

  it('names the filters that are set as chips and removes one without the others', async () => {
    const harness = await personTesting();
    await fakePerson('weber@example.invalid', { lastName: 'Weber', locale: 'de' });
    await harness.navigateByUrl('/customers?locale=de&sort=name');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    type(root, 'bx-search-field input', 'weber');
    await quiet(harness);
    expect(activeFilters(root)).toEqual({
      chips: ['Number, name, company, e-mail or phone: weber', 'Language: German'],
      button: 'Filters (2)',
    });
    removeFilter(root, 'Language: German');
    await quiet(harness);
    expect(activeFilters(root).chips).toEqual(['Number, name, company, e-mail or phone: weber']);
    expect(TestBed.inject(Router).url).not.toContain('locale=de');
    expect(TestBed.inject(Router).url).toContain('sort=name');
    removeFilter(root, 'Number, name, company, e-mail or phone: weber');
    await quiet(harness);
    expect(find<HTMLInputElement>(root, 'bx-search-field input').value).toBe('');
    expect(activeFilters(root)).toEqual({ chips: [], button: 'Filters' });
  });

  it('opens the customer after sending a new invitation without a customer number in the response', async () => {
    const harness = await personTesting('/customers');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    button(find(root, '.page-actions'), 'Invite customer').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    type(dialog, 'input[type="email"]', 'invitation@example.invalid');
    type(dialog, 'input:not([type="email"]):not([type="tel"])', 'Ada');
    const customer = await fakePerson('invitation@example.invalid');
    jest
      .spyOn(TestBed.inject(PeopleApi), 'invite')
      .mockReturnValueOnce(of({ id: customer.id, version: customer.version }));
    button(dialog, 'Send invitation').click();
    await quiet(harness);
    expect(TestBed.inject(Router).url.split('?')[0]).toBe('/customers/' + customer.id);
  });

  it('invites somebody new and shares the details only when staff say so', async () => {
    await personTesting();
    const fixture = TestBed.createComponent(PersonCreateDialog);
    fixture.componentRef.setInput('invite', true);
    fixture.componentRef.setInput('open', true);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const invite = jest.spyOn(TestBed.inject(PeopleApi), 'invite');
    const send = async (email: string, share: boolean): Promise<void> => {
      fixture.componentInstance.open.set(true);
      await settle(fixture);
      type(root, 'input[type="email"]', email);
      type(root, 'input:not([type="email"]):not([type="tel"])', 'Ada');
      const box = find<HTMLInputElement>(root, 'input[type="checkbox"]');
      expect(box.checked).toBe(false);
      if (share) box.click();
      find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
      await settle(fixture);
      await settle(fixture);
    };
    expect(root.textContent).toContain('Invite customer');
    await send('one@example.invalid', true);
    expect(invite).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mainPerson: expect.objectContaining({
          email: 'one@example.invalid',
          firstName: 'Ada',
        }) as unknown,
        share: true,
      }),
    );
    expect(toasts()).toEqual(['Ada has been invited.']);
    await send('two@example.invalid', false);
    expect(invite).toHaveBeenLastCalledWith(expect.objectContaining({ share: false }));
    await send('two@example.invalid', false);
    expect(root.textContent).toContain('This address already belongs to a customer.');
  });

  it('keeps the dialog open for an address that a customer holds and links to them', async () => {
    await personTesting();
    const holder = await fakePerson('held@example.invalid');
    const fixture = TestBed.createComponent(PersonCreateDialog);
    fixture.componentRef.setInput('accounts', true);
    fixture.componentRef.setInput('open', true);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const create = jest.spyOn(TestBed.inject(PeopleApi), 'create');
    type(root, 'input[type="email"]', 'not an address');
    find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(fixture);
    // What is no address is refused in the browser; nothing is sent.
    expect(create).not.toHaveBeenCalled();
    type(root, 'input[type="email"]', 'HELD@example.invalid');
    find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(fixture);
    await settle(fixture);
    expect(create).toHaveBeenCalledWith({
      kind: 'person',
      mainPerson: { email: 'HELD@example.invalid', firstName: null, lastName: null },
    });
    expect(root.textContent).toContain('This address already belongs to a customer.');
    expect(root.querySelector('bx-alert a')?.getAttribute('href')).toBe('/customers/' + holder.id);
    expect(fixture.componentInstance.open()).toBe(true);
  });

  it('requires a surname when there is no address and shows the assigned number', async () => {
    await personTesting();
    const fixture = TestBed.createComponent(PersonCreateDialog);
    fixture.componentRef.setInput('open', true);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const create = jest.spyOn(TestBed.inject(PeopleApi), 'create');
    const send = async (): Promise<void> => {
      find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
      await settle(fixture);
    };
    expect(root.textContent).toContain('A customer number is assigned when you save.');
    await send();
    expect(create).not.toHaveBeenCalled();
    expect(root.textContent).toContain('Enter a last name or an e-mail address.');
    type(root, 'input[name$="lastName"]', 'Postal');
    await send();
    expect(create).toHaveBeenCalledWith({
      kind: 'person',
      mainPerson: { email: null, firstName: null, lastName: 'Postal' },
    });
    expect(toasts()).toContain('Customer 10001 added.');
  });

  it('sends the telephone of a new customer', async () => {
    await personTesting();
    const fixture = TestBed.createComponent(PersonCreateDialog);
    fixture.componentRef.setInput('open', true);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const create = jest.spyOn(TestBed.inject(PeopleApi), 'create');
    type(root, 'input[type="email"]', 'phoned@example.invalid');
    type(root, 'input[type="tel"]', '+49 2133 000');
    find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(fixture);
    expect(create).toHaveBeenLastCalledWith(
      expect.objectContaining({ contacts: [{ kind: 'phone', value: '+49 2133 000', label: '' }] }),
    );
  });

  it('shows under a company whom to ask for', async () => {
    const harness = await personTesting();
    await fakePerson('jonas@example.invalid', {
      companyName: 'Acme GmbH',
      firstName: 'Jonas',
      lastName: 'Weber',
    });
    await harness.navigateByUrl('/customers?view=all');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(find(root, 'bx-table tbody .address').textContent).toBe('Jonas Weber');
    expect(find(root, 'bx-table tbody td[data-wide]').textContent).toContain(
      'jonas@example.invalid',
    );
    expect(find(root, '.card-title a').textContent).toContain('Acme GmbH');
    expect(find(root, 'bx-form-field[filter-search]').textContent).toContain(
      'Number, name, company, e-mail or phone',
    );
  });

  it('names the other contact returned by directory search', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const main = await fakePerson('main@example.invalid', { companyName: 'Office Ltd' });
    jest.spyOn(api, 'page').mockReturnValue(
      of({
        model: 'person',
        page: 1,
        pages: 1,
        size: 20,
        total: 1,
        counts: { all: 1, guest: 1, account: 0, trash: 0 },
        items: [
          { ...main, matchedPerson: 'Bruno Winter', directoryContact: 'bruno@example.invalid' },
        ],
      }),
    );
    await harness.navigateByUrl('/customers?sort=name');
    await quiet(harness);
    const row = find(harness.fixture.nativeElement as HTMLElement, 'bx-table tbody');
    expect(row.textContent).toContain('Bruno Winter');
    expect(row.textContent).toContain('bruno@example.invalid');
    expect(row.textContent).not.toContain('main@example.invalid');
  });
});
