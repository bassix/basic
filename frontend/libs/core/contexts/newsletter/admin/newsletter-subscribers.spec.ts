import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DOCUMENT } from '@angular/common';
import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ApiError, type ApiViolation, ModuleState } from '@basic/api';
import { Table, TIMEZONE_READER, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type ImportReport,
  NewsletterListsApi,
  NewsletterSignupProtectionApi,
  NewsletterSubscribersApi,
  type SignupProtection,
  type SubscriberBulkResult,
  type SubscriberPage,
  subscriberParams,
} from '@basic/contexts/newsletter/api';
import {
  FakeNewsletterListsApi,
  FakeNewsletterSubscribersApi,
} from '@basic/contexts/newsletter/api/fake';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { formatTimestamp, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, map, type Observable, of, Subject, throwError } from 'rxjs';

import { AdminListPreferences } from '../../../features/admin-layout/admin-list-preferences';
import { standardListProfile } from '../../../features/admin-layout/admin-list-state';
import { polyfillDialog } from '../../../testing/dialog';
import { activeFilters, find, frame, plainText, settleAlerts, tabTo } from '../../../testing/dom';

import {
  AdminNewsletterSubscribers,
  IMPORT_MAX_BYTES,
  importProblemOf,
  manualProblemOf,
  pageOf,
  SUBSCRIBER_STATE_TONES,
  statusOf,
} from './newsletter-subscribers';

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  await frame();
  await settleAlerts(fixture);
}

const ID = '018f0000-0000-7000-8000-000000000001';
const LIST = '018f0000-0000-7000-8000-0000000000a1';
const READ = ['newsletter.subscribers.read'];
const WRITE = [...READ, 'newsletter.subscribers.write'];
const BASE = '/newsletter/subscribers';
const report: ImportReport = {
  mode: 'pending',
  rows: 3,
  created: 2,
  mailed: 2,
  waiting: 1,
  waitingHours: 2,
  skipped: 1,
  reasons: { role: 1 },
  skippedRows: [{ line: 4, reason: 'role' }],
};

const quiet: SignupProtection = {
  resetsAt: '2031-03-04T11:00:00+00:00',
  mails: { used: 12, limit: 100 },
  refused: 0,
  waiting: { rows: 0, limit: 600 },
  publicWaiting: { rows: 0, limit: 300 },
};

describe('subscriber query and problem helpers', () => {
  it('keeps explicit named and unnamed subscribers in the fake read contracts', async () => {
    const api = new FakeNewsletterSubscribersApi();
    const page = await firstValueFrom(api.list({}));
    const named = await firstValueFrom(api.get(ID));
    const unnamed = await firstValueFrom(api.get('018f0000-0000-7000-8000-000000000002'));
    expect(page.items.find(row => row.id === ID)?.name).toBe('Alex Example');
    expect(named.subscriber.name).toBe('Alex Example');
    expect(unnamed.subscriber.name).toBeNull();
    const added = await firstValueFrom(api.add('new@example.invalid', 'en', []));
    expect((await firstValueFrom(api.get(added.id))).subscriber.name).toBeNull();
  });

  it('accepts whole pages and known statuses, and leaves empty filters out of requests', () => {
    expect([pageOf('3'), pageOf('0'), pageOf('x'), pageOf(null)]).toEqual([3, 1, 1, 1]);
    expect([statusOf('pending'), statusOf('gone'), statusOf(null)]).toEqual(['pending', '', '']);
    expect(
      subscriberParams({
        page: 1,
        status: '',
        search: ' ada ',
        from: '2026-11-01',
      }),
    ).toEqual({
      search: 'ada',
      from: '2026-11-01',
      limit: 25,
    });
    expect(SUBSCRIBER_STATE_TONES).toEqual({
      pending: 'warning',
      confirmed: 'success',
      unsubscribed: 'neutral',
      bounced: 'error',
      blocked: 'neutral',
      trash: 'neutral',
    });
  });
  it('maps import and manual rejections to safe copy', () => {
    const problem = (field: string, code: ApiViolation['code']) =>
      new ApiError(422, { violations: [{ field, code }] });
    expect([
      importProblemOf(problem('csv', 'email_column_missing')),
      importProblemOf(problem('csv', 'too_many_rows')),
      importProblemOf(new ApiError(413)),
      importProblemOf(problem('attestation', 'required')),
      importProblemOf(problem('attestation', 'too_long')),
      importProblemOf(new ApiError(500)),
    ]).toEqual([
      'noEmailColumn',
      'tooManyRows',
      'tooLarge',
      'noAttestation',
      'attestationTooLong',
      'failed',
    ]);
    expect(
      (['known', 'erased', 'suppressed'] as const).map(code =>
        manualProblemOf(problem('email', code)),
      ),
    ).toEqual(['known', 'erased', 'suppressed']);
    expect([manualProblemOf(new ApiError(422)), manualProblemOf(new ApiError(500))]).toEqual([
      'invalid',
      'failed',
    ]);
  });
});

describe('AdminNewsletterSubscribers', () => {
  async function render(
    permissions: readonly string[] = READ,
    url = BASE,
    configure: (
      api: FakeNewsletterSubscribersApi,
      lists: FakeNewsletterListsApi,
      signups: NewsletterSignupProtectionApi,
    ) => Promise<void> | void = () => undefined,
    active = true,
    accountId: string | null = null,
    preference?: number,
    locale: Locale = 'en',
  ) {
    polyfillDialog();
    const api = new FakeNewsletterSubscribersApi();
    const access = signal(permissions);
    const account = signal(accountId);
    const generation = signal(0);
    const lists = new FakeNewsletterListsApi();
    const signups = { get: (): Observable<SignupProtection> => of(quiet) };
    // Five rows retain the non-adjacent selection case; totals still exercise real paging/filter contracts.
    const list = api.list.bind(api);
    const calls = {
      signups: jest.spyOn(signups, 'get'),
      list: jest
        .spyOn(api, 'list')
        .mockImplementation(query =>
          list(query).pipe(map(page => ({ ...page, items: page.items.slice(0, 5) }))),
        ),
      get: jest.spyOn(api, 'get'),
      add: jest.spyOn(api, 'add'),
      block: jest.spyOn(api, 'block'),
      erase: jest.spyOn(api, 'erase'),
      trash: jest.spyOn(api, 'trash'),
      restore: jest.spyOn(api, 'restore'),
      exportCsv: jest.spyOn(api, 'exportCsv'),
      setLists: jest.spyOn(api, 'setLists'),
      bulkLists: jest.spyOn(api, 'bulkLists'),
      importCsv: jest.spyOn(api, 'importCsv').mockReturnValue(of(report)),
    };
    await configure(api, lists, signups);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'newsletter/lists',
            component: AdminNewsletterSubscribers,
            data: { lists: true },
          },
          {
            path: 'newsletter/subscribers',
            children: [
              { path: '', component: AdminNewsletterSubscribers },
              {
                path: ':id',
                component: AdminNewsletterSubscribers,
              },
            ],
          },
        ]),
        provideTransloco({
          config: {
            availableLangs: [...SUPPORTED_LOCALES],
            defaultLang: 'en',
            reRenderOnLangChange: true,
          },
          loader: AdminTranslationLoader,
        }),
        { provide: NewsletterSubscribersApi, useValue: api },
        { provide: NewsletterSignupProtectionApi, useValue: signups },
        { provide: TIMEZONE_READER, useValue: () => 'Europe/Berlin' },
        { provide: NewsletterListsApi, useValue: lists },
        {
          provide: AdminSession,
          useValue: {
            me: () => (account() ? { id: account() } : null),
            generation,
            can: (action: string) => access().includes(action),
          },
        },
      ],
    });
    if (preference !== undefined)
      TestBed.inject(AdminListPreferences).write(
        accountId,
        'newsletter-subscribers',
        standardListProfile(25),
        preference,
      );
    TestBed.inject(ModuleState).adopt(active ? ['newsletter'] : []);
    await TestBed.inject(AdminLanguage).choose(locale);
    const harness = await RouterTestingHarness.create(url);
    const fixture = harness.fixture;
    await settle(fixture);
    return {
      api,
      account,
      access,
      generation,
      calls,
      fixture,
      harness,
      el: fixture.nativeElement as HTMLElement,
      router: TestBed.inject(Router),
    };
  }
  afterEach(() => jest.restoreAllMocks());

  it('passes the customer and member from the link to the list', async () => {
    const customer = '018f0000-0000-7000-8000-000000000001';
    const member = '018f0000-0000-7000-8000-000000000002';
    const { calls } = await render(READ, BASE + '?customer=' + customer + '&member=' + member);
    const query = calls.list.mock.calls.at(-1)?.[0];
    expect(subscriberParams(query ?? {})).toEqual(expect.objectContaining({ customer, member }));
  });

  it.each(['add', 'remove'] as const)(
    'keeps the customer and member on all matching %s even when refused',
    async action => {
      const filter = { customer: ID, member: LIST };
      const { fixture, el, calls } = await render(
        WRITE,
        BASE + '?customer=' + filter.customer + '&member=' + filter.member,
      );
      calls.bulkLists.mockReturnValue(throwError(() => new ApiError(422)));
      find<HTMLInputElement>(el, 'input[data-select-all]').click();
      await settle(fixture);
      await press(fixture, el, 'Select all 34 matching subscribers');
      const label = action === 'add' ? 'Add to list' : 'Remove from list';
      await press(fixture, el, label + ' …');
      const dialog = find<HTMLDialogElement>(el, 'dialog[open]');
      await setValue(fixture, dialog, 'select', LIST);
      if (action === 'add') find<HTMLInputElement>(dialog, 'input[type="checkbox"]').click();
      await settle(fixture);
      await press(fixture, dialog, label);
      expect(calls.bulkLists.mock.calls).toEqual([
        [{ action, list: LIST, consentConfirmed: action === 'add', allMatching: true, filter }],
      ]);
    },
  );

  it('keeps subscriber list query and fragment through table and card rows and detail Back', async () => {
    const context = '?page=2&size=20&search=example.invalid&view=subscribers&other=a&other=b#rows';
    const { router, fixture, el } = await render(READ, BASE + context);
    for (const selector of ['tbody .row-link', '.cards .row-link']) {
      const row = find<HTMLAnchorElement>(el, 'bx-table ' + selector);
      const target = row.getAttribute('href');
      expect(target).toContain(context);
      row.click();
      await settle(fixture);
      expect(router.url).toBe(target);
      const back = find<HTMLAnchorElement>(el, 'a.link');
      expect(back.getAttribute('href')).toBe(BASE + context);
      back.click();
      await settle(fixture);
      expect(router.url).toBe(BASE + context);
    }
  });

  it('clears filters through the global status shortcut while retaining context without storage', async () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { router, fixture, el, calls } = await render(
      READ,
      BASE +
        '?page=2&size=20&status=confirmed&search=example.invalid&locale=en&list=' +
        LIST +
        '&from=2026-01-01&to=2027-12-31&view=subscribers&cataloguePage=3&other=a&other=b#rows',
      () => undefined,
      true,
      'subscriber-shortcut-account',
    );
    expect(router.parseUrl(router.url).queryParams['page']).toBe('2');
    const shortcut = find<HTMLAnchorElement>(el, '#bx-kpi-subscribers-pending-value');
    expect(router.parseUrl(shortcut.getAttribute('href') ?? '').fragment).toBe('rows');
    shortcut.click();
    await settle(fixture);
    expect(router.parseUrl(router.url).queryParams).toEqual({
      page: '1',
      size: '20',
      status: 'pending',
      view: 'subscribers',
      cataloguePage: '3',
      other: ['a', 'b'],
    });
    expect(router.parseUrl(router.url).fragment).toBe('rows');
    expect(calls.list).toHaveBeenLastCalledWith({
      page: 1,
      limit: 20,
      status: 'pending',
      locale: '',
      from: '',
      to: '',
      search: '',
      list: '',
    });
  });

  it('uses URL, account preference and default sizes without storing filters', async () => {
    const { calls, router, harness, fixture, el } = await render(
      WRITE,
      BASE + '?page=2&size=20&search=example.invalid#rows',
      () => undefined,
      true,
      'subscriber-account-a',
      50,
    );
    expect(calls.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
    const preferences = TestBed.inject(AdminListPreferences);
    const profile = standardListProfile(25);
    expect(preferences.read('subscriber-account-a', 'newsletter-subscribers', profile)).toBe(20);
    expect(
      preferences.read('subscriber-account-b', 'newsletter-subscribers', profile),
    ).toBeUndefined();
    const navigate = jest.spyOn(router, 'navigate');
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toContain('5 selected');
    await setValue(fixture, el, 'bx-pagination select', '50');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(router.parseUrl(router.url).queryParams).toEqual({
      page: '1',
      size: '50',
      search: 'example.invalid',
    });
    expect(router.parseUrl(router.url).fragment).toBe('rows');
    expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toContain('0 selected');
    expect(el.querySelector('bx-list-toolbar .bulk')).toBeNull();
    await harness.navigateByUrl(BASE + '?size=invalid&page=0#rows');
    await settle(fixture);
    expect(calls.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 50 }));
    expect(router.url).toBe(BASE + '?size=50&page=1#rows');
    expect(el.textContent).not.toContain('No subscriber matches');
    await harness.navigateByUrl(
      BASE + '?page=2&size=20&search=nobody&view=subscribers&other=keep#rows',
    );
    await settle(fixture);
    navigate.mockClear();
    await press(fixture, el, 'Clear filters');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(router.parseUrl(router.url).queryParams).toEqual({
      page: '1',
      size: '20',
      view: 'subscribers',
      other: 'keep',
    });
    expect(router.parseUrl(router.url).fragment).toBe('rows');
    const storage = TestBed.inject(DOCUMENT).defaultView?.localStorage;
    expect(
      storage?.getItem('bx_admin_list_page_size:newsletter-subscribers:subscriber-account-a'),
    ).toBe('20');
    expect(Object.values(storage ?? {})).not.toEqual(
      expect.arrayContaining([expect.stringContaining('example.invalid')]),
    );
  });

  it('preserves catalogue context without list reads or paging its private state', async () => {
    const { calls, el, fixture, router } = await render(
      READ,
      '/newsletter/lists?page=2&size=20&search=example.invalid&cataloguePage=3#rows',
    );
    expect(calls.list).not.toHaveBeenCalled();
    await press(fixture, el, 'Segments');
    expect(router.parseUrl(router.url).queryParams).toMatchObject({
      page: '2',
      size: '20',
      cataloguePage: '3',
    });
    expect(calls.list).not.toHaveBeenCalled();
    await press(fixture, el, 'Subscribers');
    await settle(fixture);
    expect(calls.list).toHaveBeenCalledTimes(1);
    expect(calls.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
    expect(router.parseUrl(router.url).fragment).toBe('rows');
  });

  it('recovers an echoed out-of-range page once and keeps the footer through loading and errors', async () => {
    const pending = new Subject<SubscriberPage>();
    const { calls, el, fixture, router } = await render(READ);
    calls.list.mockClear().mockReturnValueOnce(pending);
    await router.navigateByUrl(BASE + '?page=9&size=20&other=keep#rows');
    fixture.detectChanges();
    await frame();
    fixture.detectChanges();
    expect(find<HTMLSelectElement>(el, 'bx-pagination select').disabled).toBe(true);
    expect(el.querySelector('bx-pagination .range')).toBeNull();
    const navigate = jest.spyOn(router, 'navigate');
    const result = await firstValueFrom(
      new FakeNewsletterSubscribersApi().list({ page: 1, limit: 20 }),
    );
    pending.next({ ...result, page: 9, pages: 2, items: [] });
    pending.complete();
    await settle(fixture);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ replaceUrl: true, preserveFragment: true }),
    );
    expect(calls.list).toHaveBeenCalledTimes(2);
    expect(router.url).toBe(BASE + '?page=2&size=20&other=keep#rows');
    calls.list.mockReturnValueOnce(throwError(() => new ApiError(500)));
    await router.navigateByUrl(BASE + '?page=9&size=20#rows');
    await settle(fixture);
    expect(router.url).toContain('page=9');
    expect(el.querySelector('bx-pagination .range')).toBeNull();
    expect(find<HTMLSelectElement>(el, 'bx-pagination select').disabled).toBe(true);
  });

  it('keeps lookup and individual access export while off without requesting gated supporting data', async () => {
    const overview = jest.spyOn(FakeNewsletterListsApi.prototype, 'overview');
    const permissions = [...READ, 'newsletter.export', 'newsletter.erase'];
    const { el, fixture, harness, calls } = await render(
      permissions,
      BASE + '?view=lists&search=ada',
      () => undefined,
      false,
    );

    expect(calls.list).toHaveBeenCalledWith(expect.objectContaining({ search: 'ada' }));
    expect(calls.signups).not.toHaveBeenCalled();
    expect(overview).not.toHaveBeenCalled();
    expect(el.querySelectorAll('bx-admin-newsletter-lists')).toHaveLength(0);
    expect(el.textContent).not.toContain('Export CSV');
    expect(el.querySelectorAll('[role="tab"]')).toHaveLength(3);

    await harness.navigateByUrl(BASE + '/' + ID);
    await settle(fixture);

    expect(calls.get).toHaveBeenCalledWith(ID);
    expect(overview).not.toHaveBeenCalled();
    const buttons = [...el.querySelectorAll('button')].map(button => button.textContent?.trim());
    expect(buttons).toContain('Download personal data');
    expect(buttons).not.toContain('Delete permanently');
    expect(buttons).not.toContain('Block');
    overview.mockRestore();
  });

  it('shares label rows across equal date columns from md onwards, below it they stand in the dialog', () => {
    const styles = readFileSync(join(__dirname, 'newsletter-subscribers.scss'), 'utf8');
    const pair = styles.split('bx-action-bar .registration-dates {')[1]?.split('\n  }')[0];
    expect(pair).toMatch(/@apply grid [^;]*grid-cols-1 [^;]*md:grid-cols-2/);
    expect(pair).toMatch(/bx-form-field \{[^}]*md:row-span-3 [^;]*md:grid-rows-subgrid/);
  });

  it.each(SUPPORTED_LOCALES)(
    'exposes the registration date group and its labelled From/To controls in %s',
    async locale => {
      const expected = {
        en: ['Signed up', 'Signed up from', 'Signed up until'],
        de: ['Angemeldet', 'Angemeldet ab', 'Angemeldet bis'],
        pl: ['Zapisano', 'Zapis od', 'Zapis do'],
        fr: ['Inscrit le', 'Inscrit à partir du', 'Inscrit jusqu’au'],
        es: ['Alta', 'Inscrito desde', 'Inscrito hasta'],
        nl: ['Aangemeld', 'Aangemeld vanaf', 'Aangemeld tot en met'],
        it: ['Iscritto il', 'Iscritto dal', 'Iscritto fino al'],
      }[locale];
      const { el } = await render(READ, BASE, undefined, true, null, undefined, locale);
      const pair = find(el, '.registration-dates[role="group"]');
      expect(pair.getAttribute('aria-label')).toBe(expected[0]);
      const fields = [...pair.querySelectorAll<HTMLInputElement>('input')];
      expect(fields.map(field => field.labels?.[0]?.textContent?.trim())).toEqual(
        expected.slice(1),
      );
      for (const field of fields) {
        expect(field.type).toBe('text');
        expect(field.labels?.[0]?.htmlFor).toBe(field.id);
        expect(field.disabled).toBe(false);
        expect(field.tabIndex).toBe(0);
      }
    },
  );

  it('validates both date bounds before loading subscribers', async () => {
    const { el, fixture, calls, harness } = await render(
      READ,
      BASE + '?from=2026-11-10&to=2026-11-20',
    );
    const pair = find(el, '.registration-dates');
    const fields = pair.querySelectorAll<HTMLInputElement>('bx-date-field input');
    expect([...fields].map(field => field.value)).toEqual(['10/11/2026', '20/11/2026']);
    expect(calls.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: '2026-11-10', to: '2026-11-20' }),
    );
    for (const [index, value] of [
      [0, '31/02/2026'],
      [0, '21/11/2026'],
      [1, '09/11/2026'],
    ] as const) {
      const field = fields[index];
      if (!field) throw new Error('Missing date');
      field.value = value;
      field.dispatchEvent(new Event('input'));
      await settle(fixture);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(field.labels?.[0]?.htmlFor).toBe(field.id);
      expect(field.closest('bx-form-field')?.parentElement).toBe(pair);
      const descriptions = (field.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map(id => find(pair, '[id="' + id + '"]').textContent?.trim());
      expect(descriptions).toEqual([
        'Format: dd/mm/yyyy',
        value === '31/02/2026'
          ? 'Enter a valid date in the indicated format.'
          : 'The start date must be on or before the end date.',
      ]);
    }
    expect(calls.list).toHaveBeenCalledTimes(1);
    await press(fixture, el, 'Clear filters');
    expect([...fields].map(field => field.value)).toEqual(['', '']);
    expect(pair.querySelector('.error')).toBeNull();
    expect([...fields].map(field => field.getAttribute('aria-invalid'))).toEqual([null, null]);
    expect(calls.list).toHaveBeenCalledTimes(2);
    expect(calls.list).toHaveBeenLastCalledWith(expect.objectContaining({ from: '', to: '' }));
    await harness.navigateByUrl(BASE + '?from=2026-11-20&to=2026-11-10');
    await settle(fixture);
    expect(calls.list).toHaveBeenCalledTimes(2);
    expect(el.querySelector('bx-date-field .error')?.textContent).toContain('start date');
    for (const field of fields) {
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(field.getAttribute('aria-describedby')).toContain(field.id + '-date-error');
    }
  });

  it('keeps same-day and one-sided dates as plain bounds while retaining sized filter context', async () => {
    const { el, fixture, calls, router } = await render(
      READ,
      BASE + '?page=2&size=20&search=example.invalid&view=subscribers&other=keep#rows',
    );
    const pair = find(el, '.registration-dates');
    const from = 'bx-form-field:first-child bx-date-field input';
    const to = 'bx-form-field:last-child bx-date-field input';
    const navigate = jest.spyOn(router, 'navigate');
    for (const [selector, value, bounds] of [
      [from, '01/10/2026', { from: '2026-10-01', to: '' }],
      [to, '01/10/2026', { from: '2026-10-01', to: '2026-10-01' }],
      [from, '', { from: '', to: '2026-10-01' }],
      [to, '', { from: '', to: '' }],
    ] as const) {
      navigate.mockClear();
      await setValue(fixture, pair, selector, value);
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(calls.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 1,
          limit: 20,
          search: 'example.invalid',
          ...bounds,
        }),
      );
      expect(router.parseUrl(router.url).queryParams).toEqual({
        page: '1',
        size: '20',
        search: 'example.invalid',
        view: 'subscribers',
        other: 'keep',
        ...(bounds.from ? { from: bounds.from } : {}),
        ...(bounds.to ? { to: bounds.to } : {}),
      });
      expect(router.parseUrl(router.url).fragment).toBe('rows');
      expect(pair.querySelector('.error')).toBeNull();
    }
  });
  async function press(
    fixture: ComponentFixture<unknown>,
    root: HTMLElement,
    label: string,
  ): Promise<HTMLButtonElement> {
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')];
    const button = buttons.find(item => item.textContent?.trim() === label);
    if (!button) throw new Error('Missing button: ' + label);
    button.focus();
    button.click();
    await settle(fixture);
    return button;
  }
  async function setValue(
    fixture: ComponentFixture<unknown>,
    root: HTMLElement,
    selector: string,
    value: string,
  ): Promise<void> {
    const field = find<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(root, selector);
    field.value = value;
    field.dispatchEvent(
      new Event(field.tagName === 'SELECT' ? 'change' : 'input', {
        bubbles: true,
      }),
    );
    await settle(fixture);
  }
  async function chooseFile(
    fixture: ComponentFixture<unknown>,
    el: HTMLElement,
    size = 30,
  ): Promise<void> {
    const file = new File(['email\na@example.invalid'], 'subscribers.csv', {
      type: 'text/csv',
    });
    Object.defineProperty(file, 'size', { value: size });
    Object.defineProperty(file, 'text', {
      value: () => Promise.resolve('email\na@example.invalid'),
    });
    const input = find<HTMLInputElement>(el, 'bx-file-drop input');
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [file],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
  }

  it('adds names to the address cell while retaining row identity, selection labels and list context', async () => {
    const query = '?search=example.invalid&status=confirmed&locale=en&page=1&size=50';
    const { el, fixture, calls, router } = await render(WRITE, BASE + query);
    const table = fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
    const row = table.rows().find(item => item['selectionId'] === ID);
    expect(row).toMatchObject({
      selectionId: ID,
      name: 'ada.lovelace@example.invalid',
      email: 'ada.lovelace@example.invalid',
      subscriberName: 'Alex Example',
      href: BASE + '/' + ID,
    });
    expect(table.columns().map(column => column.key)).toEqual([
      'email',
      'status',
      'locale',
      'createdAt',
      'actions',
    ]);
    expect(table.linkQueryParams()).toEqual({
      search: 'example.invalid',
      status: 'confirmed',
      locale: 'en',
      page: '1',
      size: '50',
    });
    table.selectedIdsChange.emit([ID]);
    await settle(fixture);
    expect(table.selectedIds()).toEqual([ID]);
    const link = find<HTMLAnchorElement>(el, 'bx-table .subscriber-name').closest('a');
    if (!link) throw new Error('Missing subscriber link');
    expect(link.textContent).toContain('Alex Example');
    expect(link.textContent).toContain('ada.lovelace@example.invalid');
    link.click();
    await settle(fixture);
    expect(calls.get).toHaveBeenLastCalledWith(ID);
    expect(router.url).toContain(BASE + '/' + ID + '?');
    const back = find<HTMLAnchorElement>(el, 'a.link');
    expect(back.getAttribute('href')).toBe(BASE + query);
    back.click();
    await settle(fixture);
    expect(calls.list).toHaveBeenLastCalledWith({
      search: 'example.invalid',
      status: 'confirmed',
      locale: 'en',
      page: 1,
      limit: 50,
      from: '',
      to: '',
      list: '',
    });
  });

  it('renders named and unnamed address templates without placeholders or inferred names', async () => {
    const { fixture, el } = await render();
    const table = fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
    const template = table.cellTemplates()['email'];
    if (!template) throw new Error('Missing address template');
    for (const row of table.rows().slice(0, 2)) {
      const view = template.createEmbeddedView({ $implicit: row, card: true });
      view.detectChanges();
      const content = el.ownerDocument.createElement('div');
      content.append(...(view.rootNodes as Node[]));
      expect(content.querySelector('.address')?.textContent?.trim()).toBe(row['email']);
      expect(content.querySelector('.subscriber-name')?.textContent?.trim() ?? null).toBe(
        row['selectionId'] === ID ? 'Alex Example' : null,
      );
      view.destroy();
    }
    expect(table.selectable()).toBe(false);
  });

  it.each(['<img src=x onerror="alert(1)"> {{ name }}', 'É'.repeat(120)])(
    'renders the complete untrusted name as text in the own cell template and detail: %s',
    async name => {
      const { fixture, el, harness } = await render(READ, BASE, async api => {
        const page = await firstValueFrom(api.list({}));
        const detail = await firstValueFrom(api.get(ID));
        jest.spyOn(api, 'list').mockReturnValue(
          of({
            ...page,
            items: page.items.map(row => (row.id === ID ? { ...row, name } : row)),
          }),
        );
        jest
          .spyOn(api, 'get')
          .mockReturnValue(of({ ...detail, subscriber: { ...detail.subscriber, name } }));
      });
      const table = fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
      const template = table.cellTemplates()['email'];
      const row = table.rows().find(item => item['selectionId'] === ID);
      if (!template || !row) throw new Error('Missing subscriber address template');
      const view = template.createEmbeddedView({ $implicit: row });
      view.detectChanges();
      const content = el.ownerDocument.createElement('div');
      content.append(...(view.rootNodes as Node[]));
      expect(content.querySelector('.subscriber-name')?.textContent).toBe(name);
      expect(content.querySelector('.address')?.textContent).toBe('ada.lovelace@example.invalid');
      expect(content.querySelector('img')).toBeNull();
      view.destroy();

      await harness.navigateByUrl(BASE + '/' + ID);
      await settle(fixture);
      expect(el.querySelector('.identity .subscriber-name')?.textContent).toBe(name);
      expect(el.querySelector('.identity .address')?.textContent).toBe(
        'ada.lovelace@example.invalid',
      );
      expect(el.querySelector('.facts .subscriber-name')?.textContent).toBe(name);
      expect(el.querySelector('.facts .subscriber-name')?.previousElementSibling?.textContent).toBe(
        'Name',
      );
      expect(el.querySelector('img')).toBeNull();
    },
  );

  it('keeps the address as the unnamed detail identity without an empty name fact', async () => {
    const id = '018f0000-0000-7000-8000-000000000002';
    const { el } = await render(READ, BASE + '/' + id);
    expect(el.querySelector('.identity .address')?.textContent).toBe(
      'jürgen.müller@example.invalid',
    );
    expect(el.querySelector('.subscriber-name')).toBeNull();
    expect(
      [...el.querySelectorAll('.facts dt')].map(node => node.textContent?.trim()),
    ).not.toContain('Name');
  });

  it('shows the actions with the selection, then selects the page, all matching and clears with focus', async () => {
    const { el, fixture, calls, harness } = await render(WRITE);
    const page = find<HTMLInputElement>(el, 'input[data-select-all]');
    const shown = (): (string | undefined)[] =>
      [...el.querySelectorAll('bx-list-toolbar .action .text')].map(item =>
        item.textContent?.trim(),
      );
    expect(el.querySelector('bx-list-toolbar .bulk')).toBeNull();
    page.click();
    await settle(fixture);
    expect(find(el, 'bx-list-toolbar .count').textContent?.trim()).toBe('5 selected');
    expect(shown()).toEqual([
      'Select all 34 matching subscribers',
      'Add to list …',
      'Remove from list …',
      'Move to trash',
    ]);
    const bar = find(el, 'bx-list-toolbar .bulk');
    await press(fixture, bar, 'Select all 34 matching subscribers');
    expect(document.activeElement).toBe(page);
    expect(shown()).not.toContain('Select all 34 matching subscribers');
    expect(find(el, 'bx-list-toolbar .announcement').textContent?.trim()).toBe(
      'All 34 matching subscribers selected',
    );
    // The trash takes named people only.
    expect(find<HTMLButtonElement>(bar, '[data-action="move"] button').disabled).toBe(true);
    expect(find<HTMLButtonElement>(bar, '[data-action="add"] button').disabled).toBe(false);
    find<HTMLButtonElement>(el, 'bx-list-toolbar .clear button').click();
    await settle(fixture);
    expect(document.activeElement).toBe(page);
    expect(page.checked).toBe(false);
    expect(el.querySelector('bx-list-toolbar .bulk')).toBeNull();
    expect(calls.list).toHaveBeenCalledTimes(1);
    expect(calls.bulkLists).not.toHaveBeenCalled();
    await harness.navigateByUrl(BASE + '?search=ada.lovelace');
    await settle(fixture);
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    expect(shown().some(label => label?.startsWith('Select all'))).toBe(false);
    await harness.navigateByUrl(BASE + '?search=nobody');
    await settle(fixture);
    expect(el.querySelector('bx-list-toolbar .bulk')).toBeNull();
    expect(el.querySelector('bx-table input')).toBeNull();
  });

  it('selects rows and the page, asks for consent, submits once and clears after success', async () => {
    const { el, fixture, calls, api } = await render(WRITE);
    const before = await firstValueFrom(api.get(ID));
    const toast = jest.spyOn(TestBed.inject(ToastService), 'show');
    const row = find<HTMLInputElement>(el, 'bx-table tbody input[type="checkbox"]');
    row.click();
    await settle(fixture);
    expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toContain('1 selected');
    await press(fixture, el, 'Add to list …');
    const dialog = find<HTMLDialogElement>(el, 'dialog[open]');
    const confirm = [...dialog.querySelectorAll('button')].find(
      button => button.textContent?.trim() === 'Add to list',
    );
    expect(confirm?.disabled).toBe(true);
    await setValue(fixture, dialog, 'select', LIST);
    expect(confirm?.disabled).toBe(true);
    confirm?.click();
    expect(calls.bulkLists).not.toHaveBeenCalled();
    expect(await firstValueFrom(api.get(ID))).toEqual(before);
    const consent = find<HTMLInputElement>(dialog, 'input[type="checkbox"]');
    expect(consent.labels?.[0]?.textContent).toContain(
      'Please ensure that you have their consent.',
    );
    consent.click();
    await settle(fixture);
    const pending = new Subject<SubscriberBulkResult>();
    calls.bulkLists.mockReturnValueOnce(pending);
    await press(fixture, dialog, 'Add to list');
    expect(calls.bulkLists).toHaveBeenCalledWith({
      action: 'add',
      list: LIST,
      ids: [ID],
      consentConfirmed: true,
    });
    confirm?.click();
    expect(calls.bulkLists).toHaveBeenCalledTimes(1);
    for (const control of el.querySelectorAll<HTMLButtonElement>(
      '.bulk > .clear button, .bulk .action button',
    )) {
      expect(control.disabled).toBe(true);
      control.click();
    }
    expect(calls.bulkLists).toHaveBeenCalledTimes(1);
    expect(await firstValueFrom(api.get(ID))).toEqual(before);
    pending.next({
      changed: 1,
      skipped: 0,
      unchanged: 0,
      failed: 0,
      rows: [{ id: ID, outcome: 'changed', reason: 'changed' }],
    });
    pending.complete();
    await settle(fixture);
    expect(el.querySelector('dialog[open]')).toBeNull();
    expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toContain('0 selected');
    expect(toast.mock.calls.map(([text]) => text)).toEqual(['1 changed.']);
    expect(el.querySelector('bx-list-report')).toBeNull();
    expect(calls.list).toHaveBeenCalledTimes(2);
    toast.mockRestore();
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    expect(find(el, 'bx-list-toolbar .announcement').textContent?.trim()).toBe('5 selected');
    find<HTMLInputElement>(el, 'bx-table tbody input').click();
    await settle(fixture);
    expect(find(el, 'bx-list-toolbar .announcement').textContent?.trim()).toBe('4 selected');
    const clear = find<HTMLButtonElement>(el, 'bx-list-toolbar .clear button');
    clear.focus();
    clear.click();
    await settle(fixture);
    expect(document.activeElement).toBe(el.querySelector('input[data-select-all]'));
    expect(el.querySelector('bx-list-toolbar .bulk')).toBeNull();
  });

  it('keeps sized date-filtered export and all-matching removal scoped across pages', async () => {
    const filter = {
      search: 'example.invalid',
      from: '2026-10-01',
      to: '2026-10-25',
    };
    const { el, fixture, calls, router } = await render(
      [...WRITE, 'newsletter.export'],
      BASE +
        '?search=example.invalid&from=2026-10-01&to=2026-10-25&page=2&size=20&view=subscribers&unrelated=discard#rows',
    );
    expect(calls.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ ...filter, page: 2, limit: 20 }),
    );
    const context = router.url;
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    await press(fixture, el, 'Select all 31 matching subscribers');
    expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      'All 31 matching subscribers selected',
    );
    expect(el.querySelector('.bulk [data-action="matching"]')).toBeNull();
    expect(document.activeElement).toBe(el.querySelector('input[data-select-all]'));
    await press(fixture, el, 'Remove from list …');
    const dialog = find<HTMLDialogElement>(el, 'dialog[open]');
    expect(dialog.querySelector('input[type="checkbox"]')).toBeNull();
    await setValue(fixture, dialog, 'select', LIST);
    await press(fixture, dialog, 'Remove from list');
    expect(calls.bulkLists).toHaveBeenCalledWith({
      action: 'remove',
      list: LIST,
      consentConfirmed: false,
      allMatching: true,
      filter,
    });
    expect(el.querySelector('dialog[open]')).toBeNull();
    calls.exportCsv.mockReturnValueOnce(throwError(() => new ApiError(500)));
    await press(fixture, el, 'Export CSV');
    expect(calls.exportCsv).toHaveBeenCalledWith(filter);
    expect(router.url).toBe(context);
  });

  it('says only how long to wait when a change of lists is limited', async () => {
    const { el, fixture, calls } = await render(WRITE, BASE + '?size=20');
    calls.bulkLists.mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    await press(fixture, el, 'Remove from list …');
    const dialog = find<HTMLDialogElement>(el, 'dialog[open]');
    await setValue(fixture, dialog, 'select', LIST);
    find<HTMLButtonElement>(dialog, 'footer bx-button:last-child button').click();
    await settle(fixture);
    expect(calls.bulkLists).toHaveBeenCalledTimes(1);
    expect(dialog.querySelectorAll('bx-alert')).toHaveLength(1);
    expect(dialog.querySelector('bx-rate-limit-notice')).not.toBeNull();
  });

  it('names visible matching rows, summarises the others once and leaves later actions focused', async () => {
    const { el, fixture, calls, access } = await render(
      [...WRITE, 'newsletter.export'],
      BASE + '?size=20',
    );
    const pending = new Subject<SubscriberBulkResult>();
    calls.bulkLists.mockReturnValueOnce(pending);
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    await press(fixture, el, 'Select all 34 matching subscribers');
    await press(fixture, el, 'Remove from list …');
    const dialog = find<HTMLDialogElement>(el, 'dialog[open]');
    await setValue(fixture, dialog, 'select', LIST);
    find<HTMLButtonElement>(dialog, 'footer bx-button:last-child button').click();
    const before = calls.list.mock.calls.length;
    access.set([...WRITE, 'newsletter.export']);
    await TestBed.inject(AdminLanguage).choose('fr');
    await TestBed.inject(AdminLanguage).choose('en');
    await settle(fixture);
    expect(calls.list).toHaveBeenCalledTimes(before);
    pending.next({
      changed: 0,
      unchanged: 1,
      skipped: 33,
      failed: 0,
      rows: [
        { id: ID, outcome: 'unchanged', reason: 'unchanged' },
        ...Array.from({ length: 33 }, (_, index) => ({
          id: 'off-page-' + index,
          outcome: 'skipped' as const,
          reason: 'unattempted' as const,
        })),
      ],
    });
    pending.complete();
    await settle(fixture);
    const result = find(el, 'bx-list-report');
    expect(result.querySelectorAll('li')).toHaveLength(2);
    expect(result.textContent).toContain('ada.lovelace@example.invalid');
    expect(result.textContent).toContain('Other subscribers not named on this page: 33.');
    expect(result.textContent).not.toContain('Subscriber unavailable');
    expect(
      result.compareDocumentPosition(find(el, 'bx-table')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    calls.exportCsv.mockReturnValueOnce(throwError(() => new ApiError(500)));
    await press(fixture, el, 'Export CSV');
    const exportButton = [...el.querySelectorAll<HTMLButtonElement>('button')].find(
      button => button.textContent?.trim() === 'Export CSV',
    );
    await settle(fixture);
    expect(document.activeElement).toBe(exportButton);
  });

  it('keeps "add to list" with its answers open when the list answers in between, and ends it with a failed list', async () => {
    const { el, fixture, calls } = await render(WRITE);
    const component = fixture.debugElement.query(By.directive(AdminNewsletterSubscribers))
      .componentInstance as unknown as { page: { reload(): boolean } };
    const number = find(el, 'p[bar-status]');
    expect(number.textContent?.trim()).toBe('Subscribers found: 34');
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    await press(fixture, el, 'Select all 34 matching subscribers');
    await press(fixture, el, 'Add to list …');
    const dialog = find<HTMLDialogElement>(el, 'dialog[open]');
    await setValue(fixture, dialog, 'select', LIST);
    find<HTMLInputElement>(dialog, 'input[type="checkbox"]').click();
    component.page.reload();
    await settle(fixture);
    expect(calls.list).toHaveBeenCalledTimes(2);
    expect(dialog.open).toBe(true);
    await press(fixture, dialog, 'Add to list');
    expect(calls.bulkLists).toHaveBeenCalledWith(
      expect.objectContaining({ allMatching: true, list: LIST, consentConfirmed: true }),
    );

    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    await press(fixture, el, 'Add to list …');
    calls.list.mockReturnValueOnce(throwError(() => new ApiError(500)));
    component.page.reload();
    await settle(fixture);
    expect(el.querySelector('dialog[open], bx-list-toolbar .bulk')).toBeNull();
    expect(number.textContent?.trim()).toBe('');
  });

  it('retains selection on failure, resets consent when reopened and clears selection on filter or page changes', async () => {
    const { el, fixture, calls, harness, api } = await render(WRITE);
    const before = await firstValueFrom(api.get(ID));
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    await press(fixture, el, 'Select all 34 matching subscribers');
    await press(fixture, el, 'Add to list …');
    let dialog = find<HTMLDialogElement>(el, 'dialog[open]');
    await setValue(fixture, dialog, 'select', LIST);
    find<HTMLInputElement>(dialog, 'input[type="checkbox"]').click();
    await settle(fixture);
    calls.bulkLists.mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(422, {
            violations: [{ field: 'ids', code: 'too_many_rows' }],
          }),
      ),
    );
    await press(fixture, dialog, 'Add to list');
    expect(dialog.querySelector('bx-alert')?.textContent).toContain(
      'Please narrow the filter; no changes were made.',
    );
    expect(await firstValueFrom(api.get(ID))).toEqual(before);
    await press(fixture, dialog, 'Cancel');
    expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      'All 34 matching subscribers selected',
    );
    await press(fixture, el, 'Add to list …');
    dialog = find<HTMLDialogElement>(el, 'dialog[open]');
    expect(find<HTMLInputElement>(dialog, 'input[type="checkbox"]').checked).toBe(false);
    await press(fixture, dialog, 'Cancel');
    await harness.navigateByUrl(BASE + '?page=2');
    await settle(fixture);
    expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toContain('0 selected');
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    await harness.navigateByUrl(BASE + '?status=confirmed');
    await settle(fixture);
    expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toContain('0 selected');
  });

  it('reports mixed per-ID evidence with safe unavailable labels and no success toast', async () => {
    const { el, fixture, calls } = await render(WRITE);
    const toast = jest.spyOn(TestBed.inject(ToastService), 'show');
    const boxes = el.querySelectorAll<HTMLInputElement>('tbody input[type=checkbox]');
    for (const index of [0, 2, 4]) {
      boxes[index]?.click();
      await settle(fixture);
    }
    await settle(fixture);
    await press(fixture, el, 'Remove from list …');
    const dialog = find<HTMLDialogElement>(el, 'dialog[open]');
    await setValue(fixture, dialog, 'select', LIST);
    calls.bulkLists.mockReturnValueOnce(
      of({
        changed: 1,
        skipped: 1,
        unchanged: 0,
        failed: 1,
        rows: [
          { id: ID, outcome: 'changed', reason: 'changed' },
          { id: null, outcome: 'skipped', reason: 'unavailable' },
          {
            id: '018f0000-0000-7000-8000-000000000005',
            outcome: 'failed',
            reason: 'failed',
          },
        ],
      }),
    );
    await press(fixture, dialog, 'Remove from list');
    expect(calls.bulkLists).toHaveBeenCalledWith(
      expect.objectContaining({
        ids: [ID, '018f0000-0000-7000-8000-000000000003', '018f0000-0000-7000-8000-000000000005'],
      }),
    );
    expect(el.querySelector('bx-list-report')?.textContent).toContain(
      '1 changed, 1 skipped, 1 failed.',
    );
    expect(el.querySelector('bx-list-report')?.textContent).toContain(
      'Other subscribers not named on this page: 1.',
    );
    expect(el.querySelector('bx-list-report')?.textContent).not.toContain('Subscriber unavailable');
    expect(el.querySelector('bx-list-report')?.textContent).toContain(
      'søren.østergaard@example.invalid',
    );
    expect(toast).not.toHaveBeenCalled();
  });
  it('clears an uncertain request and requires inspection before retrying instead of claiming success', async () => {
    const { el, fixture, calls } = await render(WRITE);
    find<HTMLInputElement>(el, 'tbody input[type=checkbox]').click();
    await settle(fixture);
    await press(fixture, el, 'Remove from list …');
    const dialog = find<HTMLDialogElement>(el, 'dialog[open]');
    await setValue(fixture, dialog, 'select', LIST);
    calls.bulkLists.mockReturnValueOnce(throwError(() => new ApiError(500)));
    await press(fixture, dialog, 'Remove from list');
    expect(el.querySelector('bx-list-report')?.textContent).toContain(
      'Nothing changed: 1 unknown.',
    );
    expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toBe(
      'Nothing changed: 1 unknown.',
    );
    expect(el.querySelector('bx-table input:checked')).toBeNull();
    expect(el.querySelector('dialog[open]')).toBeNull();
    expect(calls.bulkLists).toHaveBeenCalledTimes(1);
  });
  it.each(['query', 'account', 'permission', 'session'] as const)(
    'invalidates frozen consent and late results on %s changes',
    async change => {
      const { el, fixture, calls, harness, account, access, generation } = await render(WRITE);
      const pending = new Subject<SubscriberBulkResult>();
      calls.bulkLists.mockReturnValueOnce(pending);
      find<HTMLInputElement>(el, 'tbody input[type=checkbox]').click();
      await settle(fixture);
      await press(fixture, el, 'Remove from list …');
      const dialog = find<HTMLDialogElement>(el, 'dialog[open]');
      await setValue(fixture, dialog, 'select', LIST);
      find<HTMLButtonElement>(dialog, 'footer bx-button:last-child button').click();
      if (change === 'query') await harness.navigateByUrl(BASE + '?size=20&search=ada');
      else if (change === 'account') account.set('other');
      else if (change === 'permission') access.set(READ);
      else generation.update(value => value + 1);
      await settle(fixture);
      pending.next({
        changed: 1,
        skipped: 0,
        unchanged: 0,
        failed: 0,
        rows: [{ id: ID, outcome: 'changed', reason: 'changed' }],
      });
      pending.complete();
      await settle(fixture);
      expect(calls.bulkLists).toHaveBeenCalledTimes(1);
      expect(
        TestBed.inject(ToastService)
          .toasts()
          .map(toast => toast.message),
      ).toEqual(change === 'query' ? ['1 changed.'] : []);
      expect(el.querySelector('bx-list-report')).toBeNull();
      expect(el.querySelector('dialog[open]')).toBeNull();
      if (change !== 'permission')
        expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
          '0 selected',
        );
    },
  );
  it('hides bulk controls without write permission', async () => {
    const { el, fixture, harness, calls, api } = await render(READ);
    const before = await firstValueFrom(api.get(ID));
    expect(el.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
    expect(el.querySelector('bx-table input[type="checkbox"]')).toBeNull();
    await harness.navigateByUrl(BASE + '/' + ID);
    await settle(fixture);
    expect(calls.bulkLists).not.toHaveBeenCalled();
    expect(await firstValueFrom(api.get(ID))).toEqual(before);
  });

  it('hides bulk controls for writers while the module is off', async () => {
    const { el, calls } = await render(WRITE, BASE, () => undefined, false);
    expect(el.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
    expect(el.querySelector('bx-table input[type="checkbox"]')).toBeNull();
    expect(calls.bulkLists).not.toHaveBeenCalled();
  });

  it.each(['Move to trash', 'Add to list …'])(
    'keeps the menu of a row open that the person has opened after Escape, before "%s" was answered',
    async label => {
      const { el, fixture, calls } = await render(WRITE);
      const answer = new Subject<never>();
      calls.trash.mockReturnValueOnce(answer);
      calls.bulkLists.mockReturnValueOnce(answer);
      find<HTMLInputElement>(el, 'bx-table tbody input[type="checkbox"]').click();
      await settle(fixture);
      await press(fixture, find(el, 'bx-list-toolbar .bulk'), label);
      const dialog = find<HTMLDialogElement>(el, 'dialog[open]');
      if (label.startsWith('Add')) {
        await setValue(fixture, dialog, 'select', LIST);
        find<HTMLInputElement>(dialog, 'input[type="checkbox"]').click();
        await settle(fixture);
      }
      find<HTMLButtonElement>(dialog, 'footer bx-button:last-child button').click();
      await settle(fixture);
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      await settle(fixture);
      expect(el.querySelector('dialog[open]')).toBeNull();
      const menu = find<HTMLButtonElement>(el, 'bx-table tbody bx-menu-button > button');
      tabTo(menu);
      menu.click();
      await settle(fixture);
      answer.error(new ApiError(500, {}));
      await settle(fixture);
      expect(el.querySelector('bx-list-report')).not.toBeNull();
      expect(menu.getAttribute('aria-expanded')).toBe('true');
      expect(menu.parentElement?.contains(document.activeElement)).toBe(true);
    },
  );

  it('keeps only permitted trash and access actions for an operator while the module is off', async () => {
    const { el, fixture, harness, calls } = await render(
      [...WRITE, 'newsletter.erase', 'newsletter.export', 'newsletter.import'],
      BASE,
      () => undefined,
      false,
    );
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    expect(el.querySelector('bx-list-toolbar .bulk')?.textContent).toContain('Move to trash');
    for (const label of ['Add subscriber', 'Import', 'Export CSV']) {
      expect(el.querySelector('.subscriber-actions')?.textContent ?? '').not.toContain(label);
    }
    await harness.navigateByUrl(BASE + '/' + ID);
    await settle(fixture);
    expect(el.querySelector('.subscriber-actions')?.textContent).not.toContain('Block');
    expect(el.querySelector('form.memberships')).toBeNull();
    expect(el.querySelector('.subscriber-actions')?.textContent).toContain(
      'Download personal data',
    );
    await press(fixture, find(el, '.subscriber-actions'), 'Move to trash');
    await press(fixture, find(el, 'dialog[open]'), 'Move to trash');
    await press(fixture, find(el, '.subscriber-actions'), 'Restore');
    await press(fixture, find(el, 'dialog[open]'), 'Restore');
    expect(calls.trash).toHaveBeenCalledWith(ID, { handleForbidden: true });
    expect(calls.restore).toHaveBeenCalledWith(ID, { handleForbidden: true });
    expect(calls.add).not.toHaveBeenCalled();
    expect(calls.block).not.toHaveBeenCalled();
    expect(calls.setLists).not.toHaveBeenCalled();
  });

  it('keeps an empty trash calm and shows no-results help only when it is filtered', async () => {
    const { el, fixture, router } = await render(WRITE, BASE + '?status=trash');
    const empty = find(el, 'bx-empty-state');
    expect(empty.textContent).toContain('The trash is empty');
    expect(empty.textContent).not.toContain('Change the search');
    expect(empty.textContent).not.toContain('Clear filters');
    await router.navigateByUrl(BASE + '?status=trash&search=absent');
    await settle(fixture);
    expect(el.querySelector('bx-empty-state')?.textContent).toContain('Change the search');
    await press(fixture, el, 'Clear filters');
    expect(router.url).toContain('status=trash');
    expect(el.querySelector('bx-empty-state')?.textContent).toContain('The trash is empty');
  });

  it('applies filters through controls, keeps them in row/back links and resets the page', async () => {
    const { calls, fixture, el, router } = await render(
      READ,
      BASE +
        '?search=ada&page=3&locale=en&list=' +
        LIST +
        '&size=20&view=subscribers&other=keep#rows',
    );
    expect(calls.list).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 3,
        limit: 20,
        search: 'ada',
        locale: 'en',
        list: LIST,
      }),
    );
    expect(el.querySelector('bx-admin-kpi-tile')?.querySelectorAll('.stat')).toHaveLength(5);
    expect(el.querySelector('bx-admin-kpi-tile .number')?.textContent?.trim()).toBe('18');
    expect(el.querySelector('bx-table bx-badge')?.textContent?.trim()).toBe('Confirmed');
    const search = find<HTMLInputElement>(el, 'bx-search-field input');
    expect(search.labels?.[0]?.textContent?.trim()).toBe('Search by address');
    expect(search.labels?.[0]?.classList.contains('visually-hidden')).toBe(false);
    expect(el.querySelector('bx-table td[data-type="date"] time')?.getAttribute('datetime')).toBe(
      '2026-10-01T10:00:00+00:00',
    );
    const navigate = jest.spyOn(router, 'navigate');
    await setValue(fixture, el, 'bx-search-field input', 'anna');
    find<HTMLFormElement>(el, 'bx-search-field form').dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await settle(fixture);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(router.parseUrl(router.url).queryParams).toEqual({
      search: 'anna',
      page: '1',
      locale: 'en',
      list: LIST,
      size: '20',
      view: 'subscribers',
      other: 'keep',
    });
    expect(router.parseUrl(router.url).fragment).toBe('rows');
    await setValue(fixture, el, 'bx-action-bar bx-select select', 'pending');
    await setValue(fixture, el, 'bx-date-field input', '01/10/2026');
    await setValue(
      fixture,
      el,
      'bx-list-filters .fields bx-form-field:nth-of-type(2) select',
      'es',
    );
    expect(calls.list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        page: 1,
        limit: 20,
        status: 'pending',
        search: 'anna',
        from: '2026-10-01',
      }),
    );
    expect(activeFilters(el)).toEqual({
      chips: [
        'Search by address: anna',
        'Status: Pending',
        'Language: Español',
        'List: News',
        'Signed up from: 1 Oct 2026',
      ],
      button: 'Filters (5)',
    });
    const link = find<HTMLAnchorElement>(el, 'bx-table a');
    expect(link.href).toContain('status=pending');
    link.click();
    await settle(fixture);
    const back = find<HTMLAnchorElement>(el, 'a.link');
    expect(back.getAttribute('href')).toContain('search=anna');
    expect(back.getAttribute('href')).toContain('list=' + LIST);
    expect(el.textContent).toContain('Sign-up form');
    expect(el.textContent).toContain('Español');
  });

  it('keeps the selected tab in the address and hosts only that section', async () => {
    const { calls, fixture, el, router } = await render(READ, BASE + '?view=segments');
    expect(calls.list).not.toHaveBeenCalled();
    expect(el.querySelector('bx-admin-newsletter-lists .list-summary')?.textContent).toContain(
      'Segments:',
    );
    await press(fixture, el, 'Lists');
    expect(router.url).toBe('/newsletter/lists');
    expect(el.querySelector('bx-admin-newsletter-lists .list-summary')?.textContent).toContain(
      'Lists:',
    );
    await press(fixture, el, 'Subscribers');
    expect(router.url).toBe(BASE + '?page=1&size=25');
    expect(calls.list).toHaveBeenCalledTimes(1);
  });

  it.each([12, 92, 100])('renders sign-up usage %s with a notice only at the limit', async used => {
    const { el } = await render(READ, BASE, (_api, _lists, signups) => {
      jest.spyOn(signups, 'get').mockReturnValue(
        of({
          ...quiet,
          mails: { used, limit: 100 },
          refused: used === 100 ? 37 : 0,
          waiting: { rows: used === 100 ? 48 : 0, limit: 600 },
          publicWaiting: { rows: used === 100 ? 23 : 0, limit: 300 },
        }),
      );
    });
    const tile = find(el, 'bx-admin-kpi-tile:nth-child(2)');
    expect(tile.textContent).toContain('Sign-ups this hour');
    expect(tile.querySelector('.label')?.textContent).toContain('Admitted sign-ups (limit 100)');
    expect(tile.querySelectorAll('a')).toHaveLength(0);
    const time = formatTimestamp(quiet.resetsAt ?? '', 'en', 'time', 'Europe/Berlin');
    expect(tile.querySelector('.note')?.textContent).toContain('The count starts again at ' + time);
    const notice = el.querySelector('.subscriber-list > bx-alert');
    if (used === 100) {
      expect(tile.querySelector('bx-badge')?.textContent?.trim()).toBe('Limit reached');
      expect(tile.querySelector('bx-badge')?.getAttribute('data-tone')).toBe('warning');
      expect([...tile.querySelectorAll('.number')].map(node => node.textContent?.trim())).toEqual([
        '37',
        '48',
        '23',
      ]);
      expect(tile.textContent).toContain('Public sign-ups waiting (cap 300)');
      const dd = find(tile, 'dd');
      expect(
        dd
          .getAttribute('aria-labelledby')
          ?.split(' ')
          .map(id => el.querySelector('#' + id)?.textContent?.trim()),
      ).toEqual(['Admitted sign-ups (limit 100)', 'Limit reached']);
      expect(notice?.textContent).toContain('Sign-ups are on hold until ' + time);
      expect(notice?.textContent).toContain('100 admitted sign-ups an hour');
    } else {
      expect(tile.querySelector('.number')?.textContent?.trim()).toBe(String(used));
      expect(tile.querySelector('bx-badge')).toBeNull();
      expect(notice).toBeNull();
    }
  });

  it('omits the reset sentence when there is no active window and never holds on a zero limit', async () => {
    const { el } = await render(READ, BASE, (_api, _lists, signups) => {
      jest
        .spyOn(signups, 'get')
        .mockReturnValue(of({ ...quiet, resetsAt: null, mails: { used: 0, limit: 0 } }));
    });
    expect(el.querySelectorAll('bx-admin-kpi-tile .note')[0]?.textContent?.trim()).toBe(
      'The limit protects people from mail they did not ask for.',
    );
    expect(el.querySelector('.subscriber-list > bx-alert')).toBeNull();
  });

  it('reads the sign-up numbers again when the budget window ends and when the tab returns', async () => {
    const start = new Date('2031-03-04T10:30:00+00:00').getTime();
    const now = jest.spyOn(Date, 'now').mockReturnValue(start);
    const timers = jest.spyOn(window, 'setTimeout');
    try {
      const hold = { ...quiet, mails: { used: 100, limit: 100 }, refused: 37 };
      const { el, fixture, calls } = await render(READ, BASE, (_api, _lists, signups) => {
        jest.spyOn(signups, 'get').mockReturnValueOnce(of(hold));
      });
      expect(el.querySelector('.subscriber-list > bx-alert')).not.toBeNull();
      const before = calls.signups.mock.calls.length;
      const timer = timers.mock.calls.find(([, delay]) => delay === 30 * 60_000 + 1000);
      expect(timer).toBeDefined();
      (timer?.[0] as () => void)();
      await settle(fixture);
      expect(calls.signups.mock.calls.length).toBe(before + 1);
      expect(el.querySelector('.subscriber-list > bx-alert')).toBeNull();
      expect(el.querySelector('bx-admin-kpi-tile:nth-child(2) bx-badge')).toBeNull();
    } finally {
      now.mockRestore();
      timers.mockRestore();
    }
  });

  it('reads again when the tab becomes visible after the window ended, not before', async () => {
    const start = new Date('2031-03-04T10:30:00+00:00').getTime();
    const now = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const { fixture, calls } = await render();
      const before = calls.signups.mock.calls.length;
      document.dispatchEvent(new Event('visibilitychange'));
      await settle(fixture);
      expect(calls.signups.mock.calls.length).toBe(before);
      now.mockReturnValue(new Date('2031-03-04T11:30:00+00:00').getTime());
      document.dispatchEvent(new Event('visibilitychange'));
      await settle(fixture);
      expect(calls.signups.mock.calls.length).toBe(before + 1);
    } finally {
      now.mockRestore();
    }
  });

  it('writes the reset time in Spanish and Italian without an article that is wrong at one o\u2019clock', () => {
    const read = (lang: string, key: string): string => {
      const file = jest.requireActual<Record<string, unknown>>(`../../../i18n/${lang}/admin.json`);
      const text = (file['newsletter'] as { signups: Record<string, string> }).signups[key];
      if (text === undefined) {
        throw new Error('Missing newsletter sign-up text: ' + lang + '/' + key);
      }
      return text;
    };
    for (const [lang, bad] of [
      ['es', /las \{\{time\}\}/],
      ['it', /alle \{\{time\}\}/],
    ] as const) {
      for (const key of ['noticeHeading', 'noteTime']) expect(read(lang, key)).not.toMatch(bad);
    }
  });

  it('shows a skeleton, then a problem without zeros, and retries only the sign-up read', async () => {
    const { el, fixture, calls } = await render(READ, BASE, (_api, _lists, signups) => {
      jest.spyOn(signups, 'get').mockReturnValueOnce(throwError(() => new ApiError(503)));
    });
    const tile = find(el, 'bx-admin-kpi-tile:nth-child(2)');
    expect(tile.querySelector('bx-error-state')?.textContent).toContain('could not be loaded');
    expect(tile.querySelector('.number')).toBeNull();
    expect(el.querySelector('.subscriber-list > bx-alert')).toBeNull();
    expect(el.querySelector('bx-table')?.textContent).toContain('ada.lovelace@example.invalid');
    const listReads = calls.list.mock.calls.length;
    const pending = new Subject<SignupProtection>();
    calls.signups.mockReturnValueOnce(pending);
    find<HTMLButtonElement>(tile, 'button').click();
    fixture.detectChanges();
    await frame();
    fixture.detectChanges();
    expect(tile.querySelector('bx-skeleton')).not.toBeNull();
    expect(tile.querySelector('.groups .number')).toBeNull();
    pending.error(new ApiError(503));
    await settle(fixture);
    await press(fixture, tile, 'Try again');
    expect(calls.signups).toHaveBeenCalledTimes(3);
    expect(calls.list).toHaveBeenCalledTimes(listReads);
    expect(tile.querySelector('.number')?.textContent?.trim()).toBe('12');
  });

  it.each(['?view=lists', '?view=segments', '/' + ID])(
    'does not request sign-up numbers on %s',
    async path => {
      const { calls } = await render(READ, BASE + path);
      expect(calls.signups).not.toHaveBeenCalled();
    },
  );

  it('opens Add from the bar, adds the selected lists and restores focus with a toast', async () => {
    const { calls, fixture, el } = await render(WRITE);
    const opener = await press(fixture, find(el, '.subscriber-actions'), 'Add subscriber');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    expect(dialog.textContent).toContain('Add a subscriber');
    await setValue(fixture, dialog, 'input[name="email"]', 'new@example.invalid');
    find<HTMLInputElement>(dialog, 'bx-checkbox input').click();
    calls.add.mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(422, {
            violations: [{ field: 'email', code: 'known' }],
          }),
      ),
    );
    await press(fixture, dialog, 'Add subscriber');
    expect(find<HTMLInputElement>(dialog, 'input[name="email"]').getAttribute('aria-invalid')).toBe(
      'true',
    );
    expect(document.activeElement).toBe(dialog.querySelector('input[name="email"]'));
    expect(dialog.querySelectorAll('.error')).toHaveLength(1);
    expect(dialog.querySelector('bx-alert')).toBeNull();
    calls.add.mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(422, {
            violations: [{ field: 'locale', code: 'invalid' }],
          }),
      ),
    );
    await press(fixture, dialog, 'Add subscriber');
    expect(dialog.querySelector('.error')).toBeNull();
    expect(dialog.querySelectorAll('bx-alert')).toHaveLength(1);
    expect(dialog.querySelector('bx-alert')?.textContent).toContain(
      'The address, language or lists are not valid.',
    );
    calls.add.mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 120 })));
    await press(fixture, dialog, 'Add subscriber');
    expect(dialog.querySelector('bx-rate-limit-notice')?.textContent).toContain('2 minutes');
    for (const value of ['', 'missing-domain']) {
      await setValue(fixture, dialog, 'input[name="email"]', value);
      await press(fixture, dialog, 'Add subscriber');
      expect(dialog.querySelector('bx-rate-limit-notice')).toBeNull();
      expect(find(dialog, 'input[name="email"]').getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(dialog.querySelector('input[name="email"]'));
      expect(calls.add).toHaveBeenCalledTimes(3);
    }
    await setValue(fixture, dialog, 'input[name="email"]', 'new@example.invalid');
    await press(fixture, dialog, 'Add subscriber');
    expect(calls.add).toHaveBeenCalledWith('new@example.invalid', 'en', [LIST]);
    expect(el.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
      'Subscriber added. The confirmation mail is on its way.',
    );
  });

  it('opens Import from the bar, validates and removes the file, then shows the report in the same dialog', async () => {
    const { calls, fixture, el } = await render([...READ, 'newsletter.import']);
    const opener = await press(fixture, find(el, '.subscriber-actions'), 'Import');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    expect(dialog.querySelector('textarea')).toBeNull();
    expect(dialog.textContent).not.toContain('I have proof of consent');
    await press(fixture, dialog, 'Import');
    expect(calls.importCsv).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain('Choose a CSV file first.');
    await chooseFile(fixture, dialog, IMPORT_MAX_BYTES + 1);
    expect(dialog.textContent).toContain('larger than 5 MB');
    await chooseFile(fixture, dialog);
    expect(dialog.textContent).toContain('subscribers.csv');
    await press(fixture, dialog, 'Remove');
    expect(dialog.textContent).not.toContain('subscribers.csv');
    await chooseFile(fixture, dialog);
    await press(fixture, dialog, 'Import');
    expect(calls.importCsv).toHaveBeenCalledWith({
      csv: 'email\na@example.invalid',
      mode: 'pending',
    });
    expect(el.querySelector('dialog[open]')).toBe(dialog);
    expect(dialog.querySelectorAll('dl.report > div')).toHaveLength(4);
    expect(dialog.textContent).toContain('Addresses waiting for their confirmation mail: 1');
    expect(dialog.querySelector('bx-table')?.textContent).toContain('Role address');
    expect(dialog.querySelector('h3')?.textContent?.trim()).toBe('Skipped rows: 1');
    await press(fixture, dialog, 'Close');
    expect(document.activeElement).toBe(opener);
    await press(fixture, find(el, '.subscriber-actions'), 'Import');
    await chooseFile(fixture, dialog);
    calls.importCsv.mockReturnValueOnce(
      of({ ...report, skipped: 0, reasons: {}, skippedRows: [] }),
    );
    await press(fixture, dialog, 'Import');
    expect(dialog.querySelector('bx-table')).toBeNull();
    expect(dialog.querySelector('h3')).toBeNull();
    expect(dialog.querySelector('dl.report')?.textContent).toContain('Rows skipped');
  });

  it('explains optional names and localizes invalid-name rows in the existing import report', async () => {
    const { calls, fixture, el } = await render([...READ, 'newsletter.import']);
    await press(fixture, find(el, '.subscriber-actions'), 'Import');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    expect(dialog.textContent).toContain(
      'name, locale, list, consented_at, source and evidence are optional',
    );
    expect(dialog.textContent).toContain('Omitted or empty names stay blank');
    calls.importCsv.mockReturnValueOnce(
      of({
        ...report,
        reasons: { invalid_name: 1 },
        skippedRows: [{ line: 7, reason: 'invalid_name' }],
      }),
    );
    await chooseFile(fixture, dialog);
    await press(fixture, dialog, 'Import');
    expect(dialog.querySelector('bx-table')?.textContent).toContain('Invalid name');
    expect(dialog.querySelector('bx-table')?.textContent).toContain('7');
    expect(dialog.textContent).not.toContain('invalid_name');
  });

  it('keeps a pending import in its dialog with retained CSV and consent until explicit retry', async () => {
    const { calls, fixture, el } = await render([
      ...READ,
      'newsletter.import',
      'newsletter.import.confirmed',
    ]);
    await press(fixture, find(el, '.subscriber-actions'), 'Import');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    await chooseFile(fixture, dialog);
    await setValue(fixture, dialog, 'bx-select select', 'confirmed');
    await setValue(fixture, dialog, 'textarea', 'Consent recorded at the event');
    const pending = new Subject<ImportReport>();
    calls.importCsv.mockReturnValueOnce(pending);
    const submit = await press(fixture, dialog, 'Import');
    expect(submit.getAttribute('aria-busy')).toBe('true');
    pending.error(new ApiError(0, { code: 'mutation_timeout' }));
    await settle(fixture);

    expect(el.querySelector('dialog[open]')).toBe(dialog);
    expect(dialog.textContent).toContain('subscribers.csv');
    expect(find<HTMLSelectElement>(dialog, 'select').value).toBe('confirmed');
    expect(find<HTMLTextAreaElement>(dialog, 'textarea').value).toBe(
      'Consent recorded at the event',
    );
    const recovery = find<HTMLElement>(dialog, 'bx-admin-save-recovery');
    expect(recovery.textContent).toContain('The save outcome is unknown.');
    expect(dialog.querySelectorAll('bx-alert')).toHaveLength(1);
    expect(dialog.querySelector('dl.report')).toBeNull();
    expect(submit.disabled).toBe(false);
    expect(submit.getAttribute('aria-busy')).toBeNull();
    expect(find<HTMLInputElement>(dialog, 'input[type=file]').disabled).toBe(false);
    expect(find<HTMLSelectElement>(dialog, 'select').disabled).toBe(false);
    expect(calls.importCsv).toHaveBeenCalledTimes(1);
    expect(
      [...recovery.querySelectorAll<HTMLButtonElement>('button')].map(button => [
        button.textContent?.trim(),
        button.disabled,
      ]),
    ).toEqual([
      ['Retry save', false],
      ['Reload saved details', false],
    ]);

    await press(fixture, recovery, 'Retry save');
    expect(calls.importCsv).toHaveBeenCalledTimes(2);
    expect(calls.importCsv.mock.calls[1]).toEqual(calls.importCsv.mock.calls[0]);
    expect(calls.importCsv.mock.calls[1]?.[0]).toEqual({
      csv: 'email\na@example.invalid',
      mode: 'confirmed',
      attestation: 'Consent recorded at the event',
    });
    expect(dialog.querySelector('dl.report')).not.toBeNull();
    expect(dialog.textContent).not.toContain('The save outcome is unknown.');
  });

  it('says only how long to wait when an import is limited', async () => {
    const { calls, fixture, el } = await render([...READ, 'newsletter.import']);
    await press(fixture, find(el, '.subscriber-actions'), 'Import');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    await chooseFile(fixture, dialog);
    calls.importCsv.mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));
    await press(fixture, dialog, 'Import');
    await settleAlerts(fixture);
    expect(Array.from(el.querySelectorAll('bx-alert .text'), plainText)).toEqual([
      'Please try again in 2 minutes, 5 seconds.',
    ]);
    expect(dialog.textContent).toContain('subscribers.csv');
  });

  it('takes the unknown outcome of an import away when the next one cannot start', async () => {
    const { calls, fixture, el } = await render([
      ...READ,
      'newsletter.import',
      'newsletter.import.confirmed',
    ]);
    await press(fixture, find(el, '.subscriber-actions'), 'Import');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    await chooseFile(fixture, dialog);
    calls.importCsv.mockReturnValueOnce(
      throwError(() => new ApiError(0, { code: 'mutation_timeout' })),
    );
    await press(fixture, dialog, 'Import');
    expect(dialog.textContent).toContain('The save outcome is unknown.');
    await setValue(fixture, dialog, 'bx-select select', 'confirmed');
    find(dialog, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(fixture);
    expect(dialog.textContent).not.toContain('The save outcome is unknown.');
    expect(dialog.querySelectorAll('bx-alert')).toHaveLength(1);
    expect(calls.importCsv).toHaveBeenCalledTimes(1);
  });

  it('requires proof for a confirmed import and keeps a refused import open', async () => {
    const { calls, fixture, el } = await render([
      ...READ,
      'newsletter.import',
      'newsletter.import.confirmed',
    ]);
    await press(fixture, find(el, '.subscriber-actions'), 'Import');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    await chooseFile(fixture, dialog);
    await setValue(fixture, dialog, 'bx-select select', 'confirmed');
    expect(dialog.querySelector('textarea')?.required).toBe(true);
    await press(fixture, dialog, 'Import');
    expect(dialog.textContent).toContain('A confirmed import needs the attestation.');
    expect(document.activeElement).toBe(dialog.querySelector('textarea'));
    expect(calls.importCsv).not.toHaveBeenCalled();
    await setValue(fixture, dialog, 'textarea', 'Consent recorded at the event');
    calls.importCsv.mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(422, {
            violations: [{ field: 'csv', code: 'email_column_missing' }],
          }),
      ),
    );
    await press(fixture, dialog, 'Import');
    expect(calls.importCsv).toHaveBeenCalledWith({
      csv: 'email\na@example.invalid',
      mode: 'confirmed',
      attestation: 'Consent recorded at the event',
    });
    expect(el.querySelector('dialog[open]')).toBe(dialog);
    expect(dialog.textContent).toContain('no email column');
  });

  it('shows list names read-only and hides Erase and Block without their permissions', async () => {
    const { calls, el } = await render(READ, BASE + '/' + ID, async api => {
      await firstValueFrom(api.setLists(ID, [LIST]));
    });
    expect(calls.list).not.toHaveBeenCalled();
    expect(el.querySelector('.detail-grid')?.textContent).toContain('News');
    expect(el.querySelector('bx-checkbox')).toBeNull();
    expect(el.querySelector('.subscriber-actions')?.textContent).not.toContain('Erase');
    expect(el.querySelector('.subscriber-actions')?.textContent).not.toContain('Block');
  });

  it('explains the withdrawal date and personal re-subscription in all seven languages', async () => {
    const when = '2026-11-20T09:00:00+00:00';
    const { el, fixture, calls } = await render(WRITE, BASE + '/' + ID, async api => {
      const detail = await firstValueFrom(api.get(ID));
      jest.spyOn(api, 'get').mockReturnValue(
        of({
          ...detail,
          subscriber: {
            ...detail.subscriber,
            status: 'unsubscribed',
            unsubscribedAt: when,
          },
        }),
      );
    });
    for (const [locale, words] of [
      ['en', 'Only the person themselves'],
      ['de', 'nur durch die Person selbst'],
      ['pl', 'wyłącznie przez samą osobę'],
      ['fr', 'Seule la personne concernée'],
      ['es', 'Solo la propia persona'],
      ['nl', 'Alleen de persoon zelf'],
      ['it', 'Solo la persona interessata'],
    ] as const) {
      await TestBed.inject(AdminLanguage).choose(locale);
      await settle(fixture);
      const note = el.querySelector('.editor-toolbar + .note')?.textContent;
      expect(note).toContain(words);
      expect(note).toContain(formatTimestamp(when, locale, 'datetime', 'Europe/Berlin'));
      expect(note).toContain('24');
      expect(note).not.toContain('admin.newsletter.');
    }
    expect(calls.add).not.toHaveBeenCalled();
    expect(el.querySelector('.subscriber-actions bx-button[data-variant="primary"]')).toBeNull();
  });

  it('saves lists, requires a block reason and keeps a failed block open before succeeding', async () => {
    const { calls, fixture, el } = await render(WRITE, BASE + '/' + ID);
    find<HTMLInputElement>(el, '.memberships bx-checkbox input').click();
    await press(fixture, el, 'Save lists');
    expect(calls.setLists).toHaveBeenCalledWith(ID, ['018f0000-0000-7000-8000-0000000000a3']);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Lists saved.');
    await press(fixture, find(el, '.subscriber-actions'), 'Block');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    expect(dialog.textContent).toContain('Block ada.lovelace@example.invalid?');
    expect(
      find<HTMLButtonElement>(dialog, 'bx-button[data-variant="danger"] button').disabled,
    ).toBe(true);
    await setValue(fixture, dialog, 'bx-input input', 'Asked by phone');
    calls.block.mockReturnValueOnce(throwError(() => new ApiError(500)));
    await press(fixture, dialog, 'Block subscriber');
    expect(el.querySelector('dialog[open]')).toBe(dialog);
    expect(dialog.querySelector('bx-alert')?.textContent).toContain('The action failed');
    await press(fixture, dialog, 'Cancel');
    expect(el.querySelector('.detail-grid bx-alert')).toBeNull();
    await press(fixture, find(el, '.subscriber-actions'), 'Block');
    await press(fixture, dialog, 'Block subscriber');
    expect(calls.block).toHaveBeenLastCalledWith(ID, 'Asked by phone');
    expect(el.querySelector('dialog[open]')).toBeNull();
    expect(el.querySelector('.subscriber-actions')?.textContent).not.toContain('Block subscriber');
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Subscriber blocked.');
  });

  it('uses a bounded single-line block reason, shows its server error once and clears it on Cancel', async () => {
    const { calls, fixture, el } = await render(WRITE, BASE + '/' + ID);
    await press(fixture, find(el, '.subscriber-actions'), 'Block');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    const input = find<HTMLInputElement>(dialog, 'bx-input input');
    expect(input.type).toBe('text');
    expect(input.maxLength).toBe(250);
    expect(dialog.querySelector('textarea')).toBeNull();
    await setValue(fixture, dialog, 'bx-input input', 'Asked by phone');
    calls.block.mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(422, {
            violations: [{ field: 'reason', code: 'invalid' }],
          }),
      ),
    );
    await press(fixture, dialog, 'Block subscriber');
    expect(dialog.querySelector('.error')?.textContent?.trim()).toBe(
      'Enter a reason on one line, at most 250 characters.',
    );
    expect(dialog.querySelectorAll('.error')).toHaveLength(1);
    expect(dialog.querySelector('bx-alert')).toBeNull();
    expect(document.activeElement).toBe(input);
    await press(fixture, dialog, 'Cancel');
    expect(el.querySelector('dialog[open]')).toBeNull();
    expect(el.querySelector('.detail-grid bx-alert')).toBeNull();
    await press(fixture, find(el, '.subscriber-actions'), 'Block');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(dialog.querySelector('.error')).toBeNull();
  });

  it.each(SUPPORTED_LOCALES)(
    'shows only the specific explanation in single-row trash dialogs (%s)',
    async locale => {
      const { calls, fixture, el, router, api } = await render(
        [...WRITE, 'newsletter.erase'],
        BASE + '/' + ID + '?status=confirmed&other=keep#rows',
        undefined,
        true,
        null,
        undefined,
        locale,
      );
      const texts = TestBed.inject(TranslocoService);
      const address = 'ada.lovelace@example.invalid';
      const actionLabel = (action: string): string => texts.translate('admin.trash.' + action);
      const checkDialog = (action: string, hint: string): HTMLElement => {
        const dialog = find<HTMLElement>(el, 'dialog[open]');
        expect(find(dialog, 'h2').textContent?.trim()).toBe(
          texts.translate('admin.trash.confirm' + action + 'Title', { title: address }),
        );
        expect(find(dialog, '.body').textContent?.trim()).toBe(texts.translate(hint));
        expect(dialog.querySelectorAll('.body p')).toHaveLength(1);
        expect(dialog.querySelector('ul')).toBeNull();
        return dialog;
      };
      await press(fixture, find(el, '.subscriber-actions'), actionLabel('move'));
      let dialog = checkDialog('Move', 'admin.newsletter.trash.moveHint');
      expect(calls.trash).not.toHaveBeenCalled();
      await press(fixture, dialog, actionLabel('move'));
      expect((await firstValueFrom(api.get(ID))).subscriber.status).toBe('trash');
      expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
        texts.translate('admin.trash.moved', { title: address }),
      );
      expect(el.querySelector('.memberships form')).toBeNull();
      expect(el.querySelector('form.memberships')).toBeNull();
      await press(fixture, find(el, '.subscriber-actions'), actionLabel('restore'));
      dialog = checkDialog('Restore', 'admin.newsletter.trash.restoreHint');
      await press(fixture, dialog, actionLabel('restore'));
      expect((await firstValueFrom(api.get(ID))).subscriber.status).toBe('confirmed');
      expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
        texts.translate('admin.trash.restored', { title: address }),
      );
      await press(fixture, find(el, '.subscriber-actions'), actionLabel('move'));
      await press(fixture, find(el, 'dialog[open]'), actionLabel('move'));
      await press(fixture, find(el, '.subscriber-actions'), actionLabel('purge'));
      dialog = checkDialog('Purge', 'admin.newsletter.eraseText');
      await press(fixture, dialog, actionLabel('purge'));
      expect(calls.erase).toHaveBeenCalledWith(ID, { handleForbidden: true });
      expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
        texts.translate('admin.trash.purged', { title: address }),
      );
      expect(router.url).toBe(BASE + '?status=confirmed&other=keep&page=1&size=25#rows');
    },
  );

  it('shows the server trash count, its row menu and a refusal between two valid selected items', async () => {
    const ids = [
      ID,
      '018f0000-0000-7000-8000-000000000002',
      '018f0000-0000-7000-8000-000000000003',
    ];
    const { fixture, el, calls, api, access } = await render(
      [...WRITE, 'newsletter.erase'],
      BASE + '?status=trash',
      async api => {
        for (const id of ids) await firstValueFrom(api.trash(id));
      },
    );
    expect([...el.querySelectorAll('[role="tab"]')].map(tab => tab.textContent?.trim())).toContain(
      'Trash (3)',
    );
    expect(el.querySelector('bx-menu-button')?.textContent).toContain('Restore');
    expect(el.querySelector('bx-menu-button .menu-action.danger')?.textContent).toContain(
      'Delete permanently',
    );
    const toolbar = el.querySelector('.subscriber-actions')?.textContent ?? '';
    for (const label of ['Import', 'Add subscriber', 'Export CSV'])
      expect(toolbar).not.toContain(label);
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    const bar = find(el, 'bx-list-toolbar .bulk');
    const restore = FakeNewsletterSubscribersApi.prototype.restore.bind(api);
    calls.restore.mockImplementationOnce(id => restore(id));
    calls.restore.mockImplementationOnce(() => throwError(() => new ApiError(409)));
    await press(fixture, bar, 'Restore');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    expect(dialog.querySelectorAll('.body li')).toHaveLength(3);
    expect(find(dialog, '.body p').textContent?.trim()).toBe(
      TestBed.inject(TranslocoService).translate('admin.newsletter.trash.restoreHint'),
    );
    await press(fixture, dialog, 'Restore');
    expect(calls.restore.mock.calls.map(call => call[0])).toEqual(ids);
    expect((await firstValueFrom(api.list({ status: 'trash' }))).items.map(row => row.id)).toEqual([
      ids[1],
    ]);
    expect(el.querySelector('bx-list-report')?.textContent).toContain('Version or state conflict');
    expect(el.querySelector('bx-list-report')?.textContent).toContain(
      'jürgen.müller@example.invalid',
    );
    expect(el.querySelector('bx-list-report')?.textContent).toContain('2 restored');
    expect(document.activeElement).toBe(el.querySelector('bx-list-report .details button'));
    access.set(READ);
    await settle(fixture);
    expect(el.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
    expect(el.querySelector('bx-menu-button')).toBeNull();
  });

  it.each(['move', 'purge'] as const)(
    'continues bulk %s after a refused middle item and records every row',
    async action => {
      const ids = [
        ID,
        '018f0000-0000-7000-8000-000000000002',
        '018f0000-0000-7000-8000-000000000003',
      ];
      const { fixture, el, calls, api } = await render(
        [...WRITE, 'newsletter.erase'],
        BASE + (action === 'purge' ? '?status=trash' : ''),
        async api => {
          if (action === 'purge') for (const id of ids) await firstValueFrom(api.trash(id));
        },
      );
      const method = action === 'move' ? calls.trash : calls.erase;
      const apply =
        action === 'move'
          ? FakeNewsletterSubscribersApi.prototype.trash.bind(api)
          : FakeNewsletterSubscribersApi.prototype.erase.bind(api);
      method.mockClear();
      method.mockImplementationOnce(id => apply(id));
      method.mockImplementationOnce(() => throwError(() => new ApiError(409)));
      const table = fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
      table.selectedIdsChange.emit(ids);
      await settle(fixture);
      const label = action === 'move' ? 'Move to trash' : 'Delete permanently';
      await press(fixture, find(el, 'bx-list-toolbar .bulk'), label);
      const dialog = find<HTMLElement>(el, 'dialog[open]');
      expect(dialog.querySelectorAll('.body li')).toHaveLength(3);
      expect(find(dialog, '.body p').textContent?.trim()).toBe(
        TestBed.inject(TranslocoService).translate(
          action === 'move' ? 'admin.newsletter.trash.moveHint' : 'admin.newsletter.eraseText',
        ),
      );
      await press(fixture, dialog, label);
      expect(method.mock.calls.map(call => call[0])).toEqual(ids);
      expect(el.querySelector('bx-list-report')?.textContent).toContain(
        'Version or state conflict',
      );
      const trash = await firstValueFrom(api.list({ status: 'trash' }));
      expect(trash.items.map(row => row.id)).toEqual(
        action === 'move' ? [ids[0], ids[2]] : [ids[1]],
      );
    },
  );

  it.each([404, 500])(
    'guards a failed detail resource (%s) and offers a way back or retry',
    async status => {
      const { fixture, el, router, calls } = await render(
        READ,
        BASE + '/' + ID + '?search=ada&page=1&size=20&view=subscribers#rows',
        api => {
          jest.spyOn(api, 'get').mockReturnValue(throwError(() => new ApiError(status)));
        },
      );
      expect(calls.list).not.toHaveBeenCalled();
      if (status === 404) {
        expect(el.textContent).toContain('This subscriber no longer exists.');
        await press(fixture, el, 'Back to subscribers');
        expect(router.url).toBe(BASE + '?search=ada&page=1&size=20&view=subscribers#rows');
      } else expect(el.querySelector('bx-error-state')?.textContent).toContain('Try again');
    },
  );

  it('keeps the list usable without counts or lists, and offers filtered-empty reset and load retry', async () => {
    const { calls, fixture, el, router } = await render(
      READ,
      BASE + '?search=nobody',
      async (api, lists) => {
        const { counts: _counts, ...page } = await firstValueFrom(api.list({}));
        jest.spyOn(api, 'list').mockReturnValueOnce(of(page as SubscriberPage));
        jest.spyOn(lists, 'overview').mockReturnValue(throwError(() => new ApiError(500)));
      },
    );
    expect(el.querySelector('bx-table')?.textContent).toContain('ada.lovelace@example.invalid');
    await router.navigateByUrl(BASE + '?search=nobody&status=pending');
    await settle(fixture);
    expect(el.textContent).toContain('No subscriber matches');
    // the tabs say what the filters find, the key figures all subscribers
    const numbers = (): readonly string[] => [
      ...Array.from(el.querySelectorAll('.subscriber-list [role="tab"]'), plainText),
      plainText(el.querySelector('bx-admin-kpi-tile .number')),
    ];
    expect(numbers()).toEqual(['Subscribers (0)', 'Trash (0)', '18']);
    await router.navigateByUrl(BASE + '?search=ada');
    await settle(fixture);
    expect(numbers()).toEqual(['Subscribers (4)', 'Trash (0)', '18']);
    await router.navigateByUrl(BASE + '?search=ada&status=blocked');
    await settle(fixture);
    expect(numbers()).toEqual(['Subscribers (0)', 'Trash (0)', '18']);
    await press(fixture, el, 'Clear filters');
    expect(router.url).toBe(BASE + '?page=1&size=25');
    calls.list.mockReturnValueOnce(throwError(() => new ApiError(500)));
    await router.navigateByUrl(BASE + '?search=ada');
    await settle(fixture);
    expect(el.querySelector('bx-error-state')?.textContent).toContain('could not be loaded');
    await press(fixture, el, 'Try again');
    expect(el.querySelector('bx-table')?.textContent).toContain('ada.lovelace@example.invalid');
  });
});
