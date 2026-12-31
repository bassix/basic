import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { makeStateKey, TransferState } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import {
  type AdminNavigation,
  AdminNavigationApi,
  NavigationApi,
  PAGES_EDITOR,
  type PublicNavigation,
} from './navigation';

it.each([false, true])(
  'retains attached trash markers in each private root projection (Pages=%s)',
  pages => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: PAGES_EDITOR, useValue: pages },
      ],
    });
    const api = TestBed.inject(AdminNavigationApi);
    const http = TestBed.inject(HttpTestingController);
    const received = jest.fn();
    for (const root of ['nav:main', 'nav:footer']) {
      api.get(root).subscribe(received);
      const request = http.expectOne(
        req =>
          req.url === '/api/admin/' + (pages ? 'pages' : 'navigation') &&
          req.params.get('root') === root,
      );
      expect(request.request.method).toBe('GET');
      expect(request.request.transferCache).toBe(false);
      const response: AdminNavigation = {
        revision: 1,
        items: [
          {
            id: root,
            parentId: null,
            sortOrder: 2,
            depth: 0,
            labels: { en: 'Saved page' },
            target: { type: 'managed', value: 'p' },
            visible: true,
            newTab: false,
            contentTrashed: true,
          },
        ],
        pages: [],
        categories: [],
        preview: [],
      };
      request.flush(response);
      expect(received).toHaveBeenLastCalledWith(response);
    }
    http.verify();
  },
);

it.each([false, true])(
  'carries explicit saved-selection consent and separate URL consent on confirmed deletion (Pages=%s)',
  pages => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: PAGES_EDITOR, useValue: pages },
      ],
    });
    const api = TestBed.inject(AdminNavigationApi);
    const http = TestBed.inject(HttpTestingController);
    api
      .remove('selected', 7, 'nav:footer', { routesRevision: 'catalog', confirmPaths: false })
      .subscribe();
    const request = http.expectOne(req =>
      req.url.startsWith('/api/admin/' + (pages ? 'pages' : 'navigation') + '/selected?'),
    );
    expect(request.request.method).toBe('DELETE');
    const params = new URL(request.request.url, 'https://example.invalid').searchParams;
    expect(params.get('confirm')).toBe('true');
    expect(params.get('confirmMembershipRemoval')).toBe('true');
    expect(params.get('confirmPaths')).toBe('false');
    expect(params.get('routesRevision')).toBe('catalog');
    expect(params.get('revision')).toBe('7');
    request.flush(null, { status: 204, statusText: 'No Content' });
    http.verify();
  },
);

it('carries saved-selection consent with the exact acknowledged root preview tokens', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const api = TestBed.inject(AdminNavigationApi);
  const http = TestBed.inject(HttpTestingController);
  const preview = {
    key: 'nav:custom:one',
    mode: 'delete' as const,
    revision: 4,
    treeRevision: 9,
    usageRevision: 'a'.repeat(64),
    entryCount: 2,
    bound: false,
    initialized: true,
  };
  api.removeRoot(preview).subscribe();
  const request = http.expectOne('/api/admin/navigation/roots/nav%3Acustom%3Aone/remove');
  expect(request.request.method).toBe('POST');
  expect(request.request.body).toEqual({
    revision: 4,
    treeRevision: 9,
    usageRevision: 'a'.repeat(64),
    confirm: true,
    confirmMembershipRemoval: true,
  });
  request.flush({ revision: 5, items: [] });
  http.verify();
});

it('answers the public navigation from the state the server handed over, without a request', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const handed = { initialized: true, items: [], footer: [] };
  TestBed.inject(TransferState).set(makeStateKey<PublicNavigation>('bx-navigation'), handed);
  let received: unknown = null;

  TestBed.inject(NavigationApi)
    .get()
    .subscribe(navigation => (received = navigation));

  expect(received).toEqual(handed);
  TestBed.inject(HttpTestingController).verify();
});
