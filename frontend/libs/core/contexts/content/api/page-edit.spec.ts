import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { PageEditApi } from './page-edit';

it('checks one item without transferring private permissions into SSR state', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  TestBed.inject(PageEditApi).check({ kind: 'content', id: 'record/id', locale: 'de' }).subscribe();
  const http = TestBed.inject(HttpTestingController);
  const request = http.expectOne('/api/admin/page-edit/content/record%2Fid');
  expect(request.request.method).toBe('GET');
  expect(request.request.transferCache).toBe(false);
  request.flush({ allowed: true, entryId: null, root: null });
  http.verify();
});

it('checks a v4 page with its neutral permission probe', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const http = TestBed.inject(HttpTestingController);
  TestBed.inject(PageEditApi).check({ kind: 'page', id: 'page-id', locale: 'en' }).subscribe();
  http
    .expectOne('/api/admin/page-edit/page/page-id')
    .flush({ allowed: true, entryId: 'entry', root: 'nav:main' });
  http.verify();
});
