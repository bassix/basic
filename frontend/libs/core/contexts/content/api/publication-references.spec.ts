import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { CALLER_HANDLES_FORBIDDEN, toApiError } from '../../../api/api-client';

import { ContentLanguagesApi } from './admin/content-languages';
import { ContentPublicationApi } from './admin/content-publication';

const releaseMedia = [{ id: '00000000-0000-4000-8000-000000000101', version: 4 }];
const references = [
  {
    ...releaseMedia[0],
    state: 'releasable',
    usedIn: [{ place: 'text', locale: 'en' }],
    asset: null,
  },
];

it('passes the raw 422 reference inventory to the feature without retaining other problem fields', () => {
  const body = {
    references,
    violations: [{ field: `releaseMedia.${releaseMedia[0]?.id}`, code: 'alt_missing' }],
    privatePath: 'canary-private-path',
  };
  for (const error of [body, JSON.stringify(body)]) {
    const problem = toApiError(new HttpErrorResponse({ status: 422, error }));
    expect(problem.references).toEqual(references);
    expect(problem.violations[0]?.code).toBe('alt_missing');
    expect(JSON.stringify(problem)).not.toContain('canary-private-path');
  }
  expect(
    toApiError(new HttpErrorResponse({ status: 409, error: { references } })).references,
  ).toBeUndefined();
});

describe('publish with references API contract', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }),
  );
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('encodes ids and scopes private, uncached checks by language only when supplied', () => {
    const api = TestBed.inject(ContentPublicationApi);
    const http = TestBed.inject(HttpTestingController);
    for (const locale of [undefined, 'de'] as const) {
      api.publicationCheck('a/b', locale).subscribe();
      const request = http.expectOne(
        '/api/admin/content/a%2Fb/publication-check' + (locale ? '?locale=de' : ''),
      );
      expect(request.request.transferCache).toBe(false);
      request.flush({ references: [] });
    }
  });

  it('keeps forbidden publication checks with the bulk caller', () => {
    const api = TestBed.inject(ContentPublicationApi);
    const http = TestBed.inject(HttpTestingController);
    const rejected = jest.fn();
    api.publicationCheck('p', undefined, { handleForbidden: true }).subscribe({ error: rejected });
    const request = http.expectOne(req => req.method === 'GET');
    expect(request.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    expect(request.request.transferCache).toBe(false);
    request.flush(null, { status: 403, statusText: 'Forbidden' });
    expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
  });

  it('sends image versions on language scheduling with caller-handled 403', () => {
    const http = TestBed.inject(HttpTestingController);
    const publishedAt = '2099-03-04T10:00:00Z';
    TestBed.inject(ContentLanguagesApi)
      .change('p', 'de', {
        to: 'scheduled',
        publishAt: publishedAt,
        version: 3,
        releaseMedia,
      })
      .subscribe();
    const request = http.expectOne('/api/admin/content/p/languages/de/state');
    expect(request.request.body).toEqual({
      to: 'scheduled',
      publishAt: publishedAt,
      version: 3,
      releaseMedia,
    });
    expect(request.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    request.flush({ languages: [] });
  });
});
