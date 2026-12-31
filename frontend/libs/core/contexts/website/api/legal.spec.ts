import { provideHttpClient, withFetch } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { ApiError } from '../../../api/api-error';

import { LegalApi } from './legal';

describe('LegalApi', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withFetch()), provideHttpClientTesting()],
    }),
  );

  it('gets the page of a locale and slug, cached for the transfer to the browser', () => {
    const http = TestBed.inject(HttpTestingController);
    const pages: unknown[] = [];

    TestBed.inject(LegalApi)
      .page('de', 'legal-notice')
      .subscribe(page => pages.push(page));
    const request = http.expectOne('/api/legal/de/legal-notice');

    expect([request.request.method, request.request.transferCache]).toEqual(['GET', true]);
    request.flush({ slug: 'legal-notice', locale: 'de' });
    expect(pages).toEqual([{ slug: 'legal-notice', locale: 'de' }]);
  });

  it('keeps a slug inside its path segment', () => {
    TestBed.inject(LegalApi).page('en', '../x?y').subscribe();

    TestBed.inject(HttpTestingController).expectOne('/api/legal/en/..%2Fx%3Fy').flush({});
  });

  it('fails with an ApiError that carries the status', () => {
    const errors: unknown[] = [];

    TestBed.inject(LegalApi)
      .page('en', 'nope')
      .subscribe({ error: (error: unknown) => errors.push(error) });
    TestBed.inject(HttpTestingController)
      .expectOne('/api/legal/en/nope')
      .flush({}, { status: 404, statusText: 'Not Found' });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(ApiError);
    expect((errors[0] as ApiError).status).toBe(404);
  });
});
