import { TestBed } from '@angular/core/testing';
import { ApiError, AuthApi } from '@basic/api';
import { FAKE_ADMIN, FAKE_API_OPTIONS, FAKE_PASSWORD, FakeAuthApi } from '@basic/api/fake';
import { AdminLanguage } from '@basic/features/admin-language';
import { firstValueFrom, Subject, throwError } from 'rxjs';

import { SessionBroadcast } from '../../shared/session-broadcast';

import { AdminSession } from './admin-session';

let follow: jest.Mock;
let publish: jest.Mock;
let replaced: () => void;

function session(failWith: number | null = null): AdminSession {
  follow = jest.fn(() => Promise.resolve());
  publish = jest.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthApi, useClass: FakeAuthApi },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith } },
      { provide: AdminLanguage, useValue: { followAccount: follow } },
      {
        provide: SessionBroadcast,
        useValue: {
          publish,
          listen: (listener: () => void): (() => void) => {
            replaced = listener;
            return () => undefined;
          },
        },
      },
    ],
  });

  return TestBed.inject(AdminSession);
}

async function signIn(subject: AdminSession, password = FAKE_PASSWORD): Promise<unknown> {
  const token = await firstValueFrom(TestBed.inject(AuthApi).formToken('login'));

  return subject
    .signIn({ email: FAKE_ADMIN.email, password, hp: '', ...token })
    .catch((error: unknown) => error);
}

afterEach(() => sessionStorage.clear());

describe('AdminSession', () => {
  it('drops a delayed account load when the session was cleared in another tab', async () => {
    const subject = session();
    const delayed = new Subject<typeof FAKE_ADMIN>();
    jest.spyOn(TestBed.inject(AuthApi), 'me').mockReturnValue(delayed);
    const pending = subject.load();
    subject.clear();
    delayed.next(FAKE_ADMIN);
    await expect(pending).resolves.toBeNull();
    expect(subject.me()).toBeNull();
  });

  it('never restores a delayed sign-in after the session generation ended', async () => {
    const subject = session();
    const delayed = new Subject<typeof FAKE_ADMIN>();
    jest.spyOn(TestBed.inject(AuthApi), 'login').mockReturnValue(delayed);
    const pending = subject.signIn({
      email: FAKE_ADMIN.email,
      password: FAKE_PASSWORD,
      hp: '',
      ts0: 1,
      ts: 1,
      nonce: 'synthetic',
      sig: 'signed',
    });
    subject.clear();
    publish.mockClear();
    delayed.next(FAKE_ADMIN);
    await expect(pending).rejects.toEqual(new ApiError(401));
    expect(subject.me()).toBeNull();
    expect(publish).not.toHaveBeenCalled();
  });

  it('knows nobody and allows only what needs no action before it is loaded', () => {
    const subject = session();

    expect(subject.me()).toBeNull();
    expect(subject.can(undefined)).toBe(true);
    expect(subject.can('contact.read')).toBe(false);
  });

  it('leaves nobody signed in when the account cannot be read', async () => {
    const subject = session();

    expect(await subject.load()).toBeNull();
    expect(subject.can('contact.read')).toBe(false);
  });

  it('signs in, allows exactly the actions of the account and speaks its language', async () => {
    const subject = session();

    expect(await signIn(subject)).toEqual(FAKE_ADMIN);
    expect(subject.can('users.read')).toBe(true);
    expect(subject.can('news.publish')).toBe(false);
    expect(follow).toHaveBeenCalledWith(FAKE_ADMIN.locale, false);
    expect(publish).toHaveBeenCalledWith('identity-replaced');
    expect(await subject.load()).toEqual(FAKE_ADMIN);
  });

  it('rejects refused credentials with the API error and nobody signed in', async () => {
    const subject = session();

    expect(await signIn(subject, 'wrong')).toEqual(
      new ApiError(401, { code: 'invalid_credentials' }),
    );
    expect(subject.me()).toBeNull();
    expect(publish).not.toHaveBeenCalled();
  });

  it('drops staff permissions and late replies when another tab replaces it with a customer', async () => {
    const subject = session();
    await signIn(subject);
    publish.mockClear();
    const generation = subject.generation();
    const delayed = new Subject<typeof FAKE_ADMIN>();
    jest.spyOn(TestBed.inject(AuthApi), 'me').mockReturnValue(delayed);
    const pending = subject.load();

    replaced();
    delayed.next(FAKE_ADMIN);

    await expect(pending).resolves.toBeNull();
    expect(subject.me()).toBeNull();
    expect(subject.can('users.read')).toBe(false);
    expect(subject.generation()).toBe(generation + 1);
    expect(publish).not.toHaveBeenCalled();
  });

  it('signs out on the server (POST /api/logout of the contract) and clears the session signal', async () => {
    const subject = session();
    const logout = jest.spyOn(TestBed.inject(AuthApi), 'logout');

    const generation = subject.generation();
    await signIn(subject);
    expect(subject.generation()).toBe(generation + 1);
    await subject.signOut();
    expect(subject.generation()).toBe(generation + 2);

    expect(logout).toHaveBeenCalledTimes(1);
    expect(subject.me()).toBeNull();
    expect(await subject.load()).toBeNull();
  });

  it.each([0, 403, 503])(
    'keeps the account and rejects when the server does not confirm the sign-out (%s)',
    async status => {
      const subject = session();

      await signIn(subject);
      jest
        .spyOn(TestBed.inject(AuthApi), 'logout')
        .mockReturnValue(throwError(() => new ApiError(status)));

      await expect(subject.signOut()).rejects.toEqual(new ApiError(status));
      expect(subject.me()).toEqual(FAKE_ADMIN);
    },
  );

  it('forgets the account when the server has no session any more (401)', async () => {
    const subject = session();

    await signIn(subject);
    jest
      .spyOn(TestBed.inject(AuthApi), 'logout')
      .mockReturnValue(throwError(() => new ApiError(401)));
    await subject.signOut();

    expect(subject.me()).toBeNull();
  });
});
