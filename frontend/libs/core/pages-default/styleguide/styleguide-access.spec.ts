import { RESPONSE_INIT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot } from '@angular/router';
import { ApiError, SessionApi } from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { type Observable, NEVER, delay, firstValueFrom, of, throwError } from 'rxjs';

import { styleguideAccess } from './styleguide-access';

describe('styleguideAccess', () => {
  const ask = (me: Observable<unknown>, response?: ResponseInit): Promise<boolean> => {
    TestBed.configureTestingModule({
      providers: [
        { provide: SessionApi, useValue: { me: () => me } },
        ...(response ? [{ provide: RESPONSE_INIT, useValue: response }] : []),
      ],
    });

    return firstValueFrom(
      TestBed.runInInjectionContext(() =>
        styleguideAccess({}, [], new ActivatedRouteSnapshot()),
      ) as Observable<boolean>,
    );
  };

  // issue 3053: a slow machine is no refusal
  it.each([
    ['401', 401, 404],
    ['403', 403, 404],
    ['no connection', 0, 503],
    ['429', 429, 503],
    ['500', 500, 503],
    ['503', 503, 503],
  ])('stays closed on the server after %s and says why', async (_name, status, answer) => {
    const response: ResponseInit = {};

    expect(
      await ask(
        throwError(() => new ApiError(status)),
        response,
      ),
    ).toBe(false);
    expect(response.status).toBe(answer);
    expect(new Headers(response.headers).get('Cache-Control')).toContain('no-store');
    expect(new Headers(response.headers).get('Vary')).toBe('Cookie');
  });

  it('answers 503 on the server when the session check takes too long', async () => {
    jest.useFakeTimers();
    try {
      const response: ResponseInit = {};
      const asked = ask(NEVER, response);
      await jest.advanceTimersByTimeAsync(4000);

      expect(await asked).toBe(false);
      expect(response.status).toBe(503);
    } finally {
      jest.useRealTimers();
    }
  });

  it('waits in the browser for a slow answer', async () => {
    jest.useFakeTimers();
    try {
      const asked = ask(of(FAKE_ADMIN).pipe(delay(20_000)));
      await jest.advanceTimersByTimeAsync(20_000);

      expect(await asked).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  for (const server of [true, false]) {
    it.each([
      ['anonymous', null, false],
      ['no admin access', { ...FAKE_ADMIN, permissions: ['me.read'] }, false],
      ['unknown permission', { ...FAKE_ADMIN, permissions: ['admin.unknown'] }, false],
      ['admin access', FAKE_ADMIN, true],
    ] as const)(
      `checks %s in ${server ? 'SSR' : 'client'} mode`,
      async (_name, account, allowed) => {
        const response: ResponseInit = {};

        TestBed.configureTestingModule({
          providers: [
            {
              provide: SessionApi,
              useValue: {
                me: () => (account === null ? throwError(() => new ApiError(401)) : of(account)),
              },
            },
            ...(server ? [{ provide: RESPONSE_INIT, useValue: response }] : []),
          ],
        });
        const result = TestBed.runInInjectionContext(() =>
          styleguideAccess({}, [], new ActivatedRouteSnapshot()),
        );

        expect(await firstValueFrom(result as Observable<boolean>)).toBe(allowed);
        if (server) {
          expect(response.status).toBe(allowed ? undefined : 404);
          expect(response.headers).toMatchObject({ 'Cache-Control': 'private, no-store' });
        }
      },
    );
  }
});
