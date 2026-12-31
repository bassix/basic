import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { ApiClient } from '../../../../api/api-client';

import { type EditorPageChoices, EditorPagesApi } from './editor-pages';

let api: EditorPagesApi;
let http: HttpTestingController;
beforeEach(() => {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), ApiClient],
  });
  api = TestBed.inject(EditorPagesApi);
  http = TestBed.inject(HttpTestingController);
});
afterEach(() => http.verify());

it('loads exactly twenty-five choices with encoded search and no SSR transfer cache', () => {
  const search = 'Pages / ? & + ä';
  api.choices(search, 2).subscribe();
  const request = http.expectOne(answer => answer.url === '/api/admin/pages/choices');
  expect(request.request.method).toBe('GET');
  expect(request.request.transferCache).toBe(false);
  expect(request.request.params.keys().sort()).toEqual(['page', 'pageSize', 'search']);
  const query = new URL(request.request.urlWithParams, 'https://example.invalid').searchParams;
  expect(query.get('search')).toBe(search);
  expect(query.get('page')).toBe('2');
  expect(query.get('pageSize')).toBe('25');
  request.flush({ items: [], total: 0, page: 2, pages: 2 });
});

it('encodes every selected ID as a query value and accepts a bounded twenty-ID read without transfer caching', () => {
  const ids = Array.from({ length: 20 }, (_, index) => 'page/' + index + '?q=a&b=+');
  api.selectedChoices(ids).subscribe();
  const request = http.expectOne(answer => answer.url === '/api/admin/pages/choices');
  expect(request.request.method).toBe('GET');
  expect(request.request.transferCache).toBe(false);
  const address = new URL(request.request.urlWithParams, 'https://example.invalid');
  expect(address.pathname).toBe('/api/admin/pages/choices');
  expect([...address.searchParams.keys()]).toHaveLength(20);
  expect(ids.map((_, index) => address.searchParams.get(`ids[${index}]`))).toEqual(ids);
  expect(request.request.params.has('pageSize')).toBe(false);
  request.flush({ items: [], total: 0, page: 1, pages: 1 });
});

it('keeps an empty selection local and rejects more than twenty IDs without truncating or requesting', () => {
  let result: EditorPageChoices | undefined;
  api.selectedChoices([]).subscribe(value => {
    result = value;
  });
  expect(result).toEqual({ items: [], total: 0, page: 1, pages: 1 });
  expect(() =>
    api.selectedChoices(Array.from({ length: 21 }, (_, index) => 'page-' + index)),
  ).toThrow(RangeError);
  http.expectNone(answer => answer.url === '/api/admin/pages/choices');
});

it('copies only the confirmed version, destination and shared IDs in placement order', () => {
  const entry = { root: 'main', parentId: 'parent', beforeId: null };
  const source = {
    id: 'source/?',
    version: 4,
    publishedAt: '2031-02-01T10:00:00Z',
    contents: [
      { contentId: 'z', usedOnCount: 2 },
      { contentId: 'own', usedOnCount: 1 },
      { contentId: 'a', usedOnCount: 3 },
    ],
  };
  const next = jest.fn();
  api.copy(source, entry).subscribe(next);
  const request = http.expectOne('/api/admin/pages/source%2F%3F/copy');
  expect(request.request.method).toBe('POST');
  expect(request.request.body).toEqual({ entry, version: 4, sharedIds: ['z', 'a'] });
  request.flush({ id: 'draft' });
  expect(next).toHaveBeenCalledWith({ id: 'draft' });
});

it('returns a sharing conflict without silently retrying an unconfirmed copy', () => {
  const error = jest.fn();
  api
    .copy(
      { id: 'source', version: 1, contents: [] },
      { root: 'main', parentId: null, beforeId: null },
    )
    .subscribe({ error });
  const request = http.expectOne('/api/admin/pages/source/copy');
  expect(request.request.body).toMatchObject({ sharedIds: [] });
  request.flush({ code: 'version_conflict' }, { status: 409, statusText: 'Conflict' });
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
  http.expectNone('/api/admin/pages/source/copy');
});
