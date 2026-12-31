import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { FAKE_ADMIN } from '../../../../api/fake';

import { type AdminMe, AuthApi, canEnterAdmin, HttpAuthApi, isSessionRequest } from './auth';
import { ADMIN_PROFILES } from './users';

const TOKEN = { ts0: 1_700_000_000, ts: 1_700_000_100, nonce: 'a'.repeat(32), sig: 'b'.repeat(64) };

function setup(): { api: AuthApi; http: HttpTestingController } {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: AuthApi, useClass: HttpAuthApi },
    ],
  });

  return { api: TestBed.inject(AuthApi), http: TestBed.inject(HttpTestingController) };
}

describe('HttpAuthApi', () => {
  it('recognizes customer accounts without offering their profile in staff controls', () => {
    const customer = {
      ...FAKE_ADMIN,
      profiles: ['ROLE_CUSTOMER'],
      permissions: ['account.access', 'me.read', 'me.update', 'me.password'],
    } satisfies AdminMe;

    expect(canEnterAdmin(customer)).toBe(false);
    expect(canEnterAdmin({ permissions: [...customer.permissions, 'admin.access'] })).toBe(true);
    expect(ADMIN_PROFILES).toEqual(['ROLE_ADMIN', 'ROLE_EDITORIAL', 'ROLE_CONTACT']);
  });

  it('reads the signed-in account from GET /api/me', async () => {
    const { api, http } = setup();
    const me = firstValueFrom(api.me());
    const request = http.expectOne('/api/me');

    expect(request.request.method).toBe('GET');
    request.flush(FAKE_ADMIN);
    await expect(me).resolves.toEqual(FAKE_ADMIN);
  });

  it('asks for a login token and refreshes it with the old one', () => {
    const { api, http } = setup();

    void firstValueFrom(api.formToken('login', TOKEN));
    const request = http.expectOne(candidate => candidate.url === '/api/forms/token');

    expect(request.request.params.toString()).toBe(
      `form=login&ts0=${TOKEN.ts0}&ts=${TOKEN.ts}&nonce=${TOKEN.nonce}&sig=${TOKEN.sig}`,
    );
  });

  it('signs in with POST /api/login as JSON with the honeypot and the token', async () => {
    const { api, http } = setup();
    const body = { email: 'admin@example.com', password: 'secret-pass', hp: '', ...TOKEN };
    const me = firstValueFrom(api.login(body));
    const request = http.expectOne('/api/login');

    expect([request.request.method, request.request.headers.get('Content-Type')]).toEqual([
      'POST',
      'application/json',
    ]);
    expect(request.request.body).toEqual(body);
    request.flush(FAKE_ADMIN);
    await expect(me).resolves.toEqual(FAKE_ADMIN);
  });

  it('signs out with POST /api/logout', async () => {
    const { api, http } = setup();
    const done = firstValueFrom(api.logout(), { defaultValue: undefined });
    const request = http.expectOne('/api/logout');

    expect(request.request.method).toBe('POST');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await expect(done).resolves.toBeNull();
  });

  it('sends checkInvitation as a JSON POST of only the token to /api/invitations/check', async () => {
    const { api, http } = setup();
    const done = firstValueFrom(api.checkInvitation('raw'), { defaultValue: undefined });
    const request = http.expectOne('/api/invitations/check');

    expect([request.request.method, request.request.body]).toEqual(['POST', { token: 'raw' }]);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await expect(done).resolves.toBeNull();
  });

  it('sends checkPasswordReset as a JSON POST of only the token to /api/password/check', async () => {
    const { api, http } = setup();
    const done = firstValueFrom(api.checkPasswordReset('raw'), { defaultValue: undefined });
    const request = http.expectOne('/api/password/check');

    expect([request.request.method, request.request.body]).toEqual(['POST', { token: 'raw' }]);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await expect(done).resolves.toBeNull();
  });

  it('names the requests whose 401 and 403 belong to their caller', () => {
    expect(
      [
        ['/api/login', 'POST'],
        ['/api/logout', 'POST'],
        ['/api/forms/token', 'GET'],
        ['/api/me', 'GET'],
        ['/api/me', 'PATCH'],
        ['/api/password/forgot', 'POST'],
        ['/api/password/reset', 'POST'],
        ['/api/password/check', 'POST'],
        ['/api/invitations/accept', 'POST'],
        ['/api/invitations/check', 'POST'],
        ['/api/me/change-password', 'POST'],
        ['/api/admin/users', 'GET'],
        ['/api/loginx', 'POST'],
      ].map(([url = '', method = '']) => isSessionRequest(url, method)),
    ).toEqual([true, true, true, true, false, true, true, true, true, true, false, false, false]);
  });

  it.each([
    ['forgotPassword', '/api/password/forgot', { email: 'a@example.com', hp: '', ...TOKEN }],
    [
      'resetPassword',
      '/api/password/reset',
      { token: 'raw', password: 'new-pass-1', hp: '', ...TOKEN },
    ],
    [
      'acceptInvitation',
      '/api/invitations/accept',
      { token: 'raw', password: 'new-pass-1', hp: '', ...TOKEN },
    ],
  ] as const)('sends %s as a JSON POST to %s', async (method, url, body) => {
    const { api, http } = setup();
    const call = api[method] as (request: typeof body) => ReturnType<AuthApi['logout']>;
    const done = firstValueFrom(call.call(api, body), { defaultValue: undefined });
    const request = http.expectOne(url);

    expect([request.request.method, request.request.headers.get('Content-Type')]).toEqual([
      'POST',
      'application/json',
    ]);
    expect(request.request.body).toEqual(body);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await expect(done).resolves.toBeNull();
  });
});
