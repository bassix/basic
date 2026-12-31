import { provideHttpClient, withFetch } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { ApiError } from '../../../api/api-error';

import { SessionApi, type SessionPublic } from './session';

const ANNA: SessionPublic = { authenticated: true, displayName: 'Anna' };

describe('SessionApi', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withFetch()), provideHttpClientTesting()],
    }),
  );

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('reads the session past the transfer cache, because the answer is personal', () => {
    const http = TestBed.inject(HttpTestingController);
    const sessions: unknown[] = [];

    TestBed.inject(SessionApi)
      .get()
      .subscribe(session => sessions.push(session));
    const request = http.expectOne('/api/session');

    expect([request.request.method, request.request.transferCache]).toEqual(['GET', false]);
    request.flush(ANNA);
    expect(sessions).toEqual([ANNA]);
  });

  it('reads permissions without putting them in the SSR transfer cache', () => {
    TestBed.inject(SessionApi).me().subscribe();
    const request = TestBed.inject(HttpTestingController).expectOne('/api/me');

    expect(request.request.transferCache).toBe(false);
    request.flush({ permissions: ['admin.access'] });
  });

  it('fails with an ApiError that carries the status', () => {
    const errors: unknown[] = [];

    TestBed.inject(SessionApi)
      .get()
      .subscribe({ error: (error: unknown) => errors.push(error) });
    TestBed.inject(HttpTestingController)
      .expectOne('/api/session')
      .flush({}, { status: 404, statusText: 'Not Found' });

    expect(errors[0]).toBeInstanceOf(ApiError);
    expect((errors[0] as ApiError).status).toBe(404);
  });

  it('signs out with a POST as JSON, without any data', () => {
    TestBed.inject(SessionApi).logout().subscribe();
    const request = TestBed.inject(HttpTestingController).expectOne('/api/logout');

    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({});
    expect(request.request.headers.get('Content-Type')).toBe('application/json');
    request.flush(null, { status: 204, statusText: 'No Content' });
  });
});
