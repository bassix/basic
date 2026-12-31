import { type Request, type Response } from 'express';

import { skipAnswered } from './answered';

function run(res: Partial<Response>): boolean {
  let next = false;

  skipAnswered()({} as Request, res as Response, () => {
    next = true;
  });

  return next;
}

describe('skipAnswered', () => {
  it('passes a request that has no answer yet', () => {
    expect(run({ headersSent: false, writableEnded: false })).toBe(true);
  });

  it.each([{ headersSent: true }, { writableEnded: true }])(
    'does not continue a request that was answered (%j)',
    state => {
      expect(run(state)).toBe(false);
    },
  );
});
