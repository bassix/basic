import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { AdminCommentsApi } from './admin-comments';

it('keeps private reads out of transfer cache and sends each observed state with mutations', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const api = TestBed.inject(AdminCommentsApi);
  const http = TestBed.inject(HttpTestingController);
  api.list({ view: 'trash', page: 2 }).subscribe();
  const list = http.expectOne(request => request.url === '/api/admin/comments');
  expect(list.request.transferCache).toBe(false);
  expect(list.request.params.toString()).toBe('view=trash&page=2');
  list.flush({ items: [], total: 0, page: 2, pages: 2, counts: {} });
  api.detail('selected').subscribe();
  const detail = http.expectOne('/api/admin/comments/selected');
  expect(detail.request.transferCache).toBe(false);
  detail.flush({});
  api.bulk('delete', [{ id: 'selected', status: 'trash' }]).subscribe();
  const changed = http.expectOne('/api/admin/comments/bulk');
  expect(changed.request.body).toEqual({
    action: 'delete',
    items: [{ id: 'selected', status: 'trash' }],
  });
  changed.flush({ items: [] });
  api
    .reply('selected', { message: 'Reply', as: 'own', status: 'pending', approve: true })
    .subscribe();
  const reply = http.expectOne('/api/admin/comments/selected/replies');
  expect(reply.request.body).toEqual({
    message: 'Reply',
    as: 'own',
    status: 'pending',
    approve: true,
  });
  reply.flush({ id: 'reply' });
  http.verify();
});
