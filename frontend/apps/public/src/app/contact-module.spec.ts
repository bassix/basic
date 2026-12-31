import { HttpErrorResponse } from '@angular/common/http';
import { RESPONSE_INIT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { publicModuleActive, SiteApi } from '@basic/api';
import { of, throwError } from 'rxjs';

const CASES = {
  off: {
    get: () => of({ modules: [] }),
    loads: 0,
    status: 404,
    cacheControl: 'private, no-store',
    retryAfter: false,
  },
  missing: {
    get: () => of({}),
    loads: 0,
    status: 404,
    cacheControl: 'private, no-store',
    retryAfter: false,
  },
  failed: {
    get: () => throwError(() => new HttpErrorResponse({ status: 503 })),
    loads: 1,
    status: 503,
    cacheControl: 'no-store',
    retryAfter: true,
  },
  active: {
    get: () => of({ modules: ['contact'] }),
    loads: 1,
    status: undefined,
    cacheControl: 'private, no-store',
    retryAfter: false,
  },
} as const;

it.each(['off', 'missing', 'failed', 'active'] as const)(
  'guards a controlled route before loading its component, including SSR (%s)',
  async state => {
    const expected = CASES[state];
    const response: ResponseInit = {
      headers: new Headers({
        'Content-Type': 'text/html;charset=UTF-8',
        'Content-Language': 'de',
        'Cache-Control': 'public',
      }),
    };
    const loadComponent = jest.fn(async () => (await import('@basic/templates')).NotFoundPage);
    TestBed.configureTestingModule({
      providers: [
        { provide: RESPONSE_INIT, useValue: response },
        { provide: SiteApi, useValue: { get: expected.get } },
        provideRouter([
          { path: 'custom-contact', canMatch: [publicModuleActive('contact')], loadComponent },
          { path: '**', children: [] },
        ]),
      ],
    });
    await TestBed.inject(Router).navigateByUrl('/custom-contact');
    expect(loadComponent).toHaveBeenCalledTimes(expected.loads);
    expect(response.status).toBe(expected.status);
    const headers = new Headers(response.headers);

    expect(headers.get('content-type')).toBe('text/html;charset=UTF-8');
    expect(headers.get('content-language')).toBe('de');
    expect(headers.get('cache-control')).toBe(expected.cacheControl);
    expect(headers.has('retry-after')).toBe(expected.retryAfter);
  },
);
