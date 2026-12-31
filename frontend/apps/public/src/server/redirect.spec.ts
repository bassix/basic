import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { KNOWN_LOCALES, LEGACY_ACCOUNT_ROOTS, type Locale, pageSegments } from '@basic/i18n';
import { type Request, type RequestHandler, type Response } from 'express';

import { accountRedirect } from './account-redirect';
import { languageRedirect } from './language-redirect';
import { normalAddress } from './page-address';
import { redirectTo } from './redirect';
import { slugRedirect } from './slug-redirect';
import { tokenPageHeaders } from './token-page-headers';

const TOKEN = 'token-canary-3036';
const PROTECTED = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
};

interface Answer {
  status: number;
  location: string | undefined;
  headers: Record<string, string>;
  body: string | undefined;
}

function exchange(url: string, language = 'en'): { req: Request; res: Response; answer: Answer } {
  const answer: Answer = { status: 200, location: undefined, headers: {}, body: undefined };
  const req = {
    method: 'GET',
    path: url.split('?')[0],
    originalUrl: url,
    headers: { 'accept-language': language },
    set url(value: string) {
      this.path = value.split('?')[0];
    },
  };
  const res = {
    locals: {},
    setHeader: (name: string, value: string) => {
      if (name === 'Location') answer.location = value;
      else answer.headers[name] = value;
    },
    set statusCode(value: number) {
      answer.status = value;
    },
    end: (body?: string) => {
      answer.body = body ?? '';
    },
  };

  return { req: req as unknown as Request, res: res as unknown as Response, answer };
}

/** What the handlers of server.ts answer before Angular, in their order; without a body the page itself follows. */
async function ask(url: string, language?: string): Promise<Answer> {
  const { req, res, answer } = exchange(url, language);
  const handlers: RequestHandler[] = [
    normalAddress(),
    tokenPageHeaders(),
    accountRedirect(() => Promise.resolve(true)),
    languageRedirect(),
    slugRedirect(),
  ];

  for (const handler of handlers) {
    let goesOn = false;

    await handler(req, res, () => {
      goesOn = true;
    });
    if (!goesOn) break;
  }

  return answer;
}

function expectProtected(answer: Answer, url: string): void {
  const { Vary: _vary, ...headers } = answer.headers;

  expect({ url, headers }).toEqual({ url, headers: PROTECTED });
  expect(JSON.stringify([answer.headers, answer.body ?? ''])).not.toContain(TOKEN);
  if (answer.location !== undefined) expect(answer.body).toBe('');
}

const PAIRS = KNOWN_LOCALES.flatMap(a => KNOWN_LOCALES.map((b): [Locale, Locale] => [a, b]));

describe('a page behind a mailed link, for every pair of languages (issue 3036)', () => {
  it.each(PAIRS)('protects the account pages below /%s with words of %s', async (own, other) => {
    for (const task of ['confirm', 'reset', 'invite', 'confirm-email']) {
      const [ownRoot, ownTask] = pageSegments(`account/${task}`, own);
      const [otherRoot, otherTask] = pageSegments(`account/${task}`, other);
      const target = `/${own}/${ownRoot}/${ownTask}?token=${TOKEN}`;
      const isPage = (path: string): boolean =>
        KNOWN_LOCALES.some(locale => pageSegments(`account/${task}`, locale).join('/') === path);

      for (const root of [
        ownRoot,
        otherRoot,
        LEGACY_ACCOUNT_ROOTS[own],
        LEGACY_ACCOUNT_ROOTS[other],
      ])
        for (const word of [ownTask, otherTask]) {
          const url = `/${own}/${root}/${word}?token=${TOKEN}`;
          const answer = await ask(url);

          expectProtected(answer, url);
          // a word of the own language, or a root and a word that belong together, name the page
          const old = Object.entries(LEGACY_ACCOUNT_ROOTS).find(([, value]) => value === root)?.[0];
          const now = old === undefined ? root : pageSegments('account', old as Locale)[0];
          if (word === ownTask || isPage(`${now}/${word}`))
            expect(url === target ? undefined : target).toBe(answer.location);
          expectProtected(await ask(`/${root}/${word}/index.html?token=${TOKEN}`, own), url);
        }
    }
  });

  it.each(PAIRS)('protects the newsletter pages of /%s for a visitor of %s', async (own, other) => {
    for (const page of ['confirm', 'unsubscribe', 'preferences']) {
      for (const [url, target] of [
        [`/${own}/newsletter/${page}/${TOKEN}`, undefined],
        [`/${own}//newsletter/${page}/${TOKEN}/index.html`, `/${own}/newsletter/${page}/${TOKEN}`],
        [`/newsletter/${page}/${TOKEN}`, `/${other}/newsletter/${page}/${TOKEN}`],
      ] as const) {
        const answer = await ask(url, other);

        expectProtected(answer, url);
        expect(answer.location).toBe(target);
      }
    }
  });
});

describe('redirectTo', () => {
  const go = (url: string, status: number, target: string): Answer => {
    const { req, res, answer } = exchange(url);

    redirectTo(req, res, status, target);

    return answer;
  };

  it('lets a cache keep only a permanent redirect to an ordinary page', () => {
    for (const target of ['/de', '/de?x=1', '/de/kontakt', '/fr/mentions-legales?x=1']) {
      expect(go('/old', 301, target).headers).toEqual({
        'Cache-Control': 'public, max-age=86400',
      });
      expect(go('/old', 302, target).headers['Cache-Control']).toBe('private, no-store');
    }
    for (const target of ['/de/konto/profil', '/de/unknown', '/de/blog/feed.xml', '/admin/login'])
      expect(go('/old', 301, target).headers).toEqual({
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
      });
  });

  it('protects whatever carries a parameter with the name of a token', () => {
    for (const name of ['token', 'TOKEN', '%74oken'])
      expect(go(`/old?x=1&${name}=${TOKEN}`, 301, '/de/kontakt').headers).toEqual(PROTECTED);
  });

  it('is the only way a handler of this server redirects', () => {
    const own = readdirSync(__dirname).filter(
      file => file.endsWith('.ts') && !file.endsWith('.spec.ts') && file !== 'redirect.ts',
    );

    for (const file of [...own.map(name => join(__dirname, name)), join(__dirname, '../server.ts')])
      expect([
        file,
        /\.redirect\(|(?:setHeader|set)\(\s*'location'/i.test(readFileSync(file, 'utf8')),
      ]).toEqual([file, false]);
  });
});
