import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { PAGE_LIST_DEFAULT, PageAdministrationApi } from './page-administration';

it('keeps the combined language/state query private and sends versioned deletes and bulk consent as JSON', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const api = TestBed.inject(PageAdministrationApi);
  const http = TestBed.inject(HttpTestingController);
  api
    .list({ ...PAGE_LIST_DEFAULT, search: 'C++ & /', state: 'draft', language: 'fr' }, 'de')
    .subscribe();
  const read = http.expectOne(request => request.url === '/api/admin/pages');
  expect(read.request.transferCache).toBe(false);
  expect(read.request.params.get('state')).toBe('draft');
  expect(read.request.params.get('language')).toBe('fr');
  expect(read.request.params.get('search')).toBe('C++ & /');
  expect(read.request.params.get('locale')).toBe('de');
  read.flush({ items: [], total: 0, activeTotal: 0, trashTotal: 0, page: 1, pages: 1 });
  api
    .change({ id: 'id/?', version: 3, publicationRevision: 'selected' }, 'delete', true)
    .subscribe();
  const remove = http.expectOne('/api/admin/pages/id%2F%3F');
  expect(remove.request.method).toBe('DELETE');
  expect(remove.request.headers.get('Content-Type')).toBe('application/json');
  expect(remove.request.body).toEqual({
    version: 3,
    publicationRevision: 'selected',
    confirmPaths: true,
  });
  remove.flush({ id: 'id/?', changed: true, reason: null });
  api.bulk('restore', [{ id: 'one', version: 4, publicationRevision: 'other' }]).subscribe();
  const bulk = http.expectOne('/api/admin/pages/bulk');
  expect(bulk.request.body).toEqual({
    action: 'restore',
    items: [{ id: 'one', version: 4, publicationRevision: 'other' }],
    confirmPaths: false,
  });
  bulk.flush({ items: [] });
  api
    .list({ ...PAGE_LIST_DEFAULT, type: 'post', category: 'news', tag: 'local' }, 'pl')
    .subscribe();
  const posts = http.expectOne(request => request.url === '/api/admin/pages');
  expect(posts.request.params.get('category')).toBe('news');
  expect(posts.request.params.get('tag')).toBe('local');
  posts.flush({ items: [], total: 0, activeTotal: 0, trashTotal: 0, page: 1, pages: 1 });
  const items = [
    {
      id: 'one',
      version: 4,
      locale: 'pl' as const,
      revision: 1,
      checkRevision: 'a'.repeat(64),
      releaseMedia: [{ id: 'teaser', version: 2 }],
    },
  ];
  api.publish(items).subscribe();
  const publish = http.expectOne('/api/admin/pages/bulk');
  expect(publish.request.body).toEqual({
    action: 'publish',
    items: [{ ...items[0], releaseMedia: { teaser: 2 } }],
  });
  publish.flush({ items: [{ id: 'one', changed: true, reason: null }] });
  http.verify();
});
