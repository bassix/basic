import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import {
  contentQuery,
  editorialListView,
} from '../../../../features/admin-layout/editorial-list-data';

import { ContentAdministrationApi } from './content-administration';

it('keeps contents reads private, encodes ids and sends versioned lifecycle and bulk bodies through the client', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const api = TestBed.inject(ContentAdministrationApi);
  const http = TestBed.inject(HttpTestingController);
  api
    .list(
      {
        ...contentQuery(editorialListView('content', () => null, true)),
        search: 'Äpfel & /',
        state: 'draft',
        language: 'fr',
      },
      'de',
    )
    .subscribe();
  const read = http.expectOne(request => request.url === '/api/admin/contents');
  expect(read.request.transferCache).toBe(false);
  expect(read.request.params.get('search')).toBe('Äpfel & /');
  expect(read.request.params.get('state')).toBe('draft');
  expect(read.request.params.get('language')).toBe('fr');
  expect(read.request.params.get('locale')).toBe('de');
  read.flush({ items: [], total: 0, activeTotal: 0, trashTotal: 0, page: 1, pages: 1 });
  api.trashCheck('id/?', 'de').subscribe();
  const check = http.expectOne('/api/admin/contents/id%2F%3F/trash-check?locale=de');
  expect(check.request.transferCache).toBe(false);
  check.flush({ usedOnCount: 0, usedOn: [] });
  api.change({ id: 'id/?', version: 3 }, 'delete').subscribe();
  const remove = http.expectOne('/api/admin/contents/id%2F%3F');
  expect(remove.request.method).toBe('DELETE');
  expect(remove.request.headers.get('Content-Type')).toBe('application/json');
  expect(remove.request.body).toEqual({ version: 3 });
  remove.flush({ id: 'id/?', changed: true, reason: null });
  api.bulk('restore', [{ id: 'one', version: 4 }]).subscribe();
  const bulk = http.expectOne('/api/admin/contents/bulk');
  expect(bulk.request.body).toEqual({ action: 'restore', items: [{ id: 'one', version: 4 }] });
  bulk.flush({ items: [] });
  http.verify();
});
