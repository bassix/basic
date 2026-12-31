import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import { FAKE_API_MARKER, FAKE_API_OPTIONS } from '../../../../api/fake/fake-api';
import { AuthApi } from '../admin/auth';
import { MeApi } from '../admin/me';

import { FAKE_ADMIN, FAKE_PASSWORD, FakeAuthApi } from './fake-auth';
import { FakeMeApi } from './fake-me';

const TOKEN = { ts0: 1, ts: 1, nonce: '0'.repeat(32), sig: '0'.repeat(64) };

function apis(): { auth: AuthApi; me: MeApi } {
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthApi, useClass: FakeAuthApi },
      { provide: MeApi, useClass: FakeMeApi },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });

  return { auth: TestBed.inject(AuthApi), me: TestBed.inject(MeApi) };
}

const failure = (call: Promise<unknown>): Promise<unknown> => call.catch((error: unknown) => error);

async function signIn(auth: AuthApi): Promise<void> {
  await firstValueFrom(
    auth.login({ email: FAKE_ADMIN.email, password: FAKE_PASSWORD, hp: '', ...TOKEN }),
  );
}

afterEach(() => sessionStorage.clear());

describe('FakeMeApi', () => {
  it('keeps a changed name and language for the session and checks the current password', async () => {
    const { auth, me } = apis();

    expect((me as FakeMeApi).source).toBe(FAKE_API_MARKER);
    await expect(failure(firstValueFrom(me.update({ locale: 'de' })))).resolves.toEqual(
      new ApiError(401),
    );
    await signIn(auth);

    await expect(
      firstValueFrom(me.update({ displayName: '  Ada  ', locale: 'de' })),
    ).resolves.toMatchObject({
      displayName: 'Ada',
      locale: 'de',
    });
    await expect(firstValueFrom(auth.me())).resolves.toMatchObject({
      displayName: 'Ada',
      locale: 'de',
    });
    await expect(
      failure(
        firstValueFrom(me.changePassword({ currentPassword: 'wrong', newPassword: 'long-enough' })),
      ),
    ).resolves.toEqual(
      new ApiError(422, {
        code: 'validation',
        violations: [{ field: 'currentPassword', code: 'invalid' }],
      }),
    );
    await expect(
      firstValueFrom(
        me.changePassword({ currentPassword: FAKE_PASSWORD, newPassword: 'long-enough' }),
        {
          defaultValue: 'done',
        },
      ),
    ).resolves.toBeUndefined();
  });
});
