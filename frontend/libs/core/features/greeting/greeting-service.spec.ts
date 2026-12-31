import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { PLATFORM_ID, TransferState, makeStateKey } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { GREETING_FALLBACK, GREETING_TIMEOUT_MS, GreetingService } from './greeting-service';

const KEY = makeStateKey<string>('greeting');

function setup(platform: 'browser' | 'server', handed?: string): GreetingService {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: PLATFORM_ID, useValue: platform },
    ],
  });

  if (handed !== undefined) {
    TestBed.inject(TransferState).set(KEY, handed);
  }

  return TestBed.inject(GreetingService);
}

describe('GreetingService', () => {
  it('shows the name from the API and keeps it out of the generic transfer cache', () => {
    const service = setup('browser');
    const request = TestBed.inject(HttpTestingController).expectOne('/api/greeting');

    expect(service.name()).toBeNull();
    expect(request.request.transferCache).toBe(false);

    request.flush({ name: 'Ada' });

    expect(service.name()).toBe('Ada');
    expect(service.loading()).toBe(false);
  });

  it('gives the next name on refresh and ignores a refresh while one is running', () => {
    const service = setup('browser');
    const http = TestBed.inject(HttpTestingController);

    http.expectOne('/api/greeting').flush({ name: 'Ada' });
    service.refresh();
    service.refresh();

    expect(service.loading()).toBe(true);

    http.expectOne('/api/greeting').flush({ name: 'Grace' });

    expect(service.name()).toBe('Grace');
    http.verify();
  });

  it.each([
    [
      'an empty list (404)',
      (r: TestRequest) => r.flush({ title: 'none' }, { status: 404, statusText: 'Not Found' }),
    ],
    [
      'a server error',
      (r: TestRequest) => r.flush('boom', { status: 503, statusText: 'Unavailable' }),
    ],
    ['a malformed body', (r: TestRequest) => r.flush({ other: 1 }, {})],
    ['an empty name', (r: TestRequest) => r.flush({ name: '  ' }, {})],
  ])('falls back to World on %s', (_label, answer) => {
    const service = setup('browser');

    answer(TestBed.inject(HttpTestingController).expectOne('/api/greeting'));

    expect(service.name()).toBe(GREETING_FALLBACK);
    expect(GREETING_FALLBACK).toBe('World');
  });

  it('falls back to World on a network error and on a failed refresh', () => {
    const service = setup('browser');
    const http = TestBed.inject(HttpTestingController);

    http.expectOne('/api/greeting').error(new ProgressEvent('error'));

    expect(service.name()).toBe('World');

    service.refresh();
    http.expectOne('/api/greeting').flush('boom', { status: 500, statusText: 'Error' });

    expect(service.name()).toBe('World');
    expect(service.loading()).toBe(false);
  });

  it('writes the resolved name to TransferState on the server, the fallback included', () => {
    setup('server');
    const http = TestBed.inject(HttpTestingController);

    http.expectOne('/api/greeting').flush({ name: 'Ada' });

    expect(TestBed.inject(TransferState).get(KEY, null)).toBe('Ada');
  });

  it('hands the fallback over when the API is down on the server', () => {
    const service = setup('server');

    TestBed.inject(HttpTestingController)
      .expectOne('/api/greeting')
      .error(new ProgressEvent('error'));

    expect(service.name()).toBe('World');
    expect(TestBed.inject(TransferState).get(KEY, null)).toBe('World');
  });

  it('reads the handed name in the browser without any HTTP call and clears it', () => {
    const service = setup('browser', 'Ada');

    TestBed.inject(HttpTestingController).expectNone('/api/greeting');

    expect(service.name()).toBe('Ada');
    expect(TestBed.inject(TransferState).hasKey(KEY)).toBe(false);
  });

  describe('with an API that never answers', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('gives up after the timeout: the fallback shows, the button is free and the next refresh works', () => {
      const service = setup('browser');
      const http = TestBed.inject(HttpTestingController);

      http.expectOne('/api/greeting');
      jest.advanceTimersByTime(GREETING_TIMEOUT_MS - 1);

      expect(service.loading()).toBe(true);

      jest.advanceTimersByTime(1);

      expect(service.name()).toBe('World');
      expect(service.loading()).toBe(false);

      service.refresh();
      http.expectOne('/api/greeting').flush({ name: 'Ada' });

      expect(service.name()).toBe('Ada');
    });

    it('hands the fallback to the browser when the API stalls during the server render', () => {
      const service = setup('server');

      TestBed.inject(HttpTestingController).expectOne('/api/greeting');
      jest.advanceTimersByTime(GREETING_TIMEOUT_MS);

      expect(service.name()).toBe('World');
      expect(TestBed.inject(TransferState).get(KEY, null)).toBe('World');
    });
  });
});
