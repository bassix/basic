import { type Request, type Response } from 'express';

import { HEALTH_PATH, healthCheck } from './health';

interface Result {
  body: string | null;
  type: string | null;
  headers: Record<string, string>;
  next: boolean;
}

function run(path: string, method = 'GET'): Result {
  const result: Result = { body: null, type: null, headers: {}, next: false };
  const res = {
    setHeader: (name: string, value: string) => {
      result.headers[name] = value;
    },
    type(value: string) {
      result.type = value;

      return this;
    },
    send: (body: string) => {
      result.body = body;
    },
  } as unknown as Response;

  healthCheck()({ path, method } as unknown as Request, res, () => {
    result.next = true;
  });

  return result;
}

describe('healthCheck', () => {
  it('answers without rendering and is never cached', () => {
    expect(run(HEALTH_PATH)).toEqual({
      body: 'ok',
      type: 'text/plain',
      headers: { 'Cache-Control': 'no-store' },
      next: false,
    });
  });

  it('answers HEAD like GET', () => {
    expect(run(HEALTH_PATH, 'HEAD').body).toBe('ok');
  });

  it.each(['/en', '/healthz/x', '/healthz/', '/'])('leaves %s to the next handler', path => {
    expect(run(path).next).toBe(true);
  });

  it('leaves other methods to the next handler', () => {
    expect(run(HEALTH_PATH, 'POST').next).toBe(true);
  });
});
