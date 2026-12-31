import { type NextFunction, type Request, type Response } from 'express';

import { missingAsset } from './missing-asset';

function run(path: string, method = 'GET') {
  const out = { status: 0, ended: false, next: false, headers: {} as Record<string, string> };
  const req = { method, path } as unknown as Request;
  const res = {
    setHeader: (name: string, value: string) => {
      out.headers[name] = value;
    },
    status: (code: number) => {
      out.status = code;

      return res;
    },
    end: () => {
      out.ended = true;
    },
  } as unknown as Response;
  const next: NextFunction = () => {
    out.next = true;
  };

  missingAsset()(req, res, next);

  return out;
}

describe('missingAsset', () => {
  it.each([
    '/chunk-ABC123.js',
    '/main-XYZ.js',
    '/styles-Q.css',
    '/de/chunk-ABC123.js',
    '/a.WOFF2',
    '/x.js.map',
  ])('answers %s with 404 and no-store', path => {
    const result = run(path);

    expect(result).toMatchObject({ status: 404, ended: true, next: false });
    expect(result.headers['Cache-Control']).toBe('no-store');
  });

  it.each(['/', '/de', '/en/about', '/en/blog/post-1', '/sitemap.xml', '/robots.txt', '/en/a.b/c'])(
    'leaves the page %s to the next handler',
    path => {
      expect(run(path)).toMatchObject({ status: 0, next: true });
    },
  );

  it('leaves other methods alone', () => {
    expect(run('/chunk-ABC123.js', 'POST')).toMatchObject({ status: 0, next: true });
  });
});
