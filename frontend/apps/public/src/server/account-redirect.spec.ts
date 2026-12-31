import {
  ACCOUNT_REDIRECTS,
  SUPPORTED_LOCALES,
  accountDestination,
  LEGACY_ACCOUNT_ROOTS,
  localizedPages,
  pageSegments,
} from '@basic/i18n';
import { type NextFunction, type Request, type Response } from 'express';

import { accountRedirect } from './account-redirect';
import { tokenPageHeaders } from './token-page-headers';

interface Result {
  redirected: { status: number; location: string } | null;
  next: boolean;
  headers: Record<string, string>;
}

async function run(
  url: string,
  headers: Record<string, string> = {},
  method = 'GET',
  customers: () => Promise<boolean | null> = () => Promise.resolve(true),
): Promise<Result> {
  const result: Result = { redirected: null, next: false, headers: {} };
  const req = {
    method,
    path: url.split('?')[0],
    originalUrl: url,
    headers,
  } as unknown as Request;
  const res = {
    setHeader: (name: string, value: string) => {
      result.headers[name] = value;
    },
    end: (body?: string) => {
      expect(body).toBeUndefined();
      result.redirected = { status: res.statusCode, location: result.headers['Location'] ?? '' };
    },
    redirect: (status: number, location: string) => {
      result.redirected = { status, location };
    },
  } as unknown as Response;
  const next: NextFunction = () => {
    result.next = true;
  };

  tokenPageHeaders()(req, res, () => undefined);
  await accountRedirect(customers)(req, res, next);

  return result;
}

describe('accountRedirect', () => {
  it.each(SUPPORTED_LOCALES)('moves all old %s paths without changing the suffix', async locale => {
    const query = '?token=a%2Bb%2fc%3D&x=1&x=2?3';
    for (const page of localizedPages().filter(id => id.split('/')[0] === 'account')) {
      const [root, ...task] = pageSegments(page, locale);
      const old = ['', locale, LEGACY_ACCOUNT_ROOTS[locale], ...task].join('/');
      const moved = ACCOUNT_REDIRECTS[page as keyof typeof ACCOUNT_REDIRECTS];
      const location = moved
        ? accountDestination(moved, locale)
        : ['', locale, root, ...task].join('/') + query;
      for (const method of ['GET', 'HEAD']) {
        const result = await run(old + query, {}, method);
        expect(result.redirected).toEqual({ status: 308, location });
        if (
          ['account/confirm', 'account/reset', 'account/invite', 'account/confirm-email'].includes(
            page,
          )
        ) {
          expect(result.headers).toMatchObject({
            'Cache-Control': 'private, no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Robots-Tag': 'noindex',
          });
        }
      }
      expect((await run(old + query, {}, 'POST')).next).toBe(true);
    }
  });

  it('leads a foreign-language token alias to its address in one step', async () => {
    const result = await run('/de/my-account/reset-password?token=a%2Bb');
    expect(result.redirected).toEqual({
      status: 308,
      location: '/de/konto/passwort-zuruecksetzen?token=a%2Bb',
    });
    expect(result.headers['Referrer-Policy']).toBe('no-referrer');
  });

  it('only replaces a complete root below a known language on this host', async () => {
    for (const path of ['/en/my-accounts', '//my-account', '/xx/my-account']) {
      expect((await run(path)).next).toBe(true);
    }
    const suffix = '//other.example/a%2Fb/?next=https://other.example';
    expect((await run('/en/my-account' + suffix)).redirected?.location).toBe(
      '/en/account' + suffix,
    );
  });

  it.each(SUPPORTED_LOCALES)(
    'redirects every legacy %s section once, without queries',
    async locale => {
      for (const [old, target] of [
        ['account', 'account/profile'],
        ['account/details', 'account/profile'],
        ['account/email', 'account/profile#email'],
        ['account/password', 'account/profile#password'],
        ['account/data', 'account/privacy'],
      ] as const) {
        const location = accountDestination(target, locale);
        expect((await run(accountDestination(old, locale) + '?x=1')).redirected).toEqual({
          status: 308,
          location,
        });
        expect((await run(location.split('#')[0] ?? '')).next).toBe(true);
      }
    },
  );

  it.each(SUPPORTED_LOCALES)(
    'keeps staff sign-in available in %s without Customers',
    async locale => {
      const off = () => Promise.resolve(false);
      for (const method of ['GET', 'HEAD']) {
        const result = await run(
          '/' + locale + '/login?next=https://evil.example',
          {},
          method,
          off,
        );
        expect(result.redirected).toEqual({ status: 302, location: '/admin/login?lang=' + locale });
        expect(result.headers['Cache-Control']).toBe('private, no-store');
      }
    },
  );

  it('uses customer sign-in when the module state is unknown', async () => {
    const result = await run('/pl/login?next=https://evil.example', {}, 'GET', () =>
      Promise.resolve(null),
    );
    expect(result.redirected).toEqual({ status: 302, location: '/pl/konto/logowanie' });
    expect(result.headers['Cache-Control']).toBe('private, no-store');
  });

  it('only reads module settings for login', async () => {
    const off = jest.fn(() => Promise.resolve(false));
    await run('/account', {}, 'GET', off);
    await run('/en/login', {}, 'POST', off);
    await run('/xx/login', {}, 'GET', off);
    expect(off).not.toHaveBeenCalled();
    const result = await run('/login', { cookie: 'bx_lang=it' }, 'GET', off);
    expect(result.redirected).toEqual({ status: 302, location: '/admin/login?lang=it' });
    expect(off).toHaveBeenCalledTimes(1);
  });

  it.each(['/de/login', '/de/login/'])(
    'sends %s to the sign-in page in its language',
    async url => {
      expect((await run(url)).redirected).toEqual({
        status: 302,
        location: accountDestination('account/sign-in', 'de'),
      });
    },
  );

  it('prefers the language of the path over cookie and Accept-Language', async () => {
    expect(
      (await run('/fr/login', { cookie: 'bx_lang=es', 'accept-language': 'de' })).redirected
        ?.location,
    ).toBe(accountDestination('account/sign-in', 'fr'));
  });

  it.each(['/login', '/login/'])(
    'sends %s to the language the language redirect picks',
    async url => {
      expect((await run(url, { 'accept-language': 'pl-PL,pl;q=0.9' })).redirected).toEqual({
        status: 302,
        location: accountDestination('account/sign-in', 'pl'),
      });
      expect(
        (await run(url, { 'accept-language': 'de', cookie: 'x=1; bx_lang=es' })).redirected,
      ).toEqual({
        status: 302,
        location: accountDestination('account/sign-in', 'es'),
      });
      expect((await run(url)).redirected?.location).toBe(
        accountDestination('account/sign-in', 'en'),
      );
    },
  );

  it.each([
    ['/account', 'de'],
    ['/account/', 'de'],
    ['/nl/account', 'nl'],
    ['/nl/account/', 'nl'],
  ])('sends %s to the own profile in the language %s', async (url, locale) => {
    expect((await run(url, { 'accept-language': 'de' })).redirected).toEqual({
      status: locale === 'nl' ? 308 : 302,
      location: accountDestination('account/profile', locale === 'nl' ? 'nl' : 'de'),
    });
  });

  it('does not pass a query on', async () => {
    expect((await run('/login?next=https://evil.example')).redirected?.location).toBe(
      accountDestination('account/sign-in', 'en'),
    );
    expect((await run('/account?x=1')).redirected?.location).toBe('/en/account/profile');
  });

  it('marks the answer as private and dependent on the request headers', async () => {
    const { headers } = await run('/login', { 'accept-language': 'de' });

    expect(headers['Vary']).toBe('Accept-Language, Cookie');
    expect(headers['Cache-Control']).toBe('private, no-store');
  });

  it('also redirects HEAD requests', async () => {
    expect((await run('/de/login', {}, 'HEAD')).redirected?.location).toBe(
      accountDestination('account/sign-in', 'de'),
    );
  });

  it.each([
    '/',
    '/de',
    '/de/contact',
    '/xx/login',
    '/login/more',
    '/de/login/more',
    '/de/fr/login',
    '//login',
    '/Login',
    '/loginx',
    '/admin/login',
    '/api/login',
  ])('leaves %s alone', async url => {
    expect(await run(url)).toEqual({ redirected: null, next: true, headers: {} });
  });

  it('leaves other methods alone', async () => {
    expect((await run('/login', {}, 'POST')).next).toBe(true);
  });
});
