import { DOCUMENT } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { FakeNewsletterSignupProtectionApi } from './fake/fake-newsletter-signup-protection';
import { HttpNewsletterSignupProtectionApi } from './newsletter-signup-protection';

describe('newsletter sign-up protection clients', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        HttpNewsletterSignupProtectionApi,
        FakeNewsletterSignupProtectionApi,
      ],
    }),
  );
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    jest.restoreAllMocks();
    sessionStorage.removeItem('bx-fake-signups');
  });

  it('reads current numbers each time instead of caching the read', async () => {
    const api = TestBed.inject(HttpNewsletterSignupProtectionApi);
    const data = {
      resetsAt: null,
      mails: { used: 0, limit: 100 },
      refused: 0,
      waiting: { rows: 0, limit: 600 },
      publicWaiting: { rows: 0, limit: 300 },
    };
    for (let i = 0; i < 2; i += 1) {
      const result = firstValueFrom(api.get());
      const request = TestBed.inject(HttpTestingController).expectOne(
        '/api/admin/newsletter/signup-protection',
      );
      expect(request.request.method).toBe('GET');
      expect(request.request.transferCache).toBe(false);
      request.flush(data);
      await expect(result).resolves.toEqual(data);
    }
  });

  it.each([
    ['quiet', 12, 0, 0],
    ['busy', 92, 0, 0],
    ['hold', 100, 37, 48],
  ])('provides the %s demo scenario', async (scenario, used, refused, rows) => {
    sessionStorage.setItem('bx-fake-signups', String(scenario));
    const data = await firstValueFrom(TestBed.inject(FakeNewsletterSignupProtectionApi).get());
    expect(data.mails).toEqual({ used, limit: 100 });
    expect([data.refused, data.waiting.rows, data.waiting.limit]).toEqual([refused, rows, 600]);
    expect(Number.isFinite(Date.parse(data.resetsAt ?? ''))).toBe(true);
  });

  it('returns a problem for the error scenario and defaults to quiet when storage is blocked', async () => {
    const api = TestBed.inject(FakeNewsletterSignupProtectionApi);
    sessionStorage.setItem('bx-fake-signups', 'error');
    await expect(firstValueFrom(api.get())).rejects.toMatchObject({ status: 503 });
    const view = TestBed.inject(DOCUMENT).defaultView;
    if (!view) throw new Error('Expected a browser');
    jest.spyOn(view, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('Blocked');
    });
    await expect(firstValueFrom(api.get())).resolves.toMatchObject({
      mails: { used: 12 },
      refused: 0,
    });
  });
});
