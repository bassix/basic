import { DOCUMENT, Location } from '@angular/common';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { ApiError } from '@basic/api';
import { Pagination, SearchField, Select, Table, ToastService } from '@basic/components';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { of, throwError, Subject, type Observable } from 'rxjs';

import { TIMEZONE_READER } from '../../../../components/format/timezone';
import { AdminTranslationLoader } from '../../../../features/admin-language/admin-translation-loader';
import { AdminHints } from '../../../../features/admin-layout/admin-hints';
import { AdminListPreferences } from '../../../../features/admin-layout/admin-list-preferences';
import { activeFilters, find, frame, removeFilter } from '../../../../testing/dom';
import { useLanguage } from '../../../../testing/texts';
import {
  CampaignRecipientsApi,
  type CampaignRecipient,
  type CampaignRecipientPage,
  type CampaignRecipientQuery,
} from '../../api/campaign-recipients';

import { CampaignRecipients, CAMPAIGN_RECIPIENTS_STAGE } from './campaign-recipients';

const ROW: CampaignRecipient = {
  id: 'one',
  identity: 'subscriber',
  name: 'Maya Martin',
  address: 'maya.martin@example.org',
  sending: 'sent',
  acceptedAt: '2026-11-24T12:30:00Z',
  report: { kind: 'bounced', at: '2026-11-24T13:00:00Z' },
};
const PAGE: CampaignRecipientPage = { items: [ROW], total: 240, retryAvailable: true };

describe('CampaignRecipients', () => {
  const access = signal({
    sessionKey: 'session-one',
    accountId: 'demo-account',
    read: true,
    search: true,
    subscriberNavigation: true,
    retry: true,
    export: true,
  });
  let fixture: ComponentFixture<CampaignRecipients>;
  let list: jest.Mock<Observable<CampaignRecipientPage>, [CampaignRecipientQuery]>;
  const retry = jest.fn<Observable<{ restarted: number; skipped: number }>, [string, string]>(() =>
    of({ restarted: 0, skipped: 0 }),
  );
  const download = jest.fn<Observable<Blob>, [CampaignRecipientQuery]>(() => of(new Blob(['csv'])));
  const write = jest.fn();
  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const settle = async (): Promise<void> => {
    // Zoneless stability includes scheduled renders and resource updates.
    await fixture.whenStable();
  };
  async function render(
    result: Observable<CampaignRecipientPage> = of(PAGE),
    locale: Locale = 'en',
    opened = true,
  ): Promise<void> {
    access.set({
      sessionKey: 'session-one',
      accountId: 'demo-account',
      read: true,
      search: true,
      subscriberNavigation: true,
      retry: true,
      export: true,
    });
    list = jest.fn<Observable<CampaignRecipientPage>, [CampaignRecipientQuery]>(() => result);
    retry.mockReset().mockReturnValue(of({ restarted: 0, skipped: 0 }));
    write.mockClear();
    download.mockReset().mockReturnValue(of(new Blob(['csv'])));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
        {
          provide: CampaignRecipientsApi,
          useValue: { access, list, retryCampaign: retry, exportCsv: download },
        },
        { provide: CAMPAIGN_RECIPIENTS_STAGE, useValue: true },
        { provide: AdminHints, useValue: { opened: () => false } },
        { provide: AdminListPreferences, useValue: { read: () => 25, write } },
      ],
    });
    await useLanguage(locale);
    fixture = TestBed.createComponent(CampaignRecipients);
    for (const [key, value] of Object.entries({
      entry: 'outbox',
      campaignId: 'campaign-1',
      campaignName: 'Neighbourhood news',
      open: opened,
    }))
      fixture.componentRef.setInput(key, value);
    await settle();
  }
  const footer = (): Pagination =>
    fixture.debugElement.query(By.directive(Pagination)).componentInstance as Pagination;
  const exportButton = (): HTMLButtonElement | null =>
    Array.from(root().querySelectorAll('button')).find(
      button => button.textContent?.trim() === 'Export CSV',
    ) ?? null;
  it('renders stored names and addresses as text and omits an empty name line in rows and cards', async () => {
    const name = '<script>Élodie, "Example"</script>';
    const address = '<b>reader</b>@example.org';
    await render(
      of({
        ...PAGE,
        items: [
          { ...ROW, name, address },
          { ...ROW, id: 'unnamed', name: '', address: 'unnamed@example.org' },
        ],
      }),
    );
    for (const selector of ['tbody tr', '.cards li']) {
      const rows = root().querySelectorAll(selector);
      expect(rows[0]?.querySelector('.name')?.textContent).toBe(name);
      expect(rows[0]?.querySelector('.address')?.textContent).toBe(address);
      expect(rows[0]?.querySelector('script, b')).toBeNull();
      expect(rows[1]?.querySelector('.name')).toBeNull();
      expect(rows[1]?.querySelector('.address')?.textContent).toBe('unnamed@example.org');
    }
  });
  it('exports applied state once, releases its object URL and keeps the dialog on failure', async () => {
    await render();
    const search = fixture.debugElement.query(By.directive(SearchField))
      .componentInstance as SearchField;
    search.submitted.emit('Maya');
    const filters = fixture.debugElement.queryAll(By.directive(Select));
    (filters[0]?.componentInstance as Select).value.set('sent');
    (filters[1]?.componentInstance as Select).value.set('bounced');
    await settle();
    footer().paginationChange.emit({ page: 3, size: 25 });
    await settle();
    search.value.set('unsubmitted draft');
    const view = TestBed.inject(DOCUMENT).defaultView;
    if (!view) throw new Error('Missing test browser');
    view.URL.createObjectURL = jest.fn(() => 'blob:synthetic');
    view.URL.revokeObjectURL = jest.fn();
    const click = jest
      .spyOn(view.HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const pending = new Subject<Blob>();
    download.mockReturnValueOnce(pending);
    exportButton()?.click();
    await settle();
    expect(exportButton()?.disabled).toBe(true);
    exportButton()?.click();
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenLastCalledWith({
      entry: 'outbox',
      campaignId: 'campaign-1',
      page: 3,
      size: 25,
      search: 'Maya',
      sending: 'sent',
      report: 'bounced',
    });
    pending.next(new Blob(['private']));
    pending.complete();
    await settle();
    expect(click).toHaveBeenCalledTimes(1);
    expect(view.URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
    await frame();
    expect(exportButton()?.disabled).toBe(false);
    download.mockReturnValueOnce(throwError(() => new ApiError(403)));
    exportButton()?.click();
    await settle();
    expect(root().textContent).toContain('The download did not work.');
    expect(fixture.componentInstance.open()).toBe(true);
    expect(root().textContent).toContain('maya.martin@example.org');
    click.mockRestore();
  });
  it('cancels a pending download when the dialog component is destroyed', async () => {
    await render();
    const view = TestBed.inject(DOCUMENT).defaultView;
    if (!view) throw new Error('Missing test browser');
    view.URL.createObjectURL = jest.fn(() => 'blob:destroyed');
    const pending = new Subject<Blob>();
    download.mockReturnValueOnce(pending);
    exportButton()?.click();
    await settle();
    fixture.destroy();
    pending.next(new Blob(['private']));
    pending.complete();
    await Promise.resolve();
    expect(view.URL.createObjectURL).not.toHaveBeenCalled();
  });
  it('discards a prepared file after export permission is lost', async () => {
    await render();
    footer().paginationChange.emit({ page: 3, size: 25 });
    await settle();
    const view = TestBed.inject(DOCUMENT).defaultView;
    if (!view) throw new Error('Missing test browser');
    view.URL.createObjectURL = jest.fn(() => 'blob:forbidden');
    const pending = new Subject<Blob>();
    download.mockReturnValueOnce(pending);
    exportButton()?.click();
    await settle();
    access.update(value => ({ ...value, export: false }));
    await settle();
    pending.next(new Blob(['private']));
    pending.complete();
    await settle();
    await frame();
    expect(view.URL.createObjectURL).not.toHaveBeenCalled();
    expect(exportButton()).toBeNull();
    expect(footer().page()).toBe(3);
    expect(root().textContent).toContain('The download did not work.');
    expect(fixture.componentInstance.open()).toBe(true);
  });
  it.each([{ items: [] }, { items: [{ ...ROW, identity: 'anonymous' as const }] }])(
    'disables an ineligible page and hides export without rights (%j)',
    async ({ items }) => {
      await render(of({ ...PAGE, items }));
      expect(exportButton()?.disabled).toBe(true);
      access.update(value => ({ ...value, export: false }));
      await settle();
      expect(exportButton()).toBeNull();
      expect(download).not.toHaveBeenCalled();
    },
  );
  it('keeps sending and report labels/times independent; sink, unknown reports and erased identities stay honest', async () => {
    await render(
      of({
        ...PAGE,
        items: [
          { ...ROW, name: '<b>Visitor</b>' },
          { ...ROW, id: 'sink', report: undefined, sink: true },
          {
            ...ROW,
            id: 'future',
            report: { kind: 'future' },
            reason: 'provider-canary@example.invalid',
          },
          {
            ...ROW,
            id: 'erased',
            identity: 'erased',
            address: 'erased-canary@example.invalid',
            name: 'Private canary',
            sending: 'failed',
            reason: 'smtp_550',
            attempts: 2,
          },
          {
            ...ROW,
            id: 'internal',
            identity: 'internal',
            address: 'internal-canary@example.invalid',
          },
          {
            ...ROW,
            id: 'unknown',
            sending: 'unknown',
            acceptedAt: undefined,
            report: undefined,
            reason: 'claim_expired_twice',
            attempts: 3,
          },
          { ...ROW, id: 'unavailable', unavailable: true, reason: 'smtp_550' },
          {
            ...ROW,
            id: 'anonymous',
            identity: 'anonymous',
            address: 'anonymous-canary@example.invalid',
            name: 'Private canary',
            href: '/newsletter/subscribers/private',
          },
        ],
      }),
    );
    const cells = Array.from(root().querySelectorAll('tbody tr:first-child td'), cell =>
      cell.textContent?.trim(),
    );
    expect(cells.slice(0, 2)).toEqual([
      expect.stringContaining('Sent'),
      expect.stringContaining('Undeliverable'),
    ]);
    expect(root().querySelectorAll('tbody tr:first-child time')).toHaveLength(2);
    expect(root().querySelector('tbody tr:first-child .name')?.textContent).toBe('<b>Visitor</b>');
    expect(root().querySelector('tbody b')).toBeNull();
    expect(root().querySelector('.cards li:first-child .address')?.textContent).toBe(ROW.address);
    expect(root().querySelector('tbody tr:nth-child(2)')?.textContent).toContain('Test mode');
    expect(
      root().querySelector('tbody tr:nth-child(2)')?.querySelectorAll('bx-badge'),
    ).toHaveLength(1);
    expect(root().querySelector('tbody tr:nth-child(3)')?.textContent).toContain(
      'Details are no longer stored.',
    );
    expect(root().querySelector('tbody tr:nth-child(3)')?.textContent).not.toContain('No report');
    expect(root().textContent).toContain('Erased subscriber');
    expect(root().textContent).toContain('Attempts: 2');
    expect(root().textContent).toContain('Internal notification');
    expect(root().textContent).not.toMatch(/canary|Private/);
    expect(root().querySelector('a[href*="private"]')).toBeNull();
    expect(root().querySelector('tbody tr:nth-child(6)')?.textContent).toContain('Not confirmed');
    expect(root().querySelector('tbody tr:nth-child(6) time')).toBeNull();
    expect(root().querySelector('tbody tr:nth-child(6)')?.textContent).toContain('Attempts: 3');
    expect(root().querySelector('tbody tr:nth-child(7) td:last-child')?.textContent?.trim()).toBe(
      'Details are no longer stored.',
    );
  });
  it.each([
    [
      'smtp_550',
      'The receiving mail server refused the mail (code 550).',
      'Check the address of the recipient.',
    ],
    [
      'smtp_421',
      'The mail server did not take the mail for now (code 421).',
      'Send it again later.',
    ],
    [
      'suppressed',
      'Nothing is sent to this address, because it is on the suppression list.',
      'See E-mail, Delivery.',
    ],
    ['provider-canary@example.invalid', 'No further reason was recorded.', null],
  ])(
    'renders canonical reason/advice for %s without recipient actions',
    async (reason, sentence, advice) => {
      await render(of({ ...PAGE, items: [{ ...ROW, sending: 'failed', reason: reason ?? '' }] }));
      for (const cell of root().querySelectorAll('tbody th .address, .cards .address')) {
        expect(cell.textContent).toBe(ROW.address);
        expect(
          Array.from(cell.childNodes)
            .filter(node => node.nodeType === 3)
            .map(node => node.textContent),
        ).toEqual(['maya.', 'martin@', 'example.', 'org']);
        expect(cell.querySelectorAll('wbr')).toHaveLength(4);
      }
      for (const cell of root().querySelectorAll(
        'tbody td:last-child, .cards .fact:last-child dd',
      )) {
        expect(Array.from(cell.querySelectorAll('p'), p => p.textContent)).toEqual(
          advice ? [sentence, advice] : [sentence],
        );
      }
      expect(root().textContent).not.toContain('provider-canary');
      expect(root().querySelectorAll('tbody button, .cards button')).toHaveLength(0);
    },
  );
  it('formats timestamps once for both views and follows language and time-zone changes', async () => {
    const timeZone = signal('Europe/Berlin');
    TestBed.configureTestingModule({
      providers: [{ provide: TIMEZONE_READER, useValue: timeZone }],
    });
    const formatter = jest.spyOn(Intl, 'DateTimeFormat');
    try {
      await render(of({ ...PAGE, items: [ROW, { ...ROW, id: 'two' }] }));
      const times = (): (string | null)[] =>
        Array.from(root().querySelectorAll('time'), time => time.textContent);
      const expectTimes = (accepted: string, report: string): void =>
        expect(times()).toEqual(Array.from({ length: 4 }, () => [accepted, report]).flat());
      expectTimes('24/11/2026, 13:30', '24/11/2026, 14:00');
      expect(formatter).toHaveBeenCalledTimes(2);
      formatter.mockClear();
      fixture.detectChanges();
      expect(formatter).not.toHaveBeenCalled();
      await useLanguage('de');
      await settle();
      expectTimes('24.11.2026, 13:30', '24.11.2026, 14:00');
      timeZone.set('UTC');
      await settle();
      expectTimes('24.11.2026, 12:30', '24.11.2026, 13:00');
      expect(Array.from(root().querySelectorAll('time'), time => time.dateTime)).toEqual(
        Array.from({ length: 4 }, () => [ROW.acceptedAt, ROW.report?.at]).flat(),
      );
    } finally {
      formatter.mockRestore();
    }
  });
  it.each(SUPPORTED_LOCALES)(
    'renders every full status label with wrapping in %s',
    async locale => {
      const sending = ['waiting', 'sending', 'sent', 'failed', 'unknown', 'cancelled'] as const;
      const reports = ['bounced', 'policy', 'delayed'] as const;
      await render(
        of({
          ...PAGE,
          items: [
            ...sending.map(state => ({ ...ROW, id: state, sending: state, report: undefined })),
            { ...ROW, id: 'sink', sink: true, report: undefined },
            ...reports.map(kind => ({ ...ROW, id: kind, report: { kind } })),
          ],
        }),
        locale,
      );
      const text = TestBed.inject(TranslocoService);
      const labels = [...sending, 'sink', ...reports].map(state =>
        text.translate(`mail.state.${state}`),
      );
      const rendered = Array.from(
        root().querySelectorAll('tbody .status-label'),
        label => label.textContent,
      );
      expect(rendered).toEqual([
        ...labels.slice(0, 7),
        ...reports.flatMap(kind => [
          text.translate('mail.state.sent'),
          text.translate(`mail.state.${kind}`),
        ]),
      ]);
      expect(rendered).toContain(
        labels.reduce((longest, label) => (label.length > longest.length ? label : longest)),
      );
      const table = fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
      expect(table.columnSizing()).toBe('content');
      expect(table.columns()).toEqual([
        { key: 'recipient', label: text.translate('mail.recipient'), wide: true },
        { key: 'sending', label: text.translate('mail.sending') },
        { key: 'report', label: text.translate('mail.delivery') },
        { key: 'reason', label: text.translate('mail.campaignRecipients.reason'), wide: true },
      ]);
    },
  );
  it('omits anonymous search from both UI and requests, and clears protected content on lost permission', async () => {
    await render();
    access.update(value => ({ ...value, search: false }));
    await settle();
    expect(root().querySelector('bx-search-field')).toBeNull();
    expect(list.mock.calls.at(-1)?.[0]).not.toHaveProperty('search');
    access.update(value => ({ ...value, read: false }));
    await settle();
    expect(root().textContent).not.toMatch(/Maya|Neighbourhood|240/);
    expect(root().textContent).toContain('You do not have permission');
  });
  it('keeps the campaign door with subscriber read searchable and links the full identity in both views', async () => {
    await render(of({ ...PAGE, items: [{ ...ROW, href: '/newsletter/subscribers/one' }] }));
    fixture.componentRef.setInput('entry', 'campaign');
    await settle();
    expect(list.mock.calls.at(-1)?.[0].entry).toBe('campaign');
    expect(root().querySelector('bx-search-field')).not.toBeNull();
    const links = root().querySelectorAll('tbody th a, .cards .card-title a');
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link.getAttribute('href')).toBe('/newsletter/subscribers/one');
      expect(link.textContent).toContain('Maya Martin');
      expect(link.textContent).toContain(ROW.address);
    }
  });
  it('reaches recipients beyond the 200th with local paging and refreshes the last page', async () => {
    const items = Array.from({ length: 240 }, (_, index) => ({
      ...ROW,
      id: String(index + 1),
      address: `recipient.${index + 1}@example.org`,
    }));
    await render(of({ ...PAGE, items: items.slice(0, 25) }));
    list.mockImplementation(query =>
      of({
        ...PAGE,
        items: items.slice((query.page - 1) * query.size, query.page * query.size),
      }),
    );
    for (const page of [1, 9, 10]) {
      if (page !== 1) {
        footer().paginationChange.emit({ page, size: 25 });
        await settle();
      }
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page, size: 25 }));
      expect(
        Array.from(root().querySelectorAll('tbody .address'), cell => cell.textContent),
      ).toEqual(items.slice((page - 1) * 25, page * 25).map(row => row.address));
      expect(footer().page()).toBe(page);
    }
    expect(list).toHaveBeenCalledTimes(3);
    expect(root().querySelectorAll('tbody tr')).toHaveLength(15);
    list.mockReturnValue(
      of({ ...PAGE, total: 240, items: [{ ...ROW, name: 'Updated recipient' }] }),
    );
    find<HTMLButtonElement>(root(), 'bx-icon-button button').click();
    await settle();
    expect(list).toHaveBeenCalledTimes(4);
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 10, size: 25 }));
    expect(root().querySelector('tbody')?.textContent).toContain('Updated recipient');
    expect(footer().page()).toBe(10);
  });
  it('shows the no-match sentence for an empty filter and restores the results on reset', async () => {
    await render();
    list.mockReturnValue(of({ ...PAGE, total: 0, items: [] }));
    (fixture.debugElement.queryAll(By.directive(Select))[0]?.componentInstance as Select).value.set(
      'failed',
    );
    await settle();
    expect(root().querySelector('bx-empty-state')?.textContent).toContain(
      'No recipients match these filters.',
    );
    expect(activeFilters(root())).toEqual({ chips: ['Sending: Not sent'], button: 'Filters (1)' });
    expect(find(root(), 'bx-empty-state button').textContent?.trim()).toBe('Reset filters');
    list.mockReturnValue(of(PAGE));
    find<HTMLButtonElement>(root(), 'bx-action-bar .reset button').click();
    await settle();
    expect(list.mock.calls.at(-1)?.[0]).toMatchObject({
      page: 1,
      sending: '',
      report: '',
      search: '',
    });
    expect(root().querySelector('tbody')?.textContent).toContain('Maya Martin');
    expect(activeFilters(root())).toEqual({ chips: [], button: 'Filters' });
  });
  it('removes one filter by its chip and keeps the other', async () => {
    await render();
    const [sending, report] = fixture.debugElement.queryAll(By.directive(Select));
    (sending?.componentInstance as Select).value.set('failed');
    (report?.componentInstance as Select).value.set('bounced');
    await settle();
    expect(activeFilters(root()).button).toBe('Filters (2)');
    removeFilter(root(), 'Sending: Not sent');
    await settle();
    expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ page: 1, sending: '', report: 'bounced' });
    expect(activeFilters(root()).chips).toHaveLength(1);
  });
  it.each([403, 422, 429])(
    'renders the %s rejection without rows or a stale footer',
    async status => {
      await render(throwError(() => new ApiError(status, { retryAfter: 60 })));
      const text = TestBed.inject(TranslocoService);
      if (status === 403) {
        expect(root().textContent).toContain(text.translate('mail.campaignRecipients.forbidden'));
        expect(root().textContent).not.toMatch(/Neighbourhood|Maya|240/);
        expect(root().querySelector('bx-pagination')).toBeNull();
      } else {
        expect(root().querySelector('bx-search-field')).not.toBeNull();
        if (status === 422)
          expect(root().textContent).toContain(text.translate('admin.operator.error.too_long'));
        else {
          // Alerts fill their live region on the next animation frame.
          await frame();
          await settle();
          expect(root().querySelector('bx-rate-limit-notice')?.textContent).toContain(
            text.translate('rateLimit.title'),
          );
        }
        expect(root().querySelector('bx-pagination .range')).toBeNull();
        expect(root().querySelector('bx-pagination nav')).toBeNull();
      }
      expect(root().querySelector('bx-table')).toBeNull();
    },
  );
  it('hides raw error text, retries safely and keeps the empty-state wording', async () => {
    await render(throwError(() => new Error('private-error-canary@example.invalid')));
    expect(root().textContent).not.toContain('private-error-canary');
    expect(root().querySelector('bx-error-state')?.textContent).toContain(
      'The recipients could not be loaded.',
    );
    list.mockReturnValue(of({ ...PAGE, items: [], total: 0 }));
    find<HTMLButtonElement>(root(), 'bx-error-state button').click();
    await settle();
    expect(root().textContent).toContain('No recipient details are available.');
  });
  it('resets page atomically for filter, explicit search and size, and persists only size', async () => {
    await render();
    footer().paginationChange.emit({ page: 8, size: 25 });
    await settle();
    let before = list.mock.calls.length;
    (fixture.debugElement.queryAll(By.directive(Select))[0]?.componentInstance as Select).value.set(
      'failed',
    );
    await settle();
    expect(
      list.mock.calls.slice(before).map(([query]) => [query.page, query.sending, query.size]),
    ).toEqual([[1, 'failed', 25]]);
    footer().paginationChange.emit({ page: 4, size: 25 });
    await settle();
    before = list.mock.calls.length;
    (fixture.debugElement.queryAll(By.directive(Select))[1]?.componentInstance as Select).value.set(
      'bounced',
    );
    await settle();
    expect(list.mock.calls.slice(before).map(([query]) => [query.page, query.report])).toEqual([
      [1, 'bounced'],
    ]);
    footer().paginationChange.emit({ page: 4, size: 25 });
    await settle();
    before = list.mock.calls.length;
    footer().paginationChange.emit({ page: 4, size: 50 });
    await settle();
    expect(list.mock.calls.slice(before).map(([query]) => [query.page, query.size])).toEqual([
      [1, 50],
    ]);
    const search = fixture.debugElement.query(By.directive(SearchField))
      .componentInstance as SearchField;
    before = list.mock.calls.length;
    search.value.set('Maya');
    await settle();
    expect(list.mock.calls).toHaveLength(before);
    search.submitted.emit('Maya');
    await settle();
    expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ page: 1, size: 50, search: 'Maya' });
    before = list.mock.calls.length;
    for (const value of ['x'.repeat(121), 'hidden\u200baddress', 'line\nfeed']) {
      search.submitted.emit(value);
    }
    await settle();
    expect(list.mock.calls).toHaveLength(before);
    expect(write.mock.calls.at(-1)).toEqual([
      'demo-account',
      'campaign-recipients',
      expect.any(Object),
      50,
    ]);
  });
  it.each(['empty', 'one', 'loading', 'error'] as const)(
    'keeps size visible with truthful %s footer',
    async state => {
      await render(
        state === 'error'
          ? throwError(() => new ApiError(503))
          : of({
              ...PAGE,
              total: state === 'one' ? 1 : 0,
              items: state === 'one' ? [ROW] : [],
              loading: state === 'loading',
            }),
      );
      expect(root().querySelector('bx-pagination bx-select')).not.toBeNull();
      expect(root().querySelector('bx-pagination nav')).toBeNull();
      expect(root().querySelector('bx-pagination .range') !== null).toBe(
        state === 'empty' || state === 'one',
      );
      expect(root().querySelector('.summary bx-admin-hint') !== null).toBe(
        state === 'empty' || state === 'one',
      );
    },
  );
  it('recovers a removed last page once and confirms/retries the entire named campaign without closing inspection', async () => {
    await render();
    list.mockReturnValue(of({ ...PAGE, total: 26 }));
    footer().paginationChange.emit({ page: 10, size: 25 });
    await settle();
    expect(list.mock.calls.slice(-2).map(([query]) => query.page)).toEqual([10, 2]);
    expect(footer().page()).toBe(2);
    const changed = jest.fn();
    retry.mockReturnValue(of({ restarted: 1, skipped: 1 }));
    fixture.componentInstance.changed.subscribe(changed);
    fixture.componentInstance.askRetry();
    await settle();
    expect(root().querySelector('.confirmation')?.textContent).toContain('Neighbourhood news');
    expect(root().querySelector('.confirmation')?.textContent).toContain(
      'Your search, filters and displayed page do not limit the action.',
    );
    const confirm = root().querySelector<HTMLButtonElement>(
      '.confirmation bx-button:last-child button',
    );
    if (!confirm) throw new Error('Missing campaign retry confirmation');
    confirm.click();
    await settle();
    expect(retry).toHaveBeenCalledWith('outbox', 'campaign-1');
    expect(changed).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.open()).toBe(true);
    expect(root().querySelector('.confirmation')).toBeNull();
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Restarted: 1. Skipped: 1.');
  });

  it('stops after one recovery when the refreshed total changes again, with no stale footer', async () => {
    await render();
    list.mockImplementation(query => of({ ...PAGE, total: query.page === 10 ? 26 : 1 }));
    const before = list.mock.calls.length;
    footer().paginationChange.emit({ page: 10, size: 25 });
    await settle();
    expect(list.mock.calls.slice(before).map(([query]) => query.page)).toEqual([10, 2]);
    expect(root().querySelector('bx-error-state')).not.toBeNull();
    expect(root().querySelector('.summary')?.textContent).not.toContain('Page 2 of 1');
    expect(root().querySelector('bx-pagination .range')).toBeNull();
    expect(root().querySelector('bx-pagination nav')).toBeNull();
  });
  it('does not fetch closed or unauthorized and discards superseded requests on every context change', async () => {
    await render(of(PAGE), 'en', false);
    expect(list).not.toHaveBeenCalled();
    expect(fixture.componentInstance.restoreInspection()).toBe(false);
    access.update(value => ({ ...value, read: false }));
    fixture.componentRef.setInput('open', true);
    TestBed.tick();
    await Promise.resolve();
    fixture.detectChanges();
    expect(list).not.toHaveBeenCalled();
    const requests: Subject<CampaignRecipientPage>[] = [];
    list.mockImplementation(() => {
      const request = new Subject<CampaignRecipientPage>();
      requests.push(request);
      return request;
    });
    access.update(value => ({ ...value, read: true }));
    TestBed.tick();
    await Promise.resolve();
    fixture.detectChanges();
    for (const change of [
      () => fixture.componentRef.setInput('campaignId', 'campaign-2'),
      () => fixture.componentRef.setInput('entry', 'campaign'),
      () =>
        access.update(value => ({
          ...value,
          accountId: 'another-account',
          sessionKey: 'session-two',
        })),
      () => footer().paginationChange.emit({ page: 2, size: 25 }),
      () =>
        (
          fixture.debugElement.queryAll(By.directive(Select))[0]?.componentInstance as Select
        ).value.set('failed'),
      () =>
        (
          fixture.debugElement.query(By.directive(SearchField)).componentInstance as SearchField
        ).submitted.emit('reader'),
      () => footer().paginationChange.emit({ page: 4, size: 50 }),
    ]) {
      const old = requests.at(-1);
      change();
      TestBed.tick();
      await Promise.resolve();
      fixture.detectChanges();
      expect(old?.observed).toBe(false);
      old?.next(PAGE);
      expect(root().textContent).not.toContain('Maya');
      expect(root().querySelector('bx-pagination .range')).toBeNull();
    }
    requests.at(-1)?.next({ ...PAGE, items: [{ ...ROW, name: 'Current account' }] });
    TestBed.tick();
    await Promise.resolve();
    fixture.detectChanges();
    expect(root().textContent).toContain('Current account');
    find<HTMLButtonElement>(root(), 'bx-icon-button button').click();
    TestBed.tick();
    await Promise.resolve();
    fixture.detectChanges();
    expect(requests.at(-1)?.observed).toBe(true);
    fixture.componentRef.setInput('open', false);
    TestBed.tick();
    await Promise.resolve();
    fixture.detectChanges();
    expect(requests.at(-1)?.observed).toBe(false);
    expect(root().textContent).not.toContain('Current account');
  });

  it('merges validated return state with Angular history, keeps the URL, rejects another sign-in and clears on Close', async () => {
    const href = '/newsletter/subscribers/one';
    await render(of({ ...PAGE, items: [{ ...ROW, href }] }));
    const location = TestBed.inject(Location);
    const state: Record<string, unknown> = { navigationId: 17, outer: { page: 4 } };
    const path = '/email/outbox?page=4#waiting';
    jest.spyOn(location, 'getState').mockImplementation(() => state);
    jest.spyOn(location, 'path').mockReturnValue(path);
    const replace = jest
      .spyOn(location, 'replaceState')
      .mockImplementation((_path, _query, next) => {
        for (const key of Object.keys(state)) delete state[key];
        Object.assign(state, next);
      });
    expect(fixture.componentInstance.inspectionToRestore()).toBeNull();
    expect(fixture.componentInstance.restoreInspection()).toBe(false);
    const search = fixture.debugElement.query(By.directive(SearchField))
      .componentInstance as SearchField;
    search.submitted.emit('reader');
    await settle();
    footer().paginationChange.emit({ page: 3, size: 50 });
    await settle();
    footer().paginationChange.emit({ page: 3, size: 50 });
    await settle();
    const link = find<HTMLAnchorElement>(root(), 'tbody th a');
    jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(false);
    jest.spyOn(location, 'prepareExternalUrl').mockImplementation(url => '/admin' + url);
    link.setAttribute('href', '/admin' + href);
    link.click();
    expect(replace).toHaveBeenLastCalledWith(
      path,
      '',
      expect.objectContaining({
        navigationId: 17,
        outer: { page: 4 },
        bxCampaignRecipients: {
          entry: 'outbox',
          campaignId: 'campaign-1',
          page: 3,
          size: 50,
          search: 'reader',
          sending: '',
          report: '',
          accountId: 'demo-account',
          sessionKey: 'session-one',
        },
      }),
    );
    expect(JSON.stringify(state)).not.toMatch(/Maya|maya.martin|items|retryAvailable/);
    fixture.componentRef.setInput('open', false);
    await settle();
    expect(fixture.componentInstance.inspectionToRestore()).toEqual({
      entry: 'outbox',
      campaignId: 'campaign-1',
    });
    expect(fixture.componentInstance.restoreInspection()).toBe(true);
    await settle();
    expect(list.mock.calls.at(-1)?.[0]).toMatchObject({ page: 3, size: 50, search: 'reader' });
    access.update(value => ({ ...value, sessionKey: 'new-sign-in' }));
    await settle();
    expect(fixture.componentInstance.restoreInspection()).toBe(false);
    find<HTMLButtonElement>(root(), '.stage-actions bx-button:last-child button').click();
    await settle();
    expect(state).toEqual({ navigationId: 17, outer: { page: 4 } });
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('guards repeat retry submits and preserves inspection and safe feedback on errors', async () => {
    await render();
    const pending = new Subject<{ restarted: number; skipped: number }>();
    retry.mockReturnValue(pending);
    fixture.componentInstance.askRetry();
    await settle();
    const confirm = find<HTMLButtonElement>(root(), '.confirmation bx-button:last-child button');
    confirm.click();
    confirm.click();
    await settle();
    expect(retry.mock.calls).toEqual([['outbox', 'campaign-1']]);
    expect(confirm.disabled).toBe(true);
    pending.error(new ApiError(429, { retryAfter: 90 }));
    await Promise.resolve();
    await settle();
    expect(root().querySelector('.confirmation bx-rate-limit-notice')).not.toBeNull();
    expect(fixture.componentInstance.open()).toBe(true);
    expect(root().querySelector('tbody')?.textContent).toContain('Maya');
    retry.mockReturnValue(throwError(() => new ApiError(503)));
    find<HTMLButtonElement>(root(), '.confirmation bx-button:last-child button').click();
    await Promise.resolve();
    await settle();
    expect(root().querySelector('.confirmation bx-alert')?.textContent).not.toContain('503');
    expect(root().querySelector('.confirmation')).not.toBeNull();
    const changed = jest.fn();
    fixture.componentInstance.changed.subscribe(changed);
    const stale = new Subject<{ restarted: number; skipped: number }>();
    retry.mockReturnValue(stale);
    confirm.click();
    await settle();
    fixture.componentRef.setInput('campaignId', 'other-campaign');
    await settle();
    stale.next({ restarted: 1, skipped: 0 });
    stale.complete();
    await settle();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Restarted: 1. Skipped: 0.');
  });
});
