import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { MailPreviewsApi } from './mail-previews';

describe('MailPreviewsApi', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }),
  );
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('gets the catalogue and rendered parts without transfer caching', () => {
    const api = TestBed.inject(MailPreviewsApi);
    const http = TestBed.inject(HttpTestingController);
    const catalogue = { templates: ['invitation'], locales: ['de'] };
    const preview = { subject: 'Subject', html: '<html></html>', text: 'Text' };
    const received: unknown[] = [];
    api.list().subscribe(value => received.push(value));
    const list = http.expectOne('/api/admin/mail-previews');
    expect(list.request.method).toBe('GET');
    expect(list.request.transferCache).toBe(false);
    list.flush(catalogue);
    api.get('invitation', 'de').subscribe(value => received.push(value));
    const detail = http.expectOne('/api/admin/mail-previews/invitation/de');
    expect(detail.request.method).toBe('GET');
    expect(detail.request.transferCache).toBe(false);
    detail.flush(preview);
    expect(received).toEqual([catalogue, preview]);
  });
});
