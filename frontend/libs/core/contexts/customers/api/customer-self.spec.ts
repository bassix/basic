import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { CustomerSelfApi } from './customer-self';

const LINK = { token: 'a'.repeat(43), hp: '', ts0: 1, ts: 2, nonce: 'n', sig: 's' };
const COMMENT = {
  post: 'post',
  locale: 'en',
  message: 'Canary',
  hp: '',
  ts0: 1,
  ts: 2,
  nonce: 'n',
  sig: 's',
};

describe('customer self API', () => {
  let api: CustomerSelfApi;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(CustomerSelfApi);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('reads personal answers past the transfer cache and never asks a staff route', async () => {
    const me = firstValueFrom(api.me());
    const asked = http.expectOne('/api/customer/me');
    expect([asked.request.method, asked.request.transferCache]).toEqual(['GET', false]);
    asked.flush({ id: 'account', email: 'canary@example.invalid', version: 3 });
    await expect(me).resolves.toMatchObject({ version: 3 });

    const devices = firstValueFrom(api.devices(2));
    const listed = http.expectOne(request => request.url === '/api/customer/devices');
    expect([listed.request.params.get('page'), listed.request.transferCache]).toEqual(['2', false]);
    listed.flush({ items: [], total: 0, page: 1, pages: 1 });
    await expect(devices).resolves.toMatchObject({ total: 0 });

    const data = firstValueFrom(api.export());
    const exported = http.expectOne('/api/customer/export');
    expect([exported.request.method, exported.request.transferCache]).toEqual(['GET', false]);
    exported.flush({ email: 'canary@example.invalid' });
    await expect(data).resolves.toEqual({ email: 'canary@example.invalid' });
  });

  it('sends the version with a change and no address', async () => {
    const changed = firstValueFrom(api.change(3, { firstName: 'Ada', phone: null }));
    const request = http.expectOne('/api/customer/me');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ version: 3, firstName: 'Ada', phone: null });
    request.flush({ id: 'account', email: 'canary@example.invalid', version: 4 });
    await expect(changed).resolves.toMatchObject({ version: 4 });
  });

  it.each([
    [
      '/api/customer/change-password',
      () => api.changePassword('old one', 'new one'),
      { currentPassword: 'old one', newPassword: 'new one' },
    ],
    [
      '/api/customer/email',
      () => api.requestEmailChange('new@example.invalid', 'old one'),
      { newEmail: 'new@example.invalid', password: 'old one' },
    ],
    ['/api/customer/email/check', () => api.checkEmailChange(LINK), LINK],
    ['/api/customer/email/confirm', () => api.confirmEmailChange(LINK), LINK],
    ['/api/customer/devices/a%2Fb/end', () => api.endDevice('a/b'), {}],
    ['/api/customer/devices/end-others', () => api.endOtherDevices(), {}],
    ['/api/customer/login/confirm', () => api.confirmPassword('old one'), { password: 'old one' }],
    ['/api/customer/close', () => api.close('old one'), { password: 'old one' }],
    ['/api/customer/comments', () => api.comment(COMMENT), COMMENT],
  ] as const)('posts to %s', async (path, call, body) => {
    const done = firstValueFrom<unknown, undefined>(call(), { defaultValue: undefined });
    const request = http.expectOne(path);
    expect([request.request.method, request.request.body]).toEqual(['POST', body]);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await done;
  });
});
