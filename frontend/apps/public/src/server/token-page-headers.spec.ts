import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPORTED_LOCALES, pageSegments } from '@basic/i18n';
import { type NextFunction, type Request, type Response } from 'express';

import { tokenPageHeaders } from './token-page-headers';

function run(path: string): { headers: Record<string, string>; next: boolean } {
  const result = { headers: {} as Record<string, string>, next: false };
  const res = {
    setHeader: (name: string, value: string) => {
      result.headers[name] = value;
    },
  } as unknown as Response;
  const next: NextFunction = () => {
    result.next = true;
  };

  tokenPageHeaders()({ path, originalUrl: path } as unknown as Request, res, next);

  return result;
}

describe('tokenPageHeaders', () => {
  it('keeps the nginx token location in step with every localized token route', () => {
    const config = readFileSync(
      join(__dirname, '../../../../../docker/nginx/default.conf'),
      'utf8',
    );
    const pattern = /location ~ (\^.*confirm-address.*) \{/u.exec(config)?.[1];
    expect(pattern).toBeDefined();
    const matches = new RegExp(pattern ?? '(?!)');
    for (const locale of SUPPORTED_LOCALES) {
      for (const task of ['confirm', 'reset', 'confirm-email']) {
        const path = '/' + locale + '/' + pageSegments('account/' + task, locale).join('/');
        expect(matches.test(path)).toBe(true);
        expect(matches.test(path + '/')).toBe(true);
        // the redirects to the page: with index.html and without a language
        expect(matches.test(path + '/index.html')).toBe(true);
        expect(matches.test(path.slice(3))).toBe(true);
        expect(matches.test(path + '/more')).toBe(false);
      }
      for (const task of ['sign-in', 'register', 'forgot']) {
        expect(
          matches.test('/' + locale + '/' + pageSegments('account/' + task, locale).join('/')),
        ).toBe(false);
      }
    }
  });
  it.each(SUPPORTED_LOCALES)(
    '%s confirmation and reset pages have the token protections even without a token',
    locale => {
      for (const page of ['confirm', 'reset', 'invite', 'confirm-email']) {
        expect(
          run('/' + locale + '/' + pageSegments('account/' + page, locale).join('/')).headers,
        ).toEqual({
          'Cache-Control': 'private, no-store',
          'Referrer-Policy': 'no-referrer',
          'X-Robots-Tag': 'noindex',
        });
      }
    },
  );
  it.each([
    '/en/newsletter/confirm/abc',
    '/de/newsletter/unsubscribe/0123.4567',
    '/fr/newsletter/preferences/0123.4567',
    '/en/newsletter/confirm',
    '/en/newsletter/confirm/abc/more',
    '/en/newsletter/confirm%2Fabc',
    '/newsletter/confirm/abc',
    '/account/reset-password',
    '/en/account/reset-password/more',
    '/de/newsletter/unsubscribe',
    '/fr/newsletter/preferences',
  ])('keeps %s out of caches, referrers and search engines', path => {
    expect(run(path)).toEqual({
      headers: {
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex',
      },
      next: true,
    });
  });

  it.each(['/en/newsletter', '/en/contact', '/xx/newsletter/confirm/abc'])(
    'leaves %s alone',
    path => {
      expect(run(path)).toEqual({ headers: {}, next: true });
    },
  );
});
