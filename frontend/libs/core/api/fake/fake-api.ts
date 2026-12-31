import { InjectionToken } from '@angular/core';
import { type Observable, delay, of, switchMap, throwError, timer } from 'rxjs';

import { ApiError } from '../api-error';

/**
 * Carried by every fake API class (R-32-23). The delivery check (`tools/delivery-check.mjs`) fails a production bundle
 * that contains this text, so a fake that reaches the production build stops the build.
 */
export const FAKE_API_MARKER = 'bx-fake-api:never-in-production';

export interface FakeApiOptions {
  /** Answer delay in milliseconds, so loading states are visible in development. */
  readonly delayMs: number;
  /** When set, every call fails with an `ApiError` of this status (0 = backend unreachable). */
  readonly failWith: number | null;
}

export const FAKE_API_OPTIONS = new InjectionToken<FakeApiOptions>('FAKE_API_OPTIONS', {
  factory: () => ({ delayMs: 300, failWith: null }),
});

/** The answer of a fake call: the value after the delay, or the configured failure. */
export function fakeResponse<T>(value: T, options: FakeApiOptions): Observable<T> {
  const { delayMs, failWith } = options;

  return failWith === null
    ? of(value).pipe(delay(delayMs))
    : fakeFailure(new ApiError(failWith), options);
}

/** A refusal of a fake call after the delay, the way the backend would refuse it. */
export function fakeFailure<T>(error: ApiError, options: FakeApiOptions): Observable<T> {
  return timer(options.delayMs).pipe(switchMap(() => throwError(() => error)));
}
