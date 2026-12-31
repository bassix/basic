import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import { FAKE_API_MARKER, FAKE_API_OPTIONS } from '../../../../api/fake/fake-api';
import { AuthApi, type LoginRequest, type SetPasswordRequest } from '../admin/auth';

import {
  FAKE_ADMIN,
  FAKE_COMPROMISED_PASSWORD,
  FAKE_CONTACT,
  FAKE_EXPIRED_LINK,
  FAKE_LIMITED,
  FAKE_PASSWORD,
  FAKE_UNCHECKED_PASSWORD,
  FakeAuthApi,
} from './fake-auth';

function api(failWith: number | null = null): AuthApi {
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthApi, useClass: FakeAuthApi },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith } },
    ],
  });

  return TestBed.inject(AuthApi);
}

async function login(
  subject: AuthApi,
  email: string,
  password = FAKE_PASSWORD,
  hp = '',
): Promise<unknown> {
  const token = await firstValueFrom(subject.formToken('login'));
  const request: LoginRequest = { email, password, hp, ...token };

  return firstValueFrom(subject.login(request)).catch((error: unknown) => error);
}

const TOKEN = { ts0: 1, ts: 1, nonce: '0'.repeat(32), sig: '0'.repeat(64) };
const refusal = (call: Promise<unknown>): Promise<unknown> => call.catch((error: unknown) => error);

afterEach(() => sessionStorage.clear());

describe('FakeAuthApi', () => {
  it('knows nobody before sign-in, like the backend without a session', async () => {
    await expect(firstValueFrom(api().me())).rejects.toEqual(new ApiError(401));
  });

  it('signs in the fake accounts and keeps them over a reload of the tab', async () => {
    const subject = api();

    await expect(login(subject, 'Contact@Example.com')).resolves.toEqual(FAKE_CONTACT);
    await expect(firstValueFrom(subject.me())).resolves.toEqual(FAKE_CONTACT);
    await expect(login(subject, FAKE_ADMIN.email)).resolves.toEqual(FAKE_ADMIN);
  });

  it('refuses a wrong password, an unknown address and a filled honeypot with the same 401', async () => {
    const subject = api();
    const refusal = new ApiError(401, { code: 'invalid_credentials' });

    await expect(login(subject, FAKE_ADMIN.email, 'wrong')).resolves.toEqual(refusal);
    await expect(login(subject, 'nobody@example.com')).resolves.toEqual(refusal);
    await expect(login(subject, FAKE_ADMIN.email, FAKE_PASSWORD, 'bot')).resolves.toEqual(refusal);
  });

  it('answers the limited address with 429 and a wait', async () => {
    const error = (await login(api(), FAKE_LIMITED.email)) as ApiError;

    expect([error.status, error.retryAfter]).toEqual([429, FAKE_LIMITED.retryAfter]);
  });

  it('forgets the account on sign-out', async () => {
    const subject = api();

    await login(subject, FAKE_ADMIN.email);
    await firstValueFrom(subject.logout());

    await expect(firstValueFrom(subject.me())).rejects.toEqual(new ApiError(401));
  });

  it('keeps ts0 when a token is refreshed', async () => {
    const subject = api();
    const previous = {
      ts0: 1_700_000_000,
      ts: 1_700_000_000,
      nonce: 'a'.repeat(32),
      sig: 'b'.repeat(64),
    };

    expect((await firstValueFrom(subject.formToken('login', previous))).ts0).toBe(previous.ts0);
  });

  it('fails with the configured status', async () => {
    const token = { ts0: 1, ts: 1, nonce: 'a'.repeat(32), sig: 'b'.repeat(64) };
    const request = { email: FAKE_ADMIN.email, password: FAKE_PASSWORD, hp: '', ...token };

    await expect(firstValueFrom(api(503).login(request))).rejects.toEqual(new ApiError(503));
  });

  it('carries the marker that the delivery check refuses in a production bundle', () => {
    expect((api() as FakeAuthApi).source).toBe(FAKE_API_MARKER);
  });

  it('answers forgot with nothing for every address', async () => {
    const auth = api();

    await expect(
      firstValueFrom(auth.forgotPassword({ email: 'nobody@example.com', hp: '', ...TOKEN }), {
        defaultValue: 'done',
      }),
    ).resolves.toBeUndefined();
  });

  it('redeems a link with the password rules of the backend and refuses the expired link with 410', async () => {
    const auth = api();
    const redeem = (token: string, password: string): Promise<unknown> => {
      const request: SetPasswordRequest = { token, password, hp: '', ...TOKEN };

      return refusal(firstValueFrom(auth.acceptInvitation(request), { defaultValue: 'done' }));
    };

    expect(
      await refusal(firstValueFrom(auth.checkInvitation('demo'), { defaultValue: 'done' })),
    ).toBeUndefined();
    expect(
      await refusal(
        firstValueFrom(auth.checkInvitation(FAKE_EXPIRED_LINK), { defaultValue: 'done' }),
      ),
    ).toEqual(new ApiError(410, { code: 'link_invalid' }));
    expect(
      await refusal(firstValueFrom(auth.checkPasswordReset('demo'), { defaultValue: 'done' })),
    ).toBeUndefined();
    expect(
      await refusal(
        firstValueFrom(auth.checkPasswordReset(FAKE_EXPIRED_LINK), { defaultValue: 'done' }),
      ),
    ).toEqual(new ApiError(410, { code: 'link_invalid' }));
    expect(await redeem('demo', 'long-enough')).toBeUndefined();
    expect(await redeem(FAKE_EXPIRED_LINK, 'long-enough')).toEqual(
      new ApiError(410, { code: 'link_invalid' }),
    );
    expect(await redeem('demo', 'short')).toEqual(
      new ApiError(422, {
        code: 'validation',
        violations: [{ field: 'password', code: 'too_short' }],
      }),
    );
    expect(await redeem('demo', FAKE_COMPROMISED_PASSWORD)).toEqual(
      new ApiError(422, {
        code: 'validation',
        violations: [{ field: 'password', code: 'compromised' }],
      }),
    );
    expect(await redeem('demo', FAKE_UNCHECKED_PASSWORD)).toEqual(
      new ApiError(422, { code: 'password_check_unavailable' }),
    );
  });
});
