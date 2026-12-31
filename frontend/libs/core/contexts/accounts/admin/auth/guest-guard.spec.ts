import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { convertToParamMap, provideRouter, Router } from '@angular/router';
import { FAKE_ADMIN } from '@basic/api/fake';
import { AdminLanguage } from '@basic/features/admin-language';

import { AdminSession } from './admin-session';
import { guestOnly } from './guest-guard';

describe('guestOnly', () => {
  const replace = jest.fn();

  async function guard(account: typeof FAKE_ADMIN | null, notice?: string): Promise<unknown> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AdminSession,
          useValue: { me: () => null, load: () => Promise.resolve(account) },
        },
        { provide: AdminLanguage, useValue: { website: () => '/de' } },
        { provide: DOCUMENT, useValue: { defaultView: { location: { replace } } } },
      ],
    });

    return TestBed.runInInjectionContext(() =>
      guestOnly(
        { queryParamMap: convertToParamMap(notice === undefined ? {} : { notice }) } as never,
        {} as never,
      ),
    );
  }

  beforeEach(() => replace.mockReset());

  it.each([undefined, 'emailChanged'])(
    'lets an anonymous visitor sign in (notice: %s)',
    async notice => {
      expect(await guard(null, notice)).toBe(true);
      expect(replace).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, 'emailChanged'])(
    'sends a signed-in administrator to the dashboard (notice: %s)',
    async notice => {
      const result = await guard(FAKE_ADMIN, notice);

      expect(TestBed.inject(Router).serializeUrl(result as never)).toBe('/');
      expect(replace).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, 'emailChanged'])(
    'lets a customer explicitly sign in as staff (notice: %s)',
    async notice => {
      expect(await guard({ ...FAKE_ADMIN, permissions: ['me.read'] }, notice)).toBe(true);
      expect(replace).not.toHaveBeenCalled();
    },
  );
});
