import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ModuleState } from '../../../api/module-state';
import { HttpOutboxApi, OutboxApi } from '../../email/api/outbox';

import {
  AdminCampaignRecipientsApi,
  CAMPAIGN_RECIPIENT_SESSION,
  type CampaignRecipientPage,
  type CampaignRecipientQuery,
} from './campaign-recipients';
import { HttpNewsletterCampaignsApi, NewsletterCampaignsApi } from './newsletter-campaigns';

const QUERY: CampaignRecipientQuery = {
  entry: 'outbox',
  campaignId: 'a/b',
  page: 3,
  size: 50,
  search: 'reader@example.org',
  sending: 'sent',
  report: 'bounced',
};

describe('AdminCampaignRecipientsApi', () => {
  const permissions = signal([
    'mail.outbox.read',
    'mail.outbox.manage',
    'newsletter.campaigns.send',
    'newsletter.subscribers.read',
  ]);
  const me = signal<{ id: string } | null>({ id: 'one' });
  let api: AdminCampaignRecipientsApi;
  let http: HttpTestingController;
  beforeEach(() => {
    permissions.set([
      'mail.outbox.read',
      'mail.outbox.manage',
      'newsletter.campaigns.send',
      'newsletter.subscribers.read',
    ]);
    me.set({ id: 'one' });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        AdminCampaignRecipientsApi,
        { provide: OutboxApi, useClass: HttpOutboxApi },
        { provide: NewsletterCampaignsApi, useClass: HttpNewsletterCampaignsApi },
        {
          provide: CAMPAIGN_RECIPIENT_SESSION,
          useValue: { me, generation: () => 1, can: (p: string) => permissions().includes(p) },
        },
      ],
    });
    TestBed.inject(ModuleState).adopt(['newsletter']);
    api = TestBed.inject(AdminCampaignRecipientsApi);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());
  it.each(['outbox', 'campaign'] as const)(
    'reads the %s route without caching or changing its address',
    entry => {
      let result: CampaignRecipientPage | undefined;
      const route = entry === 'outbox' ? 'outbox' : 'newsletter/campaigns';
      const url = `/api/admin/${route}/a%2Fb/recipients`;
      for (let read = 0; read < 2; read++) {
        api.list({ ...QUERY, entry }).subscribe(value => {
          result = value;
        });
        const request = http.expectOne(req => req.url === url);
        expect(request.request.params.keys().sort()).toEqual([
          'limit',
          'page',
          'q',
          'report',
          'sending',
        ]);
        expect(request.request.params.get('limit')).toBe('50');
        expect(request.request.params.get('page')).toBe('3');
        expect(request.request.params.get('q')).toBe('reader@example.org');
        expect(request.request.params.get('sending')).toBe('accepted');
        expect(request.request.params.get('report')).toBe('bounced');
        expect(request.request.transferCache).toBe(false);
        request.flush({
          aggregate: { selected: 3, accepted: 0, failed: 3, skipped: 0 },
          total: 1,
          page: 1,
          pages: 1,
          canSearch: true,
          retryAvailable: true,
          items: [
            {
              id: 'ref',
              identity: 'recipient',
              address: 'reader@example.org',
              name: 'Élodie, "Example"',
              subscriberId: 'sub',
              sending: 'accepted',
              acceptedAt: '2026-11-24T12:30:00Z',
              route: 'sink',
              deliveryReport: { kind: 'bounced', at: '2026-11-24T13:00:00Z' },
              attempts: 1,
              reason: null,
            },
          ],
        });
      }
      expect(result?.aggregate).toEqual({ selected: 3, accepted: 0, failed: 3, skipped: 0 });
      expect(result?.items[0]).toMatchObject({
        identity: 'subscriber',
        address: 'reader@example.org',
        name: 'Élodie, "Example"',
        sending: 'sent',
        sink: true,
        report: { kind: 'bounced' },
        href: '/newsletter/subscribers/sub',
      });
    },
  );
  it.each(['outbox', 'campaign'] as const)(
    'discards names without a visible recipient address at the %s door',
    entry => {
      let result: CampaignRecipientPage | undefined;
      api.list({ ...QUERY, entry }).subscribe(value => {
        result = value;
      });
      http
        .expectOne(req => req.url.endsWith('/recipients'))
        .flush({
          total: 3,
          items: [
            { id: 'hidden', identity: 'recipient', name: 'Private canary' },
            {
              id: 'internal',
              identity: 'internal',
              address: 'private@example.org',
              name: 'Private canary',
            },
            {
              id: 'erased',
              identity: 'anonymous',
              address: 'erased@example.org',
              name: 'Private canary',
            },
          ],
        });
      expect(result?.items.map(row => [row.name, row.address])).toEqual([
        [undefined, undefined],
        [undefined, undefined],
        [undefined, undefined],
      ]);
    },
  );
  it.each(['outbox', 'campaign'] as const)(
    'exports the exact applied %s query as a private blob',
    entry => {
      permissions.update(current => [...current, 'newsletter.export']);
      api.exportCsv({ ...QUERY, entry }).subscribe();
      const route = entry === 'outbox' ? 'outbox' : 'newsletter/campaigns';
      const request = http.expectOne(
        req => req.url === `/api/admin/${route}/a%2Fb/recipients/export.csv`,
      );
      expect(request.request.params.toString()).toBe(
        'page=3&limit=50&q=reader@example.org&sending=accepted&report=bounced',
      );
      expect(request.request.responseType).toBe('blob');
      expect(request.request.transferCache).toBe(false);
      request.flush(new Blob(['csv']));
      permissions.update(current => current.filter(p => p !== 'newsletter.subscribers.read'));
      expect(api.access(entry).export).toBe(false);
      api
        .exportCsv({ ...QUERY, entry })
        .subscribe({ error: (error: unknown) => expect(error).toMatchObject({ status: 403 }) });
      http.expectNone(req => req.url.endsWith('export.csv'));
    },
  );
  it('reacts to independent rights, module loss and sign-out; retry posts only the campaign identity', () => {
    permissions.set(['mail.outbox.read', 'mail.outbox.manage']);
    expect(api.access('outbox')).toMatchObject({ read: true, search: true, retry: false });
    expect(api.access('campaign').read).toBe(false);
    permissions.set(['newsletter.campaigns.send']);
    expect(api.access('campaign')).toMatchObject({ read: true, search: false, retry: true });
    api
      .list({ ...QUERY, entry: 'campaign' })
      .subscribe({ error: (error: unknown) => expect(error).toMatchObject({ status: 403 }) });
    http.expectNone(req => req.method === 'GET');
    api.retryCampaign('campaign', 'a/b').subscribe();
    const request = http.expectOne('/api/admin/newsletter/campaigns/a%2Fb/retry');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({});
    request.flush({ restarted: 1, skipped: 0 });
    TestBed.inject(ModuleState).adopt([]);
    expect(api.access('campaign').retry).toBe(false);
    me.set(null);
    expect(api.access('outbox').read).toBe(false);
  });
});
