import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ApiError, ModuleState } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type CustomerAccount,
  type CustomerPage,
  CustomersApi,
} from '@basic/contexts/customers/api';
import { AdminLanguage } from '@basic/features/admin-language';
import { firstValueFrom, Subject, throwError } from 'rxjs';

import { activeFilters, find, frame, plainText, removeFilter } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { customerTesting } from '../customer-testing';

describe('customer directory', () => {
  it('renders empty, rows and server view counts and clears selection when the view changes', async () => {
    const harness = await customerTesting();
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('No customers yet');
    const empty = (): string => plainText(find(root, 'bx-empty-state'));
    expect(empty()).toMatch(/^No customers yet .* Invite customer$/);
    expect(plainText(find(root, 'bx-empty-state .actions'))).toBe('Invite customer');
    await harness.navigateByUrl('/customers?locale=de');
    await settle(harness.fixture);
    expect(empty()).toBe('No customer matches these filters Clear filters');
    await harness.navigateByUrl('/customers?view=deactivated');
    await settle(harness.fixture);
    expect(empty()).toBe('No entries in this view');
    const api = TestBed.inject(CustomersApi);
    const account = await firstValueFrom(
      api.invite({ email: 'customer-canary@example.invalid', displayName: 'Customer Canary' }),
    );
    await harness.navigateByUrl('/customers?view=pending');
    await settle(harness.fixture);
    expect(root.textContent).toContain('Customer Canary');
    expect(root.textContent).toContain('Pending (1)');
    const identity = find(root, 'table .customer-identity');
    expect(identity.querySelector('a')?.textContent).toBe('Customer Canary');
    const params = new URL(find<HTMLAnchorElement>(identity, 'a').href).searchParams;
    expect(params.get('view')).toBe('pending');
    expect(params.has('locale')).toBe(false);
    expect(identity.querySelector('.address')?.textContent).toBe('customer-canary@example.invalid');
    expect(identity.querySelector('a a')).toBeNull();
    expect(root.textContent).toContain('Invitation waiting to be sent');
    expect(root.querySelector('.cards .card-actions bx-menu-button')).not.toBeNull();
    expect(root.querySelector('.cards .fact[data-type="action"]')).toBeNull();
    const check = root.querySelector<HTMLInputElement>('bx-table input[type="checkbox"]');
    check?.click();
    await settle(harness.fixture);
    expect(root.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '1 selected',
    );
    await harness.navigateByUrl('/customers?view=trash');
    await settle(harness.fixture);
    expect(root.textContent).toContain('The trash is empty');
    expect(empty()).toBe('The trash is empty');
    expect(root.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '0 selected',
    );
    expect(TestBed.inject(Router).url).not.toContain(account.email);
  });

  it('localizes the language column in the UI language and keeps module-off records readable', async () => {
    const harness = await customerTesting();
    const api = TestBed.inject(CustomersApi);
    await firstValueFrom(api.invite({ email: 'language@example.invalid', locale: 'pl' }));
    await harness.navigateByUrl('/customers?view=pending');
    await TestBed.inject(AdminLanguage).choose('de');
    TestBed.inject(ModuleState).adopt([]);
    await settle(harness.fixture);
    await frame();
    await settle(harness.fixture);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Polnisch');
    expect(root.textContent).toContain('Einladung wartet auf den Versand');
    expect(root.textContent).toContain('Das Modul Kunden ist ausgeschaltet.');
    const settings = find(root, 'bx-customer-module-notice a');
    expect(settings.textContent?.trim()).toBe('Aktivierung unter Module verwalten');
    expect(settings.getAttribute('href')).toBe('/modules#m-customers');
    expect(root.querySelector('table .customer-identity')?.textContent).toContain(
      'language@example.invalid',
    );
    expect(find<HTMLButtonElement>(root, '.page-actions button').disabled).toBe(true);
  });

  it('offers no check boxes to an account that has no action in the trash', async () => {
    const harness = await customerTesting();
    const api = TestBed.inject(CustomersApi);
    const account = await firstValueFrom(api.invite({ email: 'trashed@example.invalid' }));
    await firstValueFrom(api.act(account, 'trash', false));
    const session = TestBed.inject(AdminSession);
    const can = session.can.bind(session);
    jest
      .spyOn(session, 'can')
      .mockImplementation(action => action !== 'customers.delete' && can(action));
    await harness.navigateByUrl('/customers?view=trash');
    await settle(harness.fixture);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('trashed@example.invalid');
    expect(root.querySelector('input[data-select-all]')).toBeNull();
  });

  it('replaces failed rows with a retry state', async () => {
    const harness = await customerTesting();
    const api = TestBed.inject(CustomersApi);
    jest.spyOn(api, 'page').mockReturnValue(throwError(() => new ApiError(503)));
    await harness.navigateByUrl('/customers?locale=de');
    await settle(harness.fixture);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('The customers could not be loaded');
    expect(root.querySelector('bx-table')).toBeNull();
  });

  it('names the filters that are set as chips and removes one without the others', async () => {
    const harness = await customerTesting();
    await harness.navigateByUrl('/customers?locale=de&sort=name');
    const root = harness.fixture.nativeElement as HTMLElement;
    const search = find<HTMLInputElement>(root, 'bx-search-field input');
    search.value = 'weber';
    search.dispatchEvent(new Event('input'));
    await settle(harness.fixture);
    expect(activeFilters(root)).toEqual({
      chips: ['Search by name or e-mail: weber', 'Language: German'],
      button: 'Filters (2)',
    });
    removeFilter(root, 'Language: German');
    await settle(harness.fixture);
    expect(activeFilters(root).chips).toEqual(['Search by name or e-mail: weber']);
    expect(TestBed.inject(Router).url).not.toContain('locale=de');
    expect(TestBed.inject(Router).url).toContain('sort=name');
    removeFilter(root, 'Search by name or e-mail: weber');
    await settle(harness.fixture);
    expect(search.value).toBe('');
    expect(activeFilters(root)).toEqual({ chips: [], button: 'Filters' });
  });

  it('keeps search in memory across a detail visit without adding the address to the URL', async () => {
    const harness = await customerTesting();
    const api = TestBed.inject(CustomersApi);
    const account = await firstValueFrom(api.invite({ email: 'search-canary@example.invalid' }));
    const originalPage = api.page.bind(api);
    const root = harness.fixture.nativeElement as HTMLElement;
    const search = find<HTMLInputElement>(root, 'bx-search-field input');
    const page = jest.spyOn(api, 'page');
    const searched = new Promise<void>(resolve => {
      page.mockImplementation(query => {
        if (query?.search === account.email) resolve();
        return originalPage(query);
      });
    });
    search.value = account.email;
    search.dispatchEvent(new Event('input'));
    harness.fixture.detectChanges();
    await searched;
    await settle(harness.fixture);
    expect(page).toHaveBeenLastCalledWith(expect.objectContaining({ search: account.email }));
    expect(root.textContent).toContain(account.email);
    expect(TestBed.inject(Router).url).not.toContain('search-canary');
    await harness.navigateByUrl('/customers/' + account.id);
    await harness.navigateByUrl('/customers');
    await settle(harness.fixture);
    expect(find<HTMLInputElement>(root, 'bx-search-field input').value).toBe(account.email);
    expect(root.textContent).toContain(account.email);
    expect(TestBed.inject(Router).url).not.toContain('search-canary');
  });

  it('focuses the next customer after a confirmed move to trash', async () => {
    const harness = await customerTesting();
    const api = TestBed.inject(CustomersApi);
    await firstValueFrom(api.invite({ email: 'first-focus@example.invalid' }));
    const next = await firstValueFrom(api.invite({ email: 'next-focus@example.invalid' }));
    await harness.navigateByUrl('/customers?view=pending');
    await settle(harness.fixture);
    const root = harness.fixture.nativeElement as HTMLElement;
    const snapshot = await firstValueFrom(api.page({ page: 1, size: 25, status: 'pending' }));
    const refresh = new Subject<CustomerPage>();
    const page = jest.spyOn(api, 'page').mockReturnValue(refresh);
    const move = [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      button => button.textContent?.trim() === 'Move to trash',
    );
    if (!move) throw new Error('Missing customer trash action');
    move.click();
    await settle(harness.fixture);
    find(root, 'dialog footer bx-button:last-child button').click();
    await settle(harness.fixture);
    expect(page).toHaveBeenCalledTimes(1);
    refresh.next({
      ...snapshot,
      items: [next],
      total: 1,
      counts: { ...snapshot.counts, all: 1, pending: 1, trash: 1 },
    });
    refresh.complete();
    await settle(harness.fixture);
    expect(root.textContent).toContain(next.email);
    expect(document.activeElement).toBe(
      root.querySelector(`bx-table a[href*="/customers/${next.id}"]`),
    );
  });

  it.each([
    [' when the person is in the search by then', true],
    [
      ' when Escape was refused while it ran and the person is in the search after the answer',
      true,
    ],
    [' when the person has cancelled another dialog by then', false],
    [' when the browser has gone back to another view by then', false],
  ])('leaves the focus alone after a confirmed move to trash%s', async (exception, searching) => {
    const harness = await customerTesting();
    const api = TestBed.inject(CustomersApi);
    await firstValueFrom(api.invite({ email: 'first-focus@example.invalid' }));
    const next = await firstValueFrom(api.invite({ email: 'next-focus@example.invalid' }));
    const last = await firstValueFrom(api.invite({ email: 'last-focus@example.invalid' }));
    await harness.navigateByUrl('/customers?view=pending');
    await settle(harness.fixture);
    const root = harness.fixture.nativeElement as HTMLElement;
    const snapshot = await firstValueFrom(api.page({ page: 1, size: 25, status: 'pending' }));
    const refresh = new Subject<CustomerPage>();
    const page = jest.spyOn(api, 'page').mockReturnValue(refresh);
    // The first customer goes, the second one stays.
    const [move, another] = [
      ...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ].filter(button => button.textContent?.trim() === 'Move to trash');
    if (!move || !another) throw new Error('Missing customer trash action');
    move.click();
    await settle(harness.fixture);
    const response = new Subject<CustomerAccount>();
    const delayed = exception.includes('Escape');
    if (delayed) jest.spyOn(api, 'act').mockReturnValue(response);
    find(root, 'dialog footer bx-button:last-child button').click();
    await settle(harness.fixture);
    if (delayed) {
      find(root, 'dialog[open]').dispatchEvent(new Event('cancel', { cancelable: true }));
      await settle(harness.fixture);
      expect(root.querySelector('dialog[open]')).not.toBeNull();
    }
    expect(page).toHaveBeenCalledTimes(delayed ? 0 : 1);
    const search = find<HTMLInputElement>(root, 'bx-search-field input');
    const goToSearch = (): void => {
      search.focus();
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    };
    if (searching && !delayed) goToSearch();
    if (exception.includes('another')) {
      for (const press of [another, find(root, 'dialog [data-safe] button')]) {
        press.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        press.focus();
        press.click();
        harness.fixture.detectChanges();
        await frame();
      }
      expect(root.querySelector('dialog[open]')).toBeNull();
    }
    response.next(next);
    await frame();
    harness.fixture.detectChanges();
    expect(page).toHaveBeenCalledTimes(1);
    if (delayed) {
      // The answer has closed the dialog; the list is still on its way.
      expect(root.querySelector('dialog[open]')).toBeNull();
      goToSearch();
    }
    if (exception.includes('back')) await harness.navigateByUrl('/customers?view=all');
    const kept = searching ? search : document.activeElement;
    refresh.next({
      ...snapshot,
      items: [next, last],
      total: 2,
      counts: { ...snapshot.counts, all: 2, pending: 2, trash: 1 },
    });
    refresh.complete();
    await settle(harness.fixture);
    expect(root.textContent).toContain(next.email);
    expect(document.activeElement).toBe(kept);
  });
});
