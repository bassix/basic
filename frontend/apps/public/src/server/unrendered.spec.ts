import { type NextFunction, type Request, type Response } from 'express';

import { unrendered } from './unrendered';

function run(path: string) {
  const out = { status: 0, body: '', next: false, headers: {} as Record<string, string> };
  const res = {
    setHeader: (name: string, value: string) => {
      out.headers[name] = value;
    },
    status: (code: number) => {
      out.status = code;

      return res;
    },
    type: () => res,
    send: (body: string) => {
      out.body = body;
    },
  } as unknown as Response;
  const next: NextFunction = () => {
    out.next = true;
  };

  unrendered()({ method: 'GET', path } as unknown as Request, res, next);

  return out;
}

describe('unrendered', () => {
  it.each(['/en', '/de/', '/de/konto/profil', '/en/no-such-page'])(
    'answers the page %s with a temporary error, never with "not found"',
    path => {
      expect(run(path)).toEqual({
        status: 503,
        body: 'Service Unavailable',
        next: false,
        headers: { 'Retry-After': '5', 'Cache-Control': 'no-store' },
      });
    },
  );

  it.each(['/', '/api/unknown', '/media/unknown', '/xx/page', '/english'])(
    'leaves %s, an address without a language, to the next handler',
    path => {
      expect(run(path)).toMatchObject({ status: 0, next: true });
    },
  );
});
