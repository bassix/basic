import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { HttpNewsletterSubscribersApi, subscriberFilterParams } from './newsletter-subscribers';

const filter = {
  status: 'confirmed',
  locale: 'en',
  source: 'form',
  from: '2026-10-01',
  to: '2026-11-01',
  search: 'reader',
  list: '018f0000-0000-7000-8000-0000000000a1',
};
const displayQuery = {
  ...filter,
  search: ' reader ',
  page: 2,
  size: 5,
  limit: 5,
  view: 'subscribers',
  unrelated: 'discard',
};

describe('HttpNewsletterSubscribersApi', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), HttpNewsletterSubscribersApi],
    }),
  );
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it.each([
    [undefined, 25],
    [5, 5],
    [100, 100],
    [101, 100],
    [2.9, 25],
    [0, 25],
    [-1, 25],
    [Number.NaN, 25],
    [Number.POSITIVE_INFINITY, 25],
  ])('sends the effective display limit for %s', async (limit, effective) => {
    const result = firstValueFrom(
      TestBed.inject(HttpNewsletterSubscribersApi).list({ ...displayQuery, limit }),
    );
    const request = TestBed.inject(HttpTestingController).expectOne(req =>
      req.url.endsWith('/subscribers'),
    );
    expect(request.request.params.keys().sort()).toEqual(
      [...Object.keys(filter), 'page', 'limit'].sort(),
    );
    expect(request.request.params.get('limit')).toBe(String(effective));
    expect(request.request.params.get('page')).toBe('2');
    expect(request.request.transferCache).toBe(false);
    request.flush({ items: [], total: 0, page: 2, pages: 1, counts: {} });
    await result;
  });

  it('exports exactly the seven selection filters without display state', async () => {
    expect(subscriberFilterParams(displayQuery)).toEqual(filter);
    expect(subscriberFilterParams({ status: '', search: '  ' })).toEqual({});
    const result = firstValueFrom(
      TestBed.inject(HttpNewsletterSubscribersApi).exportCsv(displayQuery),
    );
    const request = TestBed.inject(HttpTestingController).expectOne(req =>
      req.url.endsWith('/export.csv'),
    );
    expect(
      Object.fromEntries(
        request.request.params.keys().map(key => [key, request.request.params.get(key)]),
      ),
    ).toEqual(filter);
    expect(request.request.transferCache).toBe(false);
    request.flush(new Blob(['email\r\n'], { type: 'text/csv' }));
    await result;
  });

  it('preserves explicit bulk IDs and serializes all-matching filters independently', async () => {
    const api = TestBed.inject(HttpNewsletterSubscribersApi);
    for (const selection of [
      { ids: ['subscriber'] },
      {
        allMatching: true as const,
        filter: subscriberFilterParams(displayQuery),
      },
    ]) {
      const body = {
        action: 'remove' as const,
        list: filter.list,
        consentConfirmed: false,
        ...selection,
      };
      const result = firstValueFrom(api.bulkLists(body));
      const request = TestBed.inject(HttpTestingController).expectOne(
        '/api/admin/newsletter/subscribers/bulk-lists',
      );
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({
        action: 'remove',
        list: filter.list,
        consentConfirmed: false,
        ...('ids' in selection ? { ids: ['subscriber'] } : { allMatching: true, filter }),
      });
      request.flush({ changed: 1, skipped: 0, unchanged: 0 });
      await result;
    }
  });
});
