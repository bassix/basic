import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Table, TIMEZONE_READER } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type CampaignPage, NewsletterCampaignsApi } from '@basic/contexts/newsletter/api';
import { FakeNewsletterCampaignsApi } from '@basic/contexts/newsletter/api/fake';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { firstValueFrom, of, Subject, throwError } from 'rxjs';

import { AdminListPreferences } from '../../../features/admin-layout/admin-list-preferences';
import { contactCampaignListProfile } from '../../../features/admin-layout/admin-list-state';
import { find, frame, settleAlerts } from '../../../testing/dom';

import { AdminNewsletterCampaigns, CAMPAIGN_STATE_TONES } from './newsletter-campaigns';

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  await frame();
  await settleAlerts(fixture);
}

const counters = {
  selected: 10,
  queued: 1,
  sending: 0,
  accepted: 8,
  failed: 0,
  suppressed: 1,
  skipped: 0,
  unknown: 0,
};

const result: CampaignPage = {
  items: [
    {
      id: 'c1',
      name: 'Autumn news',
      status: 'sending',
      version: 4,
      subject: 'Autumn news',
      languages: ['en'],
      scheduledAt: '2026-11-20T09:00:00+01:00',
      startedAt: '2026-11-20T09:00:00+01:00',
      finishedAt: null,
      pausedReason: null,
      createdAt: '2026-11-14T09:00:00+00:00',
      updatedAt: '2026-11-20T09:01:00+01:00',
      expectedRecipients: 10,
      counters,
    },
  ],
  total: 1,
  page: 1,
  pages: 1,
};

@Component({ template: '' })
class CampaignDestination {}

describe('AdminNewsletterCampaigns', () => {
  async function render(
    permissions: readonly string[],
    value: CampaignPage = result,
    failed = false,
    url = '/newsletter/campaigns',
    accountId: string | null = null,
    preference?: number,
  ) {
    const api = {
      list: jest.fn(() => (failed ? throwError(() => new Error('unavailable')) : of(value))),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'newsletter/campaigns',
            component: AdminNewsletterCampaigns,
          },
          {
            path: 'newsletter/campaigns/:id',
            component: CampaignDestination,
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
        { provide: NewsletterCampaignsApi, useValue: api },
        { provide: TIMEZONE_READER, useValue: () => 'Europe/Berlin' },
        {
          provide: AdminSession,
          useValue: {
            can: (a: string) => permissions.includes(a),
            me: () => (accountId ? { id: accountId } : null),
          },
        },
      ],
    });
    await TestBed.inject(AdminLanguage).choose('en');
    if (preference !== undefined)
      TestBed.inject(AdminListPreferences).write(
        accountId,
        'newsletter-campaigns',
        contactCampaignListProfile(25),
        preference,
      );
    const harness = await RouterTestingHarness.create(url);
    const fixture = harness.fixture;
    await settle(fixture);
    return {
      api,
      fixture,
      harness,
      router: TestBed.inject(Router),
      el: fixture.nativeElement as HTMLElement,
    };
  }

  afterEach(() => jest.restoreAllMocks());

  it('restores per-account campaign sizes independently of subscribers and keeps New context', async () => {
    const base = '/newsletter/campaigns';
    const { api, fixture, router, el, harness } = await render(
      ['newsletter.campaigns.write'],
      result,
      false,
      base + '?size=20&other=keep#rows',
      'campaign-account-a',
      50,
    );
    expect(api.list).toHaveBeenLastCalledWith(1, 20);
    const preferences = TestBed.inject(AdminListPreferences);
    const profile = contactCampaignListProfile(25);
    expect(preferences.read('campaign-account-a', 'newsletter-campaigns', profile)).toBe(20);
    expect(preferences.read('campaign-account-b', 'newsletter-campaigns', profile)).toBeUndefined();
    expect(
      preferences.read('campaign-account-a', 'newsletter-subscribers', profile),
    ).toBeUndefined();
    await harness.navigateByUrl(base + '?page=0&size=100#rows');
    await settle(fixture);
    expect(api.list).toHaveBeenLastCalledWith(1, 20);
    expect(router.url).toBe(base + '?page=1&size=20#rows');
    const navigate = jest.spyOn(router, 'navigate');
    const select = find<HTMLSelectElement>(el, 'bx-pagination select');
    select.value = '50';
    select.dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(router.url).toBe(base + '?page=1&size=50#rows');
    expect(preferences.read('campaign-account-a', 'newsletter-campaigns', profile)).toBe(50);
    expect(el.querySelector('bx-table a')?.getAttribute('href')).toContain('size=50');
    find<HTMLButtonElement>(el, 'bx-button.new-campaign button').click();
    await settle(fixture);
    expect(router.url).toBe(base + '/new?page=1&size=50#rows');
    await harness.navigateByUrl(base + '?page=1&size=50#rows');
    await settle(fixture);
    expect(api.list).toHaveBeenLastCalledWith(1, 50);
    TestBed.resetTestingModule();
    const other = await render([], result, false, base, 'campaign-account-b', 20);
    expect(other.api.list).toHaveBeenLastCalledWith(1, 20);
    expect(
      TestBed.inject(AdminListPreferences).read(
        'campaign-account-a',
        'newsletter-campaigns',
        profile,
      ),
    ).toBe(50);
  });

  it('carries a later sized page into New without sending route context to the API', async () => {
    const context = '?page=2&size=20&other=a&other=b#rows';
    const { api, fixture, router, el } = await render(
      ['newsletter.campaigns.write'],
      { ...result, total: 26, pages: 2, page: 2 },
      false,
      '/newsletter/campaigns' + context,
    );
    expect(api.list).toHaveBeenLastCalledWith(2, 20);
    find<HTMLButtonElement>(el, 'bx-button.new-campaign button').click();
    await settle(fixture);
    expect(router.url).toBe('/newsletter/campaigns/new' + context);
  });

  it('uses defaults with unavailable storage or no account and never writes for an anonymous session', async () => {
    const read = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { api, fixture, harness } = await render(
      [],
      result,
      false,
      '/newsletter/campaigns?size=word',
    );
    expect(api.list).toHaveBeenLastCalledWith(1, 25);
    expect(write.mock.calls.filter(([key]) => key.startsWith('bx_admin_list_page_size:'))).toEqual(
      [],
    );
    expect(read.mock.calls.filter(([key]) => key.startsWith('bx_admin_list_page_size:'))).toEqual(
      [],
    );
    await harness.navigateByUrl('/newsletter/campaigns?page=1&size=20');
    await settle(fixture);
    expect(api.list).toHaveBeenLastCalledWith(1, 20);
    expect(write.mock.calls.filter(([key]) => key.startsWith('bx_admin_list_page_size:'))).toEqual(
      [],
    );
    TestBed.resetTestingModule();
    const signedIn = await render([], result, false, '/newsletter/campaigns', 'campaign-account-b');
    expect(signedIn.api.list).toHaveBeenLastCalledWith(1, 25);
    expect(read).toHaveBeenCalled();
    expect(write).toHaveBeenCalledWith(expect.any(String), '25');
  });

  it('recovers only a successful echoed out-of-range page and keeps unavailable and empty footers mounted', async () => {
    const { api, fixture, el, router } = await render([], result);
    const pending = new Subject<CampaignPage>();
    api.list.mockImplementationOnce(() => pending);
    await router.navigateByUrl('/newsletter/campaigns?page=9&size=20&other=keep#rows');
    fixture.detectChanges();
    await frame();
    fixture.detectChanges();
    expect(find<HTMLSelectElement>(el, 'bx-pagination select').disabled).toBe(true);
    expect(el.querySelector('bx-pagination .range')).toBeNull();
    const navigate = jest.spyOn(router, 'navigate');
    api.list.mockImplementationOnce(() => of({ ...result, page: 2, pages: 2, total: 21 }));
    pending.next({ ...result, page: 9, pages: 2, total: 21, items: [] });
    pending.complete();
    await settle(fixture);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ replaceUrl: true }));
    expect(router.url).toBe('/newsletter/campaigns?page=2&size=20&other=keep#rows');
    expect(api.list.mock.calls.slice(-2)).toEqual([
      [9, 20],
      [2, 20],
    ]);
    api.list.mockImplementationOnce(() => throwError(() => new Error('unavailable')));
    await router.navigateByUrl('/newsletter/campaigns?page=9&size=20#rows');
    await settle(fixture);
    expect(router.url).toContain('page=9');
    expect(el.querySelector('bx-pagination .range')).toBeNull();
    api.list.mockImplementation(() => of({ ...result, total: 0, pages: 0, items: [] }));
    api.list.mockImplementationOnce(() =>
      of({ ...result, page: 9, total: 0, pages: 0, items: [] }),
    );
    find<HTMLButtonElement>(el, 'bx-error-state button').click();
    await settle(fixture);
    expect(router.url).toBe('/newsletter/campaigns?page=1&size=20#rows');
    expect(el.querySelector('bx-pagination .range')?.textContent).toContain('0–0');
    expect(el.querySelector('bx-pagination nav')).toBeNull();
  });

  it('lists campaigns with their state and, for an administrator, how far the sending is', async () => {
    const { api, el } = await render(['newsletter.campaigns.read', 'newsletter.campaigns.send']);
    expect(el.querySelector('bx-table input[type="checkbox"]')).toBeNull();
    expect(api.list).toHaveBeenCalledWith(1, 25);
    expect(el.querySelector('tbody th')?.textContent).toContain('Autumn news');
    expect(el.querySelector('tbody bx-badge')?.textContent).toContain('Sending');
    expect(el.textContent).toContain('8 of 10');
  });

  it('shows editorial staff no sending numbers and offers "new" only with the write action', async () => {
    const {
      counters: _counters,
      expectedRecipients: _count,
      ...bare
    } = result.items[0] ?? ({} as never);
    const editorial = await render(['newsletter.campaigns.read', 'newsletter.campaigns.write'], {
      ...result,
      items: [bare],
    });
    expect(editorial.el.textContent).not.toContain('8 of 10');
    expect(editorial.el.querySelector('thead')?.textContent).not.toContain('Sent');
    expect(editorial.el.querySelector('bx-button.new-campaign')?.textContent).toContain(
      'New campaign',
    );
    TestBed.resetTestingModule();
    const reader = await render(['newsletter.campaigns.read']);
    expect(reader.el.querySelector('bx-button.new-campaign')).toBeNull();
  });

  it('maps campaign phases to dates and recipient cells, using words for missing content', async () => {
    const base = result.items[0];
    if (!base) throw new Error('Missing fixture');
    const states = ['draft', 'scheduled', 'sending', 'paused', 'sent', 'cancelled'] as const;
    const { fixture, el } = await render(['newsletter.campaigns.send'], {
      ...result,
      total: 6,
      items: states.map(status => ({
        ...base,
        id: status,
        status,
        subject: '',
        languages: [],
        finishedAt: '2026-11-21T12:00:00Z',
      })),
    });
    const table = fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
    expect(table.cards()).toBe(true);
    expect(table.columns().find(column => column.key === 'date')?.type).toBe('date');
    expect(table.rows().map(row => row['recipients'])).toEqual([
      'Not scheduled',
      '10 expected',
      '8 of 10 sent',
      '8 of 10 sent',
      '8 of 10 sent',
      '8 of 10 sent',
    ]);
    expect(table.rows().map(row => row['datePhase'])).toEqual([
      'Changed',
      'Scheduled for',
      'Started',
      'Started',
      'Sent',
      'Changed',
    ]);
    expect(table.rows()[0]).toMatchObject({
      subject: 'No subject yet',
      languages: 'No text yet',
      href: '/newsletter/campaigns/draft',
    });
    expect(el.querySelector('tbody progress')?.getAttribute('aria-valuetext')).toBe('80%');
    expect(el.querySelector('tbody progress')?.getAttribute('aria-labelledby')).toBeDefined();
  });

  it('keeps the phase and timestamp complete in two-line table and card dates in English and German', async () => {
    const { fixture, el } = await render(['newsletter.campaigns.send']);
    for (const [language, phase, timestamp] of [
      ['en', 'Started', '20/11/2026, 09:00'],
      ['de', 'Gestartet', '20.11.2026, 09:00'],
    ] as const) {
      await TestBed.inject(AdminLanguage).choose(language);
      await settle(fixture);
      expect(el.querySelector('thead th[data-wide]')?.textContent).toContain(
        language === 'en' ? 'Recipients' : 'Empfänger',
      );
      for (const selector of ['tbody td[data-type="date"]', '.cards .fact[data-type="date"] dd']) {
        const cell = el.querySelector(selector);
        expect(cell?.querySelector('.date-phase')?.textContent).toBe(phase);
        expect(cell?.querySelector('time')?.textContent).toBe(timestamp);
        expect(cell?.querySelector('time')?.getAttribute('datetime')).toBe(
          result.items[0]?.startedAt,
        );
        expect(cell?.textContent.replace(/\s+/g, ' ').trim()).toBe(`${phase} ${timestamp}`);
      }
    }
  });

  it('retries a load error and keeps the primary action available in an empty list', async () => {
    const { api, fixture, el } = await render(
      ['newsletter.campaigns.write'],
      { ...result, items: [], total: 0 },
      true,
    );
    expect(el.querySelector('bx-error-state')?.textContent).toContain('could not be loaded');
    api.list.mockImplementation(() => of({ ...result, items: [], total: 0 }));
    const retry = el.querySelector<HTMLButtonElement>('bx-error-state button');
    if (!retry) throw new Error('Missing retry');
    retry.click();
    await settle(fixture);
    expect(el.querySelector('bx-empty-state')?.textContent).toContain('No campaigns yet');
    expect(el.querySelector('bx-button.new-campaign')?.textContent).toContain('New campaign');
  });

  it('provides varied development campaigns across real pages', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const first = await firstValueFrom(api.list(1));
    const second = await firstValueFrom(api.list(2));
    expect(first.total).toBeGreaterThanOrEqual(25);
    expect(first.pages).toBe(2);
    expect(second.page).toBe(2);
    expect(second.items.length).toBeGreaterThan(0);
    expect(new Set(first.items.map(row => row.status)).size).toBe(6);
    expect(first.items.some(row => !row.subject)).toBe(true);
    expect(first.items.some(row => !row.languages.length)).toBe(true);
  });

  it('gives every state a tone', () => {
    expect(
      (['draft', 'scheduled', 'sending', 'paused', 'sent', 'cancelled'] as const).map(
        status => CAMPAIGN_STATE_TONES[status],
      ),
    ).toEqual(['warning', 'info', 'info', 'warning', 'success', 'neutral']);
  });
});
