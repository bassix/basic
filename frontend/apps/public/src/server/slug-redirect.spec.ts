import { KNOWN_LOCALES, pageSegments } from '@basic/i18n';
import { type Request, type Response } from 'express';

import { normalAddress } from './page-address';
import { slugRedirect } from './slug-redirect';

interface Result {
  redirected: { status: number; location: string } | null;
  next: boolean;
  headers: Record<string, string>;
  body?: string;
}

function run(url: string, method = 'GET'): Result {
  const result: Result = { redirected: null, next: false, headers: {} };
  const req = { method, path: url.split('?')[0], originalUrl: url, headers: {} };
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
  slugRedirect()(request, response, () => {
    result.next = true;
  });

  // the location is a header like the others; the cases name it on its own
  delete result.headers['Location'];

  return result;
}

describe('slugRedirect', () => {
  it('leaves a topic address in another language available to content', () => {
    expect(run('/de/about/modules').next).toBe(true);
  });

  it.each(KNOWN_LOCALES.filter(locale => locale !== 'en'))(
    'keeps the %s confirmation alias token only in Location',
    locale => {
      const result = run('/' + locale + '/account/confirm-email?token=confirmation-canary');
      const target = '/' + locale + '/' + pageSegments('account/confirm-email', locale).join('/');
      expect(result.redirected).toEqual({
        status: 301,
        location: target + '?token=confirmation-canary',
      });
      expect(result.body).toBe('');
      expect(result.headers['Cache-Control']).toBe('private, no-store');
    },
  );
  it('keeps customer token aliases private while retaining the token for the localized destination', () => {
    const result = run('/de/account/reset-password?token=synthetic');
    expect(result.redirected?.location).toBe('/de/konto/passwort-zuruecksetzen?token=synthetic');
    expect(result.headers['Cache-Control']).toBe('private, no-store');
    expect(result.redirected?.status).toBe(301);
    expect(result.body).toBe('');
  });
  it.each([
    ['/de/legal-notice', '/de/impressum'],
    ['/de/privacy', '/de/datenschutz'],
    ['/pl/legal-notice', '/pl/nota-prawna'],
    ['/pl/privacy', '/pl/polityka-prywatnosci'],
    ['/fr/legal-notice', '/fr/mentions-legales'],
    ['/fr/privacy', '/fr/confidentialite'],
    ['/es/legal-notice', '/es/aviso-legal'],
    ['/es/privacy', '/es/privacidad'],
    ['/nl/legal-notice', '/nl/juridische-informatie'],
    ['/nl/privacy', '/nl/privacyverklaring'],
    ['/it/legal-notice', '/it/note-legali'],
    ['/it/privacy', '/it/informativa-privacy'],
    ['/it/terms', '/it/termini-e-condizioni'],
  ])('answers the old address %s with a 301 to %s', (from, to) => {
    expect(run(from)).toEqual({
      redirected: { status: 301, location: to },
      next: false,
      headers: { 'Cache-Control': 'public, max-age=86400' },
      body: '',
    });
  });

  it('leads the slug of another language to the slug of the language of the address', () => {
    expect(run('/en/impressum').redirected?.location).toBe('/en/legal-notice');
    expect(run('/de/agb').next).toBe(true);
    expect(run('/de/terms').redirected?.location).toBe('/de/agb');
    expect(run('/nl/datenschutz/').redirected?.location).toBe('/nl/privacyverklaring');
  });

  it('keeps the query string and never leaves the site', () => {
    expect(run('/de/privacy?utm=a&b=//evil.example').redirected?.location).toBe(
      '/de/datenschutz?utm=a&b=//evil.example',
    );
  });

  it.each([
    '/de/impressum',
    '/en/legal-notice',
    '/en/privacy',
    '/fr/conditions-generales',
    '/de/unbekannt',
    '/de/Legal-Notice',
    '/de/kontakt',
    '/de/kontakt/danke',
    '/en/contact/thanks',
    '/fr/contact',
    '/de/legal-notice/extra',
    '/de/contact/extra',
    '/de',
    '/de/newsletter/confirm/secret/',
    '/de/konto/passwort-zuruecksetzen/?token=secret',
    '/xx/',
    '/xx/legal-notice',
    '/api/legal-notice',
  ])('lets %s through: the page itself, an unknown slug or another path', path => {
    expect(run(path)).toEqual({ redirected: null, next: true, headers: {} });
  });

  it.each([
    ['/de/contact', '/de/kontakt'],
    ['/de/contact/', '/de/kontakt'],
    ['/de/contact/thanks', '/de/kontakt/danke'],
    ['/it/contact', '/it/contatti'],
    ['/en/kontakt', '/en/contact'],
    ['/es/kontakt/danke?x=1', '/es/contacto/gracias?x=1'],
    ['/pl/contact/thanks', '/pl/kontakt/dziekujemy'],
  ])('answers the contact address %s with a 301 to %s (#423)', (from, to) => {
    expect(run(from).redirected).toEqual({ status: 301, location: to });
  });

  it.each(
    KNOWN_LOCALES.flatMap(locale => [
      ['/' + locale + '/', '/' + locale],
      ['/' + locale + '/?x=1&y=2', '/' + locale + '?x=1&y=2'],
      ['/' + locale + '/index.html?x=1', '/' + locale + '?x=1'],
      ['/' + locale + '/some-page/', '/' + locale + '/some-page'],
      ['/' + locale + '/some-page/index.html', '/' + locale + '/some-page'],
    ]),
  )('answers the second address %s with a 301 to %s (issue 3036)', (from, to) => {
    expect(run(from)).toEqual({
      redirected: { status: 301, location: to },
      next: false,
      // a cache may keep only what leads to an ordinary page of the slug table
      headers: from.includes('some-page')
        ? { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }
        : { 'Cache-Control': 'public, max-age=86400' },
      body: '',
    });
  });

  it.each([
    ['/de//kontakt', '/de/kontakt'],
    ['//de/kontakt', '/de/kontakt'],
    ['/de/./x/../kontakt', '/de/kontakt'],
    ['/de/%6b%6Fntakt', '/de/kontakt'],
    ['/de/%C3%BCber%2Funs/', '/de/%C3%BCber%2Funs'],
    ['/de/index.html/INDEX.HTML', '/de'],
  ])('leads the spelling %s to %s', (from, to) => {
    expect(run(from).redirected).toEqual({ status: 301, location: to });
  });

  it('never lets a cache keep a redirect to a token page', () => {
    for (const path of [
      '/de/konto/passwort-zuruecksetzen/index.html?token=canary',
      '/de//konto/passwort-zuruecksetzen?token=canary',
      '/de/newsletter/confirm/canary/index.html',
      '/de/newsletter/confirm//canary',
    ]) {
      const { redirected, headers, body } = run(path);

      expect(redirected?.status).toBe(301);
      expect(redirected?.location).not.toMatch(/index|\/\//);
      expect(headers).toEqual({
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex',
      });
      expect(body).toBe('');
    }
  });

  it('redirects HEAD as GET and lets other methods through', () => {
    expect(run('/de/privacy', 'HEAD').redirected?.status).toBe(301);
    expect(run('/de/privacy', 'POST').next).toBe(true);
  });
});
