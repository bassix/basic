import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { ApiClient } from '../../../api/api-client';

import { HttpOutboxApi } from './outbox';

describe('HttpOutboxApi', () => {
  let api: HttpOutboxApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), ApiClient],
    });
    api = TestBed.runInInjectionContext(() => new HttpOutboxApi());
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('requests bounded server filtering and keeps outbox data out of transfer cache', () => {
    api
      .list({
        page: 2,
        limit: 999,
        q: '  Alice  ',
        view: 'problems',
        sending: 'accepted',
        filing: 'failed',
        from: '2026-11-01',
        to: '2026-11-30',
        kind: 'contact-reply',
      })
      .subscribe();
    const request = http.expectOne(req => req.url === '/api/admin/outbox');
    expect(request.request.params.get('view')).toBe('problems');
    expect(request.request.params.get('page')).toBe('2');
    expect(request.request.params.get('limit')).toBe('100');
    expect(request.request.params.get('q')).toBe('Alice');
    expect(request.request.params.get('sending')).toBe('accepted');
    expect(request.request.params.get('filing')).toBe('failed');
    expect(request.request.params.get('from')).toBe('2026-11-01');
    expect(request.request.params.get('to')).toBe('2026-11-30');
    expect(request.request.params.get('kind')).toBe('contact-reply');
    expect(request.request.transferCache).toBe(false);
    request.flush({ items: [], total: 0, page: 2, pages: 0 });
  });

  it.each([
    [1, 1],
    [20, 20],
    [25, 25],
    [50, 50],
    [100, 100],
    [-3, 1],
    [20.8, 20],
  ])('forwards limit %s as bounded integer %s, including badge callers', (limit, effective) => {
    api.list({ limit, page: 3 }).subscribe();
    const request = http.expectOne(req => req.url === '/api/admin/outbox');
    expect(request.request.params.get('limit')).toBe(String(effective));
    expect(request.request.params.get('page')).toBe('3');
    expect(request.request.params.has('size')).toBe(false);
    expect(request.request.transferCache).toBe(false);
    request.flush({ items: [], total: 0, page: 3, pages: 0 });
  });

  it('encodes an ID, requests exact MIME bytes, and resends with the source version', () => {
    let mime: Blob | undefined;
    api.eml('a/b').subscribe(value => (mime = value));
    const download = http.expectOne('/api/admin/outbox/a%2Fb/eml');
    expect(download.request.responseType).toBe('blob');
    expect(download.request.transferCache).toBe(false);
    const bytes = new Blob(['Subject: Test\r\n\r\nbody'], { type: 'message/rfc822' });
    download.flush(bytes);
    expect(mime).toBe(bytes);

    api.resend('a/b', 8).subscribe();
    const resend = http.expectOne('/api/admin/outbox/a%2Fb/resend');
    expect(resend.request.method).toBe('POST');
    expect(resend.request.body).toEqual({ version: 8 });
    resend.flush({ intentId: 'new' });

    api.archiveRetry('a/b').subscribe();
    const archive = http.expectOne('/api/admin/outbox/a%2Fb/archive-retry');
    expect(archive.request.body).toEqual({});
    archive.flush({ archiveId: 'archive', status: 'pending' });
  });
});
