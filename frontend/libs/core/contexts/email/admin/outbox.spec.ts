import { DOCUMENT } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  ApiError,
  ModuleState,
  OutboxApi,
  type OutboxDetail,
  type OutboxPage,
  type OutboxQuery,
} from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { AdminListPreferences, standardListProfile } from '@basic/features/admin-layout';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { type Observable, of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../testing/dialog';
import {
  activeFilters,
  find,
  frame,
  removeFilter,
  settleAlerts,
  tabTo,
} from '../../../testing/dom';

import { AdminOutbox } from './outbox';
import { AdminOutboxDetail } from './outbox-detail';

@Component({
  selector: 'bx-admin-layout',
  imports: [RouterOutlet],
  template: '<h1>Outbox</h1><router-outlet />',
})
class Layout {}
const item: OutboxDetail = {
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'contact-reply',
  createdAt: '2026-11-10T08:00:00+00:00',
  subject: 'Reply to visitor',
  sending: 'accepted',
  route: 'account',
  filing: 'failed',
  sourceType: 'contact',
  sourceId: '22222222-2222-4222-8222-222222222222',
  sourceLinkId: '33333333-3333-4333-8333-333333333333',
  snapshotAvailable: true,
  recipient: 'visitor@example.invalid',
  accountId: 'active',
  messageId: '<a@example.invalid>',
  sourceVersion: 5,
  timeline: [],
};

describe('AdminOutbox', () => {
  beforeAll(polyfillDialog);
  const counts = { all: 41, problems: 7, waiting: 4, sent: 30, copy: 2 };
  const page: OutboxPage = {
    items: [item],
    total: 41,
    page: 1,
    pages: 2,
    counts,
    kinds: ['contact-reply', 'contact-assignment', 'password-reset-requests'],
  };
  async function render(
    manage = true,
    result: Observable<OutboxPage> | ((query: OutboxQuery) => Observable<OutboxPage>) = of(page),
    url = '/email/outbox',
    newsletter = true,
    preference?: number,
    rights: readonly string[] = [],
  ) {
    const list = jest.fn((query: OutboxQuery) =>
      typeof result === 'function' ? result(query) : result,
    );
    const permissions = signal([
      'mail.outbox.read',
      ...(manage ? ['mail.outbox.manage'] : []),
      ...rights,
    ]);
    const get = jest.fn(
      (_id: string): ReturnType<OutboxApi['get']> =>
        of({ ...item, snapshotAvailable: false, size: 4096 }),
    );
    const account = signal('outbox-account');
    const generation = signal(1);
    const archiveRetry = jest.fn((_id: string) => of({ archiveId: _id, status: 'pending' }));
    TestBed.configureTestingModule({
      providers: [
        provideLocationMocks(),
        provideRouter([
          {
            path: '',
            component: Layout,
            children: [
              { path: 'email/outbox', component: AdminOutbox },
              { path: 'email/outbox/:id', component: AdminOutboxDetail },
            ],
          },
        ]),
        {
          provide: AdminSession,
          useValue: {
            can: (permission: string) => permissions().includes(permission),
            generation,
            me: () => ({ id: account() }),
          },
        },
        {
          provide: OutboxApi,
          useValue: {
            list,
            archiveRetry,
            get,
            preview: () =>
              of({
                subject: 'Saved mail',
                html: '<p>Saved</p>',
                text: 'Saved',
                headers: '',
              }),
          },
        },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    TestBed.inject(ModuleState).adopt(newsletter ? ['newsletter'] : []);
    await TestBed.inject(AdminLanguage).choose('en');
    const preferences = TestBed.inject(AdminListPreferences);
    TestBed.inject(DOCUMENT).defaultView?.localStorage.clear();
    const profile = standardListProfile(25);
    preferences.write(account(), 'mail-suppressions', profile, 20);
    if (preference) preferences.write(account(), 'mail-outbox', profile, preference);
    TestBed.inject(Router).setUpLocationChangeListener();
    const harness = await RouterTestingHarness.create(url);
    if (!(result instanceof Subject)) await harness.fixture.whenStable();
    await frame();
    await settleAlerts(harness.fixture);
    return {
      harness,
      root: harness.fixture.nativeElement as HTMLElement,
      list,
      permissions,
      get,
      router: TestBed.inject(Router),
      account,
      preferences,
      archiveRetry,
      generation,
    };
  }
  const flush = async (harness: RouterTestingHarness): Promise<void> => {
    harness.fixture.detectChanges();
    await harness.fixture.whenStable();
    await frame();
    await settleAlerts(harness.fixture);
  };
  const press = async (
    root: HTMLElement,
    harness: RouterTestingHarness,
    selector: string,
  ): Promise<void> => {
    find<HTMLButtonElement>(root, selector).click();
    await flush(harness);
  };
  it('confirms once, freezes non-adjacent rows and queues only still-eligible copies, never the sentinel or aggregate', async () => {
    const items = [
      item,
      { ...item, id: 'sentinel' },
      { ...item, id: 'third', subject: 'Third' },
      {
        ...item,
        id: 'aggregate',
        kind: 'newsletter',
        aggregate: { selected: 3, accepted: 3, failed: 0, skipped: 0 },
      },
    ];
    const { root, harness, get, archiveRetry, list, permissions } = await render(
      true,
      of({ ...page, items }),
    );
    get.mockImplementation(id => of({ ...item, id, filing: id === 'third' ? 'stored' : 'failed' }));
    const boxes = root.querySelectorAll<HTMLInputElement>('tbody input[type=checkbox]');
    for (const index of [0, 2, 3]) {
      boxes[index]?.click();
      await flush(harness);
    }
    await flush(harness);
    expect(root.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
      '3 selected',
    );
    await press(root, harness, 'bx-list-toolbar .action button');
    expect(root.querySelectorAll('dialog[open]')).toHaveLength(1);
    expect(root.querySelector('dialog[open] h2')?.textContent).toContain('3 selected');
    await press(root, harness, 'dialog[open] footer bx-button:first-child button');
    expect(archiveRetry).not.toHaveBeenCalled();
    await press(root, harness, 'bx-list-toolbar .action button');
    const pending = new Subject<{ archiveId: string; status: string }>();
    archiveRetry.mockReturnValueOnce(pending);
    const confirm = find<HTMLButtonElement>(
      root,
      'dialog[open] footer bx-button:last-child button',
    );
    confirm.click();
    confirm.click();
    await frame();
    expect(archiveRetry.mock.calls).toEqual([[item.id, { handleForbidden: true }]]);
    permissions.update(value => [...value]);
    await TestBed.inject(AdminLanguage).choose('fr');
    await TestBed.inject(AdminLanguage).choose('en');
    await flush(harness);
    expect(list).toHaveBeenCalledTimes(1);
    pending.next({ archiveId: item.id, status: 'pending' });
    pending.complete();
    await flush(harness);
    expect(get.mock.calls).toEqual([
      [item.id, { handleForbidden: true }],
      ['third', { handleForbidden: true }],
    ]);
    expect(archiveRetry.mock.calls).toEqual([[item.id, { handleForbidden: true }]]);
    expect(root.querySelector('bx-list-report')?.textContent).toContain('1 queued, 2 skipped.');
    expect(root.querySelector('bx-list-report .lines > p')?.textContent).toBe(
      '1 queued, 2 skipped. Queued Sent copies have not yet been stored.',
    );
    expect(root.querySelector('bx-list-report')?.textContent).toContain('Third');
    expect(root.querySelector('bx-list-toolbar .announcement')?.textContent).toBe(
      '1 queued, 2 skipped.',
    );
    expect(root.querySelector('bx-table input:checked')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('bx-list-report .details button'));
  });
  it('leaves a person who has gone on to a message alone when the selected copies have been queued', async () => {
    const { root, harness, get, archiveRetry } = await render(
      true,
      of({ ...page, items: [item, { ...item, id: 'next' }] }),
    );
    get.mockImplementation(id => of({ ...item, id, filing: 'failed' }));
    const answer = new Subject<{ archiveId: string; status: string }>();
    archiveRetry.mockReturnValueOnce(answer);
    find<HTMLInputElement>(root, 'tbody input[type=checkbox]').click();
    await flush(harness);
    await press(root, harness, 'bx-list-toolbar .action button');
    await press(root, harness, 'dialog[open] footer bx-button:last-child button');
    expect(archiveRetry).toHaveBeenCalledTimes(1);
    const next = find(root, 'tbody tr:last-child a[href]');
    tabTo(next);
    answer.error(new ApiError(409, {}));
    await flush(harness);
    expect(root.querySelector('bx-list-report')).not.toBeNull();
    expect(document.activeElement).toBe(next);
  });
  it.each(['page=2', 'size=20', 'q=copy', 'view=copy', 'kind=contact-reply', 'from=2026-11-01'])(
    'clears the page checkbox and consent for %s',
    async query => {
      const { root, harness } = await render();
      await press(root, harness, 'input[data-select-all]');
      expect(find<HTMLInputElement>(root, 'thead input').checked).toBe(true);
      await press(root, harness, 'bx-list-toolbar .action button');
      await harness.navigateByUrl('/email/outbox?' + query);
      await flush(harness);
      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(root.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
        '0 selected',
      );
    },
  );
  it.each(['account', 'permission', 'session'] as const)(
    'drops protected late outcomes on %s change',
    async change => {
      const { root, harness, get, archiveRetry, account, permissions, generation } = await render();
      get.mockReturnValue(of(item));
      const pending = new Subject<{ archiveId: string; status: string }>();
      archiveRetry.mockReturnValue(pending);
      await press(root, harness, 'input[data-select-all]');
      await press(root, harness, 'bx-list-toolbar .action button');
      find<HTMLButtonElement>(root, 'dialog[open] footer bx-button:last-child button').click();
      await frame();
      if (change === 'account') account.set('other');
      else if (change === 'permission') permissions.set(['mail.outbox.read']);
      else generation.update(value => value + 1);
      pending.next({ archiveId: item.id, status: 'pending' });
      pending.complete();
      await flush(harness);
      expect(root.querySelector('bx-list-report')).toBeNull();
      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(archiveRetry).toHaveBeenCalledTimes(1);
    },
  );
  it('retains a queued copy and stops later reads and mutations after access is refused', async () => {
    const items = [
      item,
      { ...item, id: 'refused' },
      { ...item, id: 'unattempted', subject: 'Unattempted' },
    ];
    const { root, harness, get, archiveRetry, list } = await render(true, of({ ...page, items }));
    get.mockImplementation(id => of({ ...item, id }));
    archiveRetry
      .mockReturnValueOnce(of({ archiveId: item.id, status: 'pending' }))
      .mockReturnValueOnce(throwError(() => new ApiError(403)));
    await press(root, harness, 'input[data-select-all]');
    await press(root, harness, 'bx-list-toolbar .action button');
    await press(root, harness, 'dialog[open] footer bx-button:last-child button');
    expect(archiveRetry.mock.calls).toEqual([
      [item.id, { handleForbidden: true }],
      ['refused', { handleForbidden: true }],
    ]);
    expect(get.mock.calls).toEqual([
      [item.id, { handleForbidden: true }],
      ['refused', { handleForbidden: true }],
    ]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(root.querySelector('bx-list-report')?.textContent).toContain('1 queued, 2 skipped.');
    expect(root.querySelector('bx-list-report')?.textContent).toContain('Unattempted');
    expect(root.querySelector('bx-list-report')?.textContent).toContain('Not attempted.');
  });
  it.each([403, 409, 500])(
    'classifies a retry response %s without claiming storage success',
    async status => {
      const { root, harness, get, archiveRetry } = await render();
      get.mockReturnValue(of(item));
      archiveRetry.mockReturnValue(throwError(() => new ApiError(status)));
      await press(root, harness, 'input[data-select-all]');
      await press(root, harness, 'bx-list-toolbar .action button');
      await press(root, harness, 'dialog[open] footer bx-button:last-child button');
      expect(root.querySelector('bx-list-report')?.textContent).toContain(
        status === 500 ? '1 unknown' : '1 skipped',
      );
      expect(root.querySelector('bx-list-report')?.textContent).toContain(item.subject);
      expect(root.querySelector('bx-list-report')?.textContent).toContain('Nothing changed:');
      expect(root.querySelector('bx-list-report')?.textContent).not.toContain('Queued');
    },
  );
  it('uses server counts, labels every kind, keeps list context and never repeats a missing subject', async () => {
    const { root, list } = await render(
      true,
      of({
        ...page,
        items: [
          {
            ...item,
            subject: null,
            recipient: undefined,
            recipientRole: 'internal',
          },
        ],
      }),
      '/email/outbox?view=sent&kind=contact-reply&page=2',
    );
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ view: 'sent', kind: 'contact-reply', page: 2 }),
    );
    expect([...root.querySelectorAll('[role=tab]')].map(tab => tab.textContent?.trim())).toEqual([
      'All (41)',
      'Problems (7)',
      'Waiting (4)',
      'Sent (30)',
      'Copy not saved (2)',
    ]);
    expect(root.querySelector('th[scope=row] a')?.textContent?.trim()).toBe('Contact reply');
    expect(root.querySelector('th[scope=row] .cell-detail')).toBeNull();
    expect(root.querySelector('th[scope=row] a')?.getAttribute('href')).toContain('view=sent');
    expect(root.textContent).toContain('Internal notification');
    expect(root.textContent).toContain('Copy not saved');
    expect(root.textContent).not.toContain('Accepted by SMTP');
    expect(root.textContent).not.toMatch(/AM|PM/);
    expect(root.querySelectorAll('form')).toHaveLength(1);
    expect(root.querySelectorAll('th[scope=col]')).toHaveLength(5);
    expect(root.querySelectorAll('bx-badge[data-wrap]')).toHaveLength(0);
    expect(root.querySelector('table')?.hasAttribute('data-wrap')).toBe(true);
    expect(root.querySelector('select')?.textContent).toContain('Notice: password reset requested');
    expect(root.querySelector('select')?.textContent).toContain('Assignment notice');
  });
  it('shows the known recipient name as escaped text and opts into striping in both presentations', async () => {
    const { root } = await render(
      true,
      of({ ...page, items: [{ ...item, recipientName: '<b>Visitor</b>' }] }),
    );
    expect(root.querySelector('tbody td[data-type=address]')?.textContent?.trim()).toBe(
      '<b>Visitor</b> <visitor@example.invalid>',
    );
    expect(root.querySelector('td[data-type=address] b')).toBeNull();
    expect(root.querySelector('table')?.hasAttribute('data-striped')).toBe(true);
    expect(root.querySelector('.cards')?.hasAttribute('data-striped')).toBe(true);
  });
  it('carries the same bounded search into the detail link as into the list request', async () => {
    const q = 'x'.repeat(120);
    const { root, list, router } = await render(
      true,
      of(page),
      `/email/outbox?view=sent&q=${q}overflow&page=1&size=20`,
    );
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ q }));
    const href = root.querySelector('th[scope=row] a')?.getAttribute('href');
    expect(router.parseUrl(href ?? '').queryParamMap.get('q')).toBe(q);
  });

  it('reads legacy empty filters and drops them from tab addresses and detail links', async () => {
    const { root, harness, list, router } = await render(
      true,
      of(page),
      '/email/outbox?view=sent&kind=&from=&to=&q=match&page=1&size=20#anchor',
    );
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ view: 'sent', q: 'match' }));
    expect(router.parseUrl(router.url).queryParams).toEqual({
      view: 'sent',
      q: 'match',
      page: '1',
      size: '20',
    });
    root.querySelectorAll<HTMLElement>('[role=tab]')[1]?.click();
    await harness.fixture.whenStable();
    const expected = { view: 'problems', q: 'match', page: '1', size: '20' };
    expect(router.parseUrl(router.url).queryParams).toEqual(expected);
    expect(router.parseUrl(router.url).fragment).toBe('anchor');
    const href = root.querySelector('th[scope=row] a')?.getAttribute('href');
    expect(router.parseUrl(href ?? '').queryParams).toEqual(expected);
  });

  it('opens Problems for the dashboard legacy filter and keeps recipients out of the staff view', async () => {
    const { root, list, harness, router } = await render(
      false,
      of(page),
      '/email/outbox?sending=failed',
    );
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ view: 'problems' }));
    expect(list).toHaveBeenCalledWith(expect.not.objectContaining({ sending: 'failed' }));
    expect(root.querySelector('[role=tab][aria-selected=true]')?.textContent).toContain('Problems');
    expect(root.textContent).toContain('Search subject');
    expect(root.textContent).not.toContain(item.recipient);
    expect(root.querySelectorAll('th[scope=col]')).toHaveLength(3);
    const date = root.querySelector<HTMLInputElement>('bx-date-field input');
    if (!date) throw new Error('date filter missing');
    date.value = '02/11/2026';
    date.dispatchEvent(new Event('input'));
    await harness.fixture.whenStable();
    expect(router.parseUrl(router.url).queryParams).toMatchObject({
      view: 'problems',
      from: '2026-11-02',
      page: '1',
    });
  });
  it('keeps an inactive campaign as text without any link', async () => {
    const { root } = await render(
      true,
      of({
        ...page,
        items: [
          {
            ...item,
            kind: 'newsletter',
            aggregate: {
              failed: 1,
              unknown: 0,
              accepted: 0,
              selected: 1,
              skipped: 0,
            },
          },
        ],
      }),
      '/email/outbox',
      false,
    );
    expect(root.textContent).toContain('Reply to visitor');
    expect(root.querySelector('tbody a')).toBeNull();
  });
  it('shows copy attention only for failed or unknown filing, and preserves the campaign link', async () => {
    const { root } = await render(
      true,
      of({
        ...page,
        items: ['stored', 'skipped', 'pending', 'unavailable', 'storing', 'failed', 'unknown'].map(
          (filing, index) => ({
            ...item,
            id: String(index),
            kind: index === 0 ? 'newsletter' : item.kind,
            filing: filing as OutboxDetail['filing'],
            recipientCount: index === 0 ? 12 : undefined,
            aggregate:
              index === 0 ? { accepted: 10, selected: 12, failed: 1, skipped: 1 } : undefined,
          }),
        ),
      }),
    );
    expect(root.querySelectorAll('tbody td .cell-detail')).toHaveLength(2);
    expect(root.querySelector('td[data-type=address] wbr')).toBeNull();
    expect(root.querySelector('.cards .address-text wbr')).not.toBeNull();
    expect(root.querySelector('td[data-type=address]')?.textContent).toContain('12 recipients');
    // Without an inspector provider the totals and campaign link still work.
    expect(root.querySelector('tbody td[data-type=address] bx-button')).toBeNull();
    expect(root.querySelector('tbody td[data-type=badge] bx-button')).toBeNull();
    expect(root.querySelector('tbody bx-badge')?.textContent).toContain('Partly sent');
    expect(root.querySelector('a[href^="/newsletter/campaigns/0"]')).not.toBeNull();
    expect(root.textContent).toContain('10 of 12 sent, 1 failed, 1 skipped');
    expect(root.querySelectorAll('.cards .cell-detail')).toHaveLength(9);
  });
  it('rejects reversed date edits before requesting and marks reversed URL ranges on the fields', async () => {
    const { root, list, harness } = await render(
      true,
      of(page),
      '/email/outbox?from=2026-11-10&to=2026-11-20',
    );
    const fields = root.querySelectorAll<HTMLInputElement>('bx-date-field input');
    for (const [index, value] of [
      [0, '21/11/2026'],
      [1, '09/11/2026'],
    ] as const) {
      const field = fields[index];
      if (!field) throw new Error('Missing date');
      field.value = value;
      field.dispatchEvent(new Event('input'));
      await harness.fixture.whenStable();
      harness.fixture.detectChanges();
      expect(field.getAttribute('aria-invalid')).toBe('true');
    }
    expect(list).toHaveBeenCalledTimes(1);
    expect(root.querySelector('bx-error-state')).toBeNull();
    await harness.navigateByUrl('/email/outbox?from=2026-11-20&to=2026-11-10');
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
    expect(list).toHaveBeenCalledTimes(1);
    expect(root.querySelector('bx-date-field .error')?.textContent).toContain('start date');
  });
  it('names the filters that are set as chips and removes one without the others', async () => {
    const { root, router, harness } = await render(
      true,
      of(page),
      '/email/outbox?view=problems&q=visitor&from=2026-11-01&to=2026-12-01',
    );
    expect(activeFilters(root)).toEqual({
      chips: [
        'Search recipient or subject: visitor',
        'Sent from: 1 Nov 2026',
        'Sent until: 1 Dec 2026',
      ],
      button: 'Filters (3)',
    });
    removeFilter(root, 'Sent from: 1 Nov 2026');
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
    const { queryParams } = router.parseUrl(router.url);
    expect(queryParams).toMatchObject({ view: 'problems', q: 'visitor', to: '2026-12-01' });
    expect(queryParams).not.toHaveProperty('from');
    removeFilter(root, 'Search recipient or subject: visitor');
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
    expect(find<HTMLInputElement>(root, 'input[type=search]').value).toBe('');
    expect(activeFilters(root).chips).toEqual(['Sent until: 1 Dec 2026']);
  });

  it('submits search once, resets filters with focus and preserves the view in pagination', async () => {
    const { root, router, harness } = await render(
      true,
      of(page),
      '/email/outbox?view=problems&q=visitor&from=2026-11-01',
    );
    const search = root.querySelector<HTMLInputElement>('input[type=search]');
    if (!search) throw new Error('search missing');
    search.value = 'new subject';
    search.dispatchEvent(new Event('input'));
    root
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await harness.fixture.whenStable();
    expect(router.parseUrl(router.url).queryParams).toMatchObject({
      q: 'new subject',
      page: '1',
      view: 'problems',
    });
    expect(root.querySelector('bx-pagination a[href*=page]')?.getAttribute('href')).toContain(
      'view=problems',
    );
    const dates = root.querySelectorAll<HTMLInputElement>('bx-date-field input');
    const until = dates[1];
    if (!until) throw new Error('Missing date');
    until.value = '31/10/2026';
    until.dispatchEvent(new Event('input'));
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
    expect(until.getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector('bx-date-field .error')?.textContent).toContain('start date');
    [...root.querySelectorAll('button')]
      .find(button => button.textContent?.includes('Reset filters'))
      ?.click();
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
    expect(router.parseUrl(router.url).queryParams).toMatchObject({
      view: 'problems',
      page: '1',
      size: '25',
    });
    expect(router.parseUrl(router.url).queryParams).not.toHaveProperty('q');
    expect([...dates].map(date => date.value)).toEqual(['', '']);
    expect(root.querySelector('bx-date-field .error')).toBeNull();
    expect(root.querySelector('bx-date-field [aria-invalid]')).toBeNull();
    expect(search.value).toBe('');
    expect(search.ownerDocument.activeElement).toBe(search);
  });
  it.each([
    ['all', 'No mails yet', 'Every mail this website sends is listed here.'],
    ['problems', 'No problems.', 'Every mail went out.'],
    ['waiting', 'Nothing is waiting.', ''],
    ['sent', 'No mail was sent yet.', ''],
  ])(
    'names an empty %s view with its size choice and zero range',
    async (view, heading, detail) => {
      const { root } = await render(
        true,
        of({
          ...page,
          items: [],
          total: 0,
          pages: 0,
          counts: { all: 0, problems: 0, waiting: 0, sent: 0, copy: 0 },
        }),
        `/email/outbox?view=${view}`,
      );
      expect(root.querySelector('bx-empty-state')?.textContent).toContain(heading);
      expect(root.querySelector('bx-empty-state')?.textContent).toContain(detail);
      expect(root.querySelector('bx-pagination select')).not.toBeNull();
      expect(root.querySelector('bx-pagination .range')?.textContent).toContain('0–0 of 0');
      expect(root.querySelector('bx-pagination a')).toBeNull();
      expect(root.querySelectorAll('[role=tab]')).toHaveLength(4);
      expect(root.textContent).toContain('0 mails');
    },
  );
  it('offers a reset for no match, with a missing-count warning and usable views', async () => {
    const { root } = await render(
      true,
      of({ ...page, items: [], total: 0, pages: 0, counts: undefined }),
      '/email/outbox?q=absent',
    );
    expect(root.querySelector('bx-empty-state')?.textContent).toContain(
      'No mail matches your search or filters.',
    );
    expect(root.querySelector('bx-empty-state button')?.textContent).toContain('Reset filters');
    expect(root.querySelector('bx-alert')?.textContent).toContain(
      'The numbers of the views could not be loaded.',
    );
    expect([...root.querySelectorAll('[role=tab]')].map(tab => tab.textContent?.trim())).toEqual([
      'All',
      'Problems',
      'Waiting',
      'Sent',
    ]);
    expect(root.querySelector('bx-pagination select')).not.toBeNull();
  });
  it('never substitutes zero for loading counts and guards a failed request', async () => {
    const pending = new Subject<OutboxPage>();
    const { root, harness, router, list } = await render(
      true,
      pending,
      '/email/outbox?page=8&size=50',
    );
    expect(root.querySelector('bx-skeleton')).not.toBeNull();
    expect(root.textContent).not.toContain('(0)');
    expect(root.querySelector<HTMLSelectElement>('bx-pagination select')?.disabled).toBe(true);
    expect(root.querySelector('bx-pagination .range')).toBeNull();
    pending.error(new Error('unavailable'));
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
    expect(root.querySelector('bx-error-state')?.textContent).toContain(
      'The outbox could not be loaded.',
    );
    expect(root.querySelector('bx-error-state button')?.textContent).toContain('Try again');
    expect(root.querySelector('input[type=search]')).not.toBeNull();
    expect(root.querySelector('bx-pagination select')).not.toBeNull();
    expect(root.querySelector('bx-pagination .range')).toBeNull();
    expect(root.querySelector('bx-pagination a')).toBeNull();
    expect(router.parseUrl(router.url).queryParams).toEqual({
      page: '8',
      size: '50',
    });
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('resolves URL, account/list preference and default, canonicalizing locally without duplicate requests', async () => {
    const { list, router, harness, account } = await render(
      true,
      of(page),
      '/email/outbox?page=999999&size=bad&recipientPage=4&recipientSize=25&extra=keep#anchor',
      true,
      50,
    );
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 100000, limit: 50 }));
    expect(router.parseUrl(router.url).queryParams).toMatchObject({
      page: '100000',
      size: '50',
      recipientPage: '4',
      recipientSize: '25',
      extra: 'keep',
    });
    expect(router.parseUrl(router.url).fragment).toBe('anchor');
    await harness.navigateByUrl('/email/outbox?size=20&page=2');
    await harness.fixture.whenStable();
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
    account.set('another-account');
    await harness.navigateByUrl('/email/outbox');
    await harness.fixture.whenStable();
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 25 }));
    account.set('outbox-account');
    await harness.navigateByUrl('/email/outbox?extra=back');
    await harness.fixture.whenStable();
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 50 }));
  });

  it.each(['failed', 'unknown'] as const)(
    'keeps sending success, %s filing and campaign counters through size/detail/back/reload',
    async filing => {
      const campaign = {
        ...item,
        id: 'campaign',
        kind: 'newsletter',
        recipientCount: 12,
        aggregate: { selected: 12, accepted: 10, failed: 1, skipped: 1 },
      };
      const { root, harness, router, list, preferences, get } = await render(
        true,
        of({ ...page, items: [{ ...item, filing, size: 4096 }, campaign] }),
        '/email/outbox?view=sent&q=visitor&kind=contact-reply&from=2026-11-01&to=2026-11-30&page=2&size=25&recipientPage=3&extra=keep#anchor',
      );
      get.mockReturnValue(of({ ...item, filing, size: 4096, snapshotAvailable: true }));
      const size = root.querySelector<HTMLSelectElement>('bx-pagination select');
      if (!size) throw new Error('Missing size choice');
      const write = jest.spyOn(preferences, 'write');
      size.value = '50';
      size.dispatchEvent(new Event('change'));
      await harness.fixture.whenStable();
      harness.fixture.detectChanges();
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 1,
          limit: 50,
          view: 'sent',
          q: 'visitor',
        }),
      );
      expect(write).toHaveBeenCalledWith(
        'outbox-account',
        'mail-outbox',
        standardListProfile(25),
        50,
      );
      expect(router.parseUrl(router.url).queryParams).toMatchObject({
        page: '1',
        size: '50',
        recipientPage: '3',
        extra: 'keep',
      });
      const assertRows = (): void => {
        expect(root.querySelectorAll('tbody tr')).toHaveLength(2);
        expect(root.querySelector('tbody tr bx-badge')?.textContent).toBe('Sent');
        expect(root.querySelector('tbody tr td .cell-detail')?.textContent).toContain(
          'Copy not saved',
        );
        expect(
          root.querySelectorAll('tbody th a[href^="/newsletter/campaigns/campaign"]'),
        ).toHaveLength(1);
        expect(root.textContent).toContain('10 of 12 sent, 1 failed, 1 skipped');
        expect(root.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim()).toBe(
          'Sent (30)',
        );
      };
      assertRows();
      const reloadUrl = router.url;
      await harness.navigateByUrl('/email/outbox/reload-placeholder');
      await harness.navigateByUrl(reloadUrl);
      await harness.fixture.whenStable();
      harness.fixture.detectChanges();
      assertRows();
      const next = root.querySelector<HTMLAnchorElement>('bx-pagination a[href*="page=2"]');
      expect(next?.getAttribute('href')).toContain('size=50');
      expect(next?.getAttribute('href')).toContain('#anchor');
      const link = root.querySelector<HTMLAnchorElement>('th[scope=row] a');
      const detailUrl = link?.getAttribute('href');
      if (!detailUrl) throw new Error('Missing mail link');
      await harness.navigateByUrl(detailUrl);
      await harness.fixture.whenStable();
      await frame();
      harness.fixture.detectChanges();
      expect(root.querySelector('bx-badge')?.textContent).toBe('Sent');
      expect(root.textContent).toContain('The copy for the Sent folder was not saved');
      expect(get).toHaveBeenLastCalledWith(item.id);
      const backUrl = root.querySelector('a.back')?.getAttribute('href');
      if (!backUrl) throw new Error('Missing back link');
      expect(router.parseUrl(backUrl).queryParams).toMatchObject({
        view: 'sent',
        q: 'visitor',
        kind: 'contact-reply',
        from: '2026-11-01',
        to: '2026-11-30',
        page: '1',
        size: '50',
        recipientPage: '3',
        extra: 'keep',
      });
      await harness.navigateByUrl(backUrl);
      await harness.fixture.whenStable();
      harness.fixture.detectChanges();
      assertRows();
      root.querySelectorAll<HTMLButtonElement>('button').forEach(button => {
        if (button.textContent?.includes('Reset filters')) button.click();
      });
      await harness.fixture.whenStable();
      expect(router.parseUrl(router.url).queryParams).toMatchObject({
        view: 'sent',
        size: '50',
        page: '1',
        recipientPage: '3',
        extra: 'keep',
      });
      expect(router.parseUrl(router.url).queryParams).not.toHaveProperty('kind');
    },
  );

  it.each([0, 41])(
    'recovers a stale page once for total %s and refetches with the same size/filters',
    async total => {
      const pages = Math.ceil(total / 20);
      const { list, router, root } = await render(
        true,
        query => of({ ...page, items: [], total, pages, page: query.page ?? 1 }),
        '/email/outbox?page=8&size=20&q=match&recipientPage=4#anchor',
      );
      expect(list.mock.calls.map(([query]) => query.page)).toEqual([8, Math.max(1, pages)]);
      expect(router.parseUrl(router.url).queryParams).toMatchObject({
        page: String(Math.max(1, pages)),
        size: '20',
        q: 'match',
        recipientPage: '4',
      });
      expect(router.parseUrl(router.url).fragment).toBe('anchor');
      expect(root.querySelector('bx-pagination select')).not.toBeNull();
      expect(list).toHaveBeenCalledTimes(2);
    },
  );

  it.each([false, true])(
    'coordinates canonicalization, Copy fallback and recovery (missing counts: %s)',
    async missingCounts => {
      const { list, router } = await render(
        true,
        query =>
          of({
            ...page,
            items: [],
            page: query.page ?? 1,
            total: 0,
            pages: 0,
            counts: missingCounts ? undefined : { ...counts, copy: 0 },
          }),
        '/email/outbox?view=copy&page=8&size=bad&recipientPage=4#anchor',
        true,
        50,
      );
      expect(list.mock.calls.map(([query]) => [query.view, query.page, query.limit])).toEqual([
        ['copy', 8, 50],
        ['all', 1, 50],
      ]);
      expect(router.parseUrl(router.url).queryParams).toMatchObject({
        view: 'all',
        page: '1',
        size: '50',
        recipientPage: '4',
      });
      expect(router.parseUrl(router.url).fragment).toBe('anchor');
    },
  );

  it('ignores an obsolete response after navigation and retains the single-page footer', async () => {
    const obsolete = new Subject<OutboxPage>();
    const { harness, router, list, root } = await render(
      true,
      obsolete,
      '/email/outbox?page=8&size=100',
    );
    list.mockReturnValue(of({ ...page, total: 1, pages: 1 }));
    await harness.navigateByUrl('/email/outbox?page=1&size=100');
    await harness.fixture.whenStable();
    obsolete.next({ ...page, items: [], page: 8, total: 0, pages: 0 });
    obsolete.complete();
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
    expect(router.parseUrl(router.url).queryParams).toMatchObject({
      page: '1',
      size: '100',
    });
    expect(list).toHaveBeenCalledTimes(2);
    expect(root.querySelector('bx-pagination select')).not.toBeNull();
    expect(root.querySelector('bx-pagination a')).toBeNull();
    expect(root.querySelector('bx-pagination .range')?.textContent).toContain('1–1 of 1');
  });
});
