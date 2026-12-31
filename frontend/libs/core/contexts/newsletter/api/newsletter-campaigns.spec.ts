import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { ApiError } from '../../../api/api-error';
import { campaignProblemOf } from '../admin/campaign-problems';
import { zonedIso } from '../admin/campaign-time';

import { type CampaignNameVariant, HttpNewsletterCampaignsApi } from './newsletter-campaigns';

describe('HttpNewsletterCampaignsApi scheduling', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), HttpNewsletterCampaignsApi],
    }),
  );
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('reads the bounded campaign inspection without caching or calling legacy failures', () => {
    TestBed.inject(HttpNewsletterCampaignsApi)
      .inspectRecipients({
        entry: 'campaign',
        campaignId: 'a/b',
        page: 9,
        size: 25,
        sending: 'failed',
        report: 'bounced',
        search: 'reader',
      })
      .subscribe();
    const request = TestBed.inject(HttpTestingController).expectOne(
      req => req.url === '/api/admin/newsletter/campaigns/a%2Fb/recipients',
    );
    expect(request.request.params.toString()).toBe(
      'page=9&limit=25&q=reader&sending=failed&report=bounced',
    );
    expect(request.request.transferCache).toBe(false);
    request.flush({ items: [], total: 210, page: 9, pages: 9 });
  });

  it.each<CampaignNameVariant | undefined>(['sample', 'none', undefined])(
    'sends the synthetic selector %s independently of campaign text',
    async nameVariant => {
      const api = TestBed.inject(HttpNewsletterCampaignsApi);
      const version = { subject: 'Hello {{name}},', preheader: '', body: 'Hello {{name|reader}},' };
      const preview = firstValueFrom(api.preview('en', version, nameVariant));
      const request = TestBed.inject(HttpTestingController).expectOne(
        '/api/admin/newsletter/campaigns/preview',
      );
      expect(request.request.body).toEqual({
        locale: 'en',
        ...version,
        nameVariant: nameVariant ?? 'sample',
      });
      const mail = {
        locale: 'en',
        subject: 'Hello,',
        preheader: '',
        html: '<p>Hello reader,</p>',
        text: 'Hello reader,',
      };
      request.flush(mail);
      await expect(preview).resolves.toEqual(mail);
      const test = firstValueFrom(
        api.sendTest('campaign', 'en', ['office@example.invalid'], nameVariant),
      );
      const send = TestBed.inject(HttpTestingController).expectOne(
        '/api/admin/newsletter/campaigns/campaign/test',
      );
      expect(send.request.body).toEqual({
        locale: 'en',
        recipients: ['office@example.invalid'],
        nameVariant: nameVariant ?? 'sample',
      });
      send.flush({ queued: 1 });
      await expect(test).resolves.toEqual({ queued: 1 });
      expect(version.subject).toBe('Hello {{name}},');
    },
  );

  it.each([
    [undefined, 25],
    [5, 5],
    [50, 50],
    [51, 50],
    [2.9, 25],
    [0, 25],
    [-1, 25],
    [Number.NaN, 25],
    [Number.POSITIVE_INFINITY, 25],
  ])('sends the effective campaign display limit for %s', async (limit, effective) => {
    const result = firstValueFrom(TestBed.inject(HttpNewsletterCampaignsApi).list(2, limit));
    const request = TestBed.inject(HttpTestingController).expectOne(
      req => req.url === '/api/admin/newsletter/campaigns',
    );
    expect(request.request.params.keys().sort()).toEqual(['limit', 'page']);
    expect(request.request.params.get('limit')).toBe(String(effective));
    expect(request.request.params.get('page')).toBe('2');
    expect(request.request.transferCache).toBe(false);
    request.flush({ items: [], total: 0, page: 2, pages: 1 });
    await result;
  });

  it('posts the native clock value as ISO with offset and the confirmed count as a number', async () => {
    const api = TestBed.inject(HttpNewsletterCampaignsApi);
    const at = zonedIso('2099-12-01T09:30:25', 'Europe/Berlin');
    if (at === null) throw new Error('The native clock value must be schedulable');
    const result = firstValueFrom(api.schedule('campaign', at, 3));
    const request = TestBed.inject(HttpTestingController).expectOne(
      '/api/admin/newsletter/campaigns/campaign/schedule',
    );
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Content-Type')).toBe('application/json');
    expect(request.request.body).toEqual({
      scheduledAt: '2099-12-01T09:30:25+01:00',
      expectedRecipients: 3,
    });
    request.flush({ status: 'scheduled' });
    await expect(result).resolves.toEqual({ status: 'scheduled' });
  });

  it.each([
    [400, { code: 'invalid_request' }, 'invalidRequest'],
    [
      422,
      { code: 'validation', violations: [{ field: 'scheduledAt', code: 'invalid' }] },
      'invalidTime',
    ],
    [
      422,
      { code: 'validation', violations: [{ field: 'content.de.subject', code: 'required' }] },
      'subjectRequired',
    ],
    [
      422,
      { code: 'validation', violations: [{ field: 'target.lists', code: 'unknown_list' }] },
      'unknownList',
    ],
  ])(
    'preserves a specific scheduling refusal from HTTP %s through the real client',
    async (status, body, key) => {
      const result = firstValueFrom(
        TestBed.inject(HttpNewsletterCampaignsApi).schedule(
          'campaign',
          '2099-12-01T09:30:00+01:00',
          3,
        ),
      ).catch((error: unknown) => error);
      TestBed.inject(HttpTestingController)
        .expectOne('/api/admin/newsletter/campaigns/campaign/schedule')
        .flush(body, { status: Number(status), statusText: 'Refused' });
      const error = await result;
      if (!(error instanceof ApiError)) throw new Error('Expected an API problem');
      expect(campaignProblemOf(error)).toBe(key);
    },
  );
});
