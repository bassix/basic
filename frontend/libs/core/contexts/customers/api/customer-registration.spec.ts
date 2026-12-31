import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { CustomerRegistrationApi } from './customer-registration';

const GUARD = { hp: '', ts0: 1, ts: 2, nonce: 'n', sig: 's' };
const LINK = { token: 'a'.repeat(43), ...GUARD };
const REQUEST = {
  email: 'canary@example.invalid',
  firstName: 'Ada',
  lastName: null,
  locale: 'pl',
  ...GUARD,
} as const;

describe('customer registration API', () => {
  let api: CustomerRegistrationApi;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(CustomerRegistrationApi);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it.each([
    ['/api/customer/register', () => api.register(REQUEST), REQUEST],
    [
      '/api/customer/confirm',
      () => api.confirm({ ...LINK, password: 'a new password', firstName: 'Vera', lastName: null }),
      { ...LINK, password: 'a new password', firstName: 'Vera', lastName: null },
    ],
  ] as const)('posts to %s and keeps the token out of the address', async (path, call, body) => {
    const done = firstValueFrom(call(), { defaultValue: undefined });
    const request = http.expectOne(path);
    expect([request.request.method, request.request.body]).toEqual(['POST', body]);
    expect(request.request.urlWithParams).toBe(path);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await done;
  });

  it('checks a link and answers what the registration says about the person', async () => {
    const details = { firstName: 'Evil', lastName: 'Clown', locale: 'pl' };
    const done = firstValueFrom(api.check(LINK));
    const request = http.expectOne('/api/customer/confirm/check');
    expect([request.request.method, request.request.body]).toEqual(['POST', LINK]);
    request.flush(details);
    expect(await done).toEqual(details);
  });
});
