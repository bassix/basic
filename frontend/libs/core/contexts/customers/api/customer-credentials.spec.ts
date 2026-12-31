import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { CustomerCredentialsApi } from './customer-credentials';

const GUARD = { hp: '', ts0: 1, ts: 2, nonce: 'n', sig: 's' };
const LINK = { token: 'a'.repeat(43), ...GUARD };
const REDEEM = { ...LINK, password: 'a new password' };
const REQUEST = { email: 'canary@example.invalid', ...GUARD };

describe('customer credentials API', () => {
  it.each([
    [
      '/api/customer/password/forgot',
      (api: CustomerCredentialsApi) => api.forgot(REQUEST),
      REQUEST,
    ],
    ['/api/customer/password/check', (api: CustomerCredentialsApi) => api.checkReset(LINK), LINK],
    ['/api/customer/password/reset', (api: CustomerCredentialsApi) => api.reset(REDEEM), REDEEM],
    [
      '/api/customer/invitation/check',
      (api: CustomerCredentialsApi) => api.checkInvitation(LINK),
      LINK,
    ],
    [
      '/api/customer/invitation/accept',
      (api: CustomerCredentialsApi) => api.acceptInvitation(REDEEM),
      REDEEM,
    ],
  ])('posts to %s and keeps address and token out of the path', async (path, call, body) => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const done = firstValueFrom(call(TestBed.inject(CustomerCredentialsApi)), {
      defaultValue: undefined,
    });
    const request = http.expectOne(path);
    expect([request.request.method, request.request.body]).toEqual(['POST', body]);
    expect(request.request.urlWithParams).toBe(path);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await done;
    http.verify();
  });
});
