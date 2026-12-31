import { KNOWN_LOCALES, defineLocales, pageSegments } from '@basic/i18n';
import { type Request, type Response } from 'express';

import { languageRedirect } from './language-redirect';
import { normalAddress } from './page-address';

interface Result {
  redirected: { status: number; location: string } | null;
  next: boolean;
  headers: Record<string, string>;
  body?: string;
}

function run(url: string, headers: Record<string, string> = {}, method = 'GET'): Result {
  const result: Result = { redirected: null, next: false, headers: {} };
  const req = { method, path: url.split('?')[0], originalUrl: url, headers };
  const res = {
    locals: {},
    statusCode: 200,
    setHeader: (name: string, value: string) => {
      result.headers[name] = value;
    },
    end: (body?: string) => {
      result.body = body ?? '';
      result.redirected = { status: res.statusCode, location: result.headers['Location'] ?? '' };
    },
  };
  // as Express: the path follows the address that a handler before it has set
  Object.defineProperty(req, 'url', {
    set: (value: string) => {
      req.path = value.split('?')[0];
    },
  });
  const request = req as unknown as Request;
  const response = res as unknown as Response;

  normalAddress()(request, response, () => undefined);
  languageRedirect()(request, response, () => {
    result.next = true;
  });

  // the location is a header like the others; the cases name it on its own
  delete result.headers['Location'];

  return result;
}

describe('languageRedirect', () => {
  it.each(KNOWN_LOCALES)('keeps the %s e-mail confirmation token only in Location', locale => {
    const path = '/' + pageSegments('account/confirm-email', locale).join('/');
    const result = run(path + '?token=confirmation-canary', { 'accept-language': locale });
    expect(result.redirected).toEqual({
      status: 302,
      location: '/' + locale + path + '?token=confirmation-canary',
    });
    expect(result.body).toBe('');
    expect(result.headers['Cache-Control']).toBe('private, no-store');
  });
  it.each([
    '/newsletter/confirm/path-token-canary',
    '/newsletter/unsubscribe/path-token-canary',
    '/newsletter/preferences/path-token-canary',
    '/my-account/confirm-address?token=query-token-canary',
    '/my-account/reset-password?token=query-token-canary',
    '/account/confirm-address?token=query-token-canary',
    '/account/reset-password?token=query-token-canary',
  ])('keeps the token only in Location when prefixing %s', path => {
    const result = run(path);
    // the former root of the account area is replaced in the same step (issue 3036)
    const location = '/en' + path.replace('/my-account/', '/account/');
    expect(result.redirected).toEqual({ status: 302, location });
    expect(result.body).toBe('');
    const headers = { ...result.headers };
    delete headers['Location'];
    expect(JSON.stringify(headers)).not.toContain('token-canary');
  });

  it('redirects / by Accept-Language to one of the seven languages', () => {
    expect(run('/', { 'accept-language': 'de' }).redirected).toEqual({
      status: 302,
      location: '/de',
    });
    expect(run('/', { 'accept-language': 'pl-PL,pl;q=0.9,en;q=0.5' }).redirected?.location).toBe(
      '/pl',
    );
    expect(run('/', { 'accept-language': 'nl;q=0.4, fr;q=0.9' }).redirected?.location).toBe('/fr');
    expect(run('/', { 'accept-language': 'it-IT,it;q=0.9,en;q=0.5' }).redirected?.location).toBe(
      '/it',
    );
  });

  it('redirects to English without a usable header', () => {
    expect(run('/').redirected?.location).toBe('/en');
    expect(run('/', { 'accept-language': 'sv,ja;q=0.8' }).redirected?.location).toBe('/en');
  });

  it('lets a remembered manual choice win over Accept-Language', () => {
    const result = run('/', { 'accept-language': 'de', cookie: 'x=1; bx_lang=es' });

    expect(result.redirected?.location).toBe('/es');
  });

  it('ignores an invalid cookie value', () => {
    expect(run('/', { 'accept-language': 'fr', cookie: 'bx_lang=xx' }).redirected?.location).toBe(
      '/fr',
    );
  });

  it('keeps path and query when adding the prefix', () => {
    expect(run('/foo/bar?x=1', { 'accept-language': 'de' }).redirected?.location).toBe(
      '/de/foo/bar?x=1',
    );
    expect(run('/?utm=a', { 'accept-language': 'de' }).redirected?.location).toBe('/de?utm=a');
  });

  it.each(KNOWN_LOCALES)('leads to the %s address of a page in one step (issue 3036)', locale => {
    const header = { 'accept-language': locale };
    const contact = '/' + locale + '/' + pageSegments('contact', locale).join('/');

    expect(run('/index.html?x=1', header).redirected?.location).toBe('/' + locale + '?x=1');
    expect(run('/contact?x=1', header).redirected?.location).toBe(contact + '?x=1');
    expect(run('/contact/', header).redirected?.location).toBe(contact);
    for (const page of ['legal-notice', 'privacy', 'terms', 'contact/thanks', 'account/register']) {
      expect(run('/' + page, header).redirected?.location).toBe(
        '/' + locale + '/' + pageSegments(page, locale).join('/'),
      );
    }
  });

  it('leads an old account address to its present one in one step', () => {
    const german = { 'accept-language': 'de' };
    expect(run('/mein-konto/passwort-zuruecksetzen?token=t', german).redirected?.location).toBe(
      '/de/konto/passwort-zuruecksetzen?token=t',
    );
    expect(run('/konto/kontodaten', german).redirected?.location).toBe('/de/konto/profil');
    expect(run('/account/details', german).redirected?.location).toBe('/de/konto/profil');
  });

  it('leads another spelling of the sitemap and the robots file to the document of the backend', () => {
    for (const document of ['/sitemap.xml', '/robots.txt']) {
      expect(run(document).next).toBe(true);
      for (const sent of [
        `${document}/`,
        `/${document}`,
        `/.${document}`,
        `${document}/index.html`,
      ])
        expect(run(sent + '?x=1').redirected).toEqual({ status: 301, location: document + '?x=1' });
    }
  });

  it('never redirects off the site', () => {
    expect(run('//evil.example/x').redirected?.location).toBe('/en/evil.example/x');
    expect(run('/..//%2e%2E//evil.example').redirected?.location).toBe('/en/evil.example');
  });

  it('marks the answer as private and dependent on the request headers', () => {
    const { headers } = run('/', { 'accept-language': 'de' });

    expect(headers['Vary']).toBe('Accept-Language, Cookie');
    expect(headers['Cache-Control']).toBe('private, no-store');
  });

  it('passes prefixed paths, reserved prefixes and other methods through', () => {
    expect(run('/de').next).toBe(true);
    expect(run('/pl/anything').next).toBe(true);
    expect(run('/api/health').next).toBe(true);
    expect(run('/media/a.png').next).toBe(true);
    expect(run('/', {}, 'POST').next).toBe(true);
    expect(run('/').next).toBe(false);
  });

  it('also redirects HEAD requests', () => {
    expect(run('/', { 'accept-language': 'pl' }, 'HEAD').redirected?.location).toBe('/pl');
  });
});

describe('languageRedirect of a build-out with de, en, fr, it, nl and default de', () => {
  beforeEach(() => {
    defineLocales({ locales: ['de', 'en', 'fr', 'it', 'nl'], defaultLocale: 'de' });
  });

  afterEach(() => {
    defineLocales({ locales: KNOWN_LOCALES, defaultLocale: 'en' });
  });

  it('sends / to the configured default without a usable header', () => {
    expect(run('/').redirected?.location).toBe('/de');
    expect(run('/', { 'accept-language': 'pl,es;q=0.8' }).redirected?.location).toBe('/de');
  });

  it('honours the browser language only among the offered languages', () => {
    expect(run('/', { 'accept-language': 'pl,fr;q=0.5' }).redirected?.location).toBe('/fr');
    expect(run('/', { 'accept-language': 'it' }).redirected?.location).toBe('/it');
  });

  it('ignores a remembered choice of a disabled language', () => {
    expect(run('/', { cookie: 'bx_lang=es' }).redirected?.location).toBe('/de');
  });

  it('does not treat a disabled prefix as a language: it is prefixed and ends in the 404 page', () => {
    expect(run('/pl/anything').redirected?.location).toBe('/de/pl/anything');
    expect(run('/fr/anything').next).toBe(true);
  });
});
