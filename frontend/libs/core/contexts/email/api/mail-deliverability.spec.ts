import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { ApiClient } from '../../../api/api-client';

import { HttpMailDeliverabilityApi } from './mail-deliverability';

describe('HttpMailDeliverabilityApi', () => {
  it('reads live Newsletter settings separately from suppression addresses', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), ApiClient],
    });
    const api = TestBed.runInInjectionContext(() => new HttpMailDeliverabilityApi());
    const http = TestBed.inject(HttpTestingController);
    const received = jest.fn();
    api.newsletterSettings().subscribe(received);
    const request = http.expectOne({
      method: 'GET',
      url: '/api/admin/modules/newsletter/settings',
    });
    expect(request.request.transferCache).toBe(false);
    const state = { blockedReason: 'communication_paused', held: true, hasPublicList: null };
    request.flush(state);
    expect(received).toHaveBeenCalledWith(state);
    http.verify();
  });

  it('forwards explicit paging and default paging without transfer caching, preserving the envelope', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), ApiClient],
    });
    const api = TestBed.runInInjectionContext(() => new HttpMailDeliverabilityApi());
    const http = TestBed.inject(HttpTestingController);
    for (const query of [undefined, { page: 10, size: 20 }]) {
      const body = {
        items: [],
        total: 0,
        page: query?.page ?? 1,
        pages: 0,
        size: query?.size ?? 25,
        newsletterHeld: true,
      };
      const received = jest.fn();
      api.suppressions(query).subscribe(received);
      const request = http.expectOne(req => req.url === '/api/admin/mail/suppressions');
      expect(request.request.params.get('page')).toBe(String(body.page));
      expect(request.request.params.get('size')).toBe(String(body.size));
      expect(request.request.transferCache).toBe(false);
      request.flush(body);
      expect(received).toHaveBeenCalledWith(body);
    }
    http.verify();
  });
});
