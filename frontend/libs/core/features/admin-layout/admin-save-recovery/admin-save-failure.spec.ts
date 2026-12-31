import {
  createEnvironmentInjector,
  EnvironmentInjector,
  runInInjectionContext,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { RefusalNotice, ToastService } from '@basic/components';
import { defer, firstValueFrom, of, Subject } from 'rxjs';

import { provideCoreTexts } from '../../../testing/texts';

import { adminMutation, AdminSaveFailure, outcomeUnknown } from './admin-save-failure';

function owner(): AdminSaveFailure {
  return TestBed.runInInjectionContext(() => new AdminSaveFailure());
}

it('captures the unknown outcome before an outer catch and resends only on an explicit retry', async () => {
  const failure = owner();
  const timeout = new ApiError(0, { code: 'mutation_timeout' });
  const pending = new Subject<number>();
  const subscribed = jest.fn(() => pending);
  const retry = jest.fn();
  const reload = jest.fn();
  const request = adminMutation(defer(subscribed), { failure, retry, reload });
  expect(subscribed).not.toHaveBeenCalled();
  failure.capture(timeout, retry, reload);
  const result = firstValueFrom(request).catch((error: unknown) => {
    expect(failure.unknown()).toBe(true);
    return error;
  });
  expect(failure.unknown()).toBe(false);
  pending.error(timeout);
  expect(await result).toBe(timeout);
  expect(subscribed).toHaveBeenCalledTimes(1);
  expect(retry).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  failure.retry();
  expect(retry).toHaveBeenCalledTimes(1);
  expect(failure.unknown()).toBe(false);
});

it.each(['cleared', 'stale', 'destroyed'] as const)(
  'ignores late recovery for an owner that is %s',
  async state => {
    const failure = owner();
    let current = true;
    const pending = new Subject<number>();
    const retry = jest.fn();
    const result = firstValueFrom(
      adminMutation(pending, { failure, retry, current: () => current }),
    ).catch((error: unknown) => error);
    if (state === 'cleared') failure.clear();
    if (state === 'stale') current = false;
    if (state === 'destroyed') TestBed.resetTestingModule();
    pending.error(new ApiError(0, { code: 'mutation_timeout' }));
    await result;
    expect(failure.unknown()).toBe(false);
    failure.retry();
    expect(retry).not.toHaveBeenCalled();
  },
);

it('preserves progress, successful results and specialized outcome errors including cancellation', async () => {
  const progress = new Subject<number>();
  const values: number[] = [];
  adminMutation(progress, 'outcome').subscribe(value => values.push(value));
  progress.next(10);
  progress.next(100);
  progress.complete();
  expect(values).toEqual([10, 100]);
  expect(await firstValueFrom(adminMutation(of(42), 'outcome'))).toBe(42);
  const cancelled = new DOMException('Cancelled', 'AbortError');
  const pending = new Subject<number>();
  const result = firstValueFrom(adminMutation(pending, 'outcome')).catch((error: unknown) => error);
  pending.error(cancelled);
  expect(await result).toBe(cancelled);
});

it.each([
  ['the deadline', new ApiError(0, { code: 'mutation_timeout' }), true],
  ['a connection that dropped', new ApiError(0), true],
  ['502 of the edge', new ApiError(502), true],
  ['503 of the edge', new ApiError(503), true],
  ['504 of the edge', new ApiError(504), true],
  ['a success that cannot be read', new ApiError(200), true],
  ['503 of the application', new ApiError(503, { code: 'store_unavailable' }), false],
  ['500 of the application', new ApiError(500), false],
  ['a conflict', new ApiError(409), false],
  ['a cancelled question', new DOMException('Cancelled', 'AbortError'), false],
])('knows whether anybody can say what became of the request: %s', (_, error, unknown) => {
  expect(outcomeUnknown(error)).toBe(unknown);
});

it('leaves an unknown outcome to an owner without a retry and says no general message beside a known one', () => {
  const failure = owner();
  expect(failure.capture(new ApiError(502), null)).toBe(false);
  expect(failure.told()).toBe(false);
  expect(failure.capture(new ApiError(502), jest.fn())).toBe(true);
  expect([failure.told(), failure.unknown()]).toEqual([true, true]);
  failure.clear();
  const explained = new ApiError(503, { explanation: 'media.error.storageBusy' });
  expect(failure.capture(explained, null)).toBe(true);
  expect([failure.told(), failure.unknown()]).toEqual([true, false]);
});

it('takes its own notice away with the next save, never a newer one, and leaves it when the page is left', () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  const notice = TestBed.inject(RefusalNotice);
  const shown = (): number => TestBed.inject(ToastService).toasts().length;
  const refuse = (failure: AdminSaveFailure): void => {
    notice.show('media.error.storageBusy', '/api/admin/pages/1');
    failure.capture(new ApiError(503, { explanation: 'media.error.storageBusy' }), null);
  };
  const failure = owner();
  refuse(failure);
  expect(shown()).toBe(1);
  failure.clear();
  expect(shown()).toBe(0);
  refuse(failure);
  notice.show('media.error.storageBusy', '/api/admin/pages/2');
  failure.clear();
  expect(shown()).toBe(1);
  const injector = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
  refuse(runInInjectionContext(injector, () => new AdminSaveFailure()));
  injector.destroy();
  expect(shown()).toBe(1);
});

it('forwards a confirmed refusal without offering to resend it', async () => {
  const failure = owner();
  const retry = jest.fn();
  const pending = new Subject<number>();
  const result = firstValueFrom(adminMutation(pending, { failure, retry })).catch(
    (error: unknown) => error,
  );
  const refused = new ApiError(422);
  pending.error(refused);
  expect(await result).toBe(refused);
  expect(failure.unknown()).toBe(false);
});

it.each([
  [new ApiError(429, { retryAfter: 125 }), 125],
  [new ApiError(429, { retryAfter: 0 }), 1],
  [new ApiError(429), 60],
  [new ApiError(503, { code: 'storage_busy', retryAfter: 60 }), null],
])(
  'knows a rate limit by its status and forgets it with the next save (%#)',
  async (error, wait) => {
    const failure = owner();
    expect(failure.capture(error, null)).toBe(wait !== null);
    expect([failure.wait(), failure.told(), failure.unknown()]).toEqual([
      wait,
      wait !== null,
      false,
    ]);
    await firstValueFrom(adminMutation(of(null), { failure, retry: jest.fn() }));
    expect([failure.wait(), failure.told()]).toEqual([null, false]);
  },
);
