import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';

import { ContentLanguagesApi } from './content-languages';
import { PagePublicationApi } from './page-publication';

it('binds page publication to its checked revision without changing the legacy language request', () => {
  const api = { post: jest.fn(() => of({ languages: [] })), get: jest.fn(() => of({})) };
  TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: api }] });
  const page = TestBed.inject(PagePublicationApi);
  const change = { to: 'published' as const, version: 3, checkRevision: 'a'.repeat(64) };
  page.change('page/one', 'de', change).subscribe();
  TestBed.inject(ContentLanguagesApi)
    .change('old', 'de', { to: 'published', version: 3 })
    .subscribe();
  expect(api.post.mock.calls).toEqual([
    [
      '/api/admin/pages/page%2Fone/languages/de/state',
      { to: 'published', revision: 3, checkRevision: 'a'.repeat(64) },
      { handleForbidden: true },
    ],
    [
      '/api/admin/content/old/languages/de/state',
      { to: 'published', version: 3 },
      { handleForbidden: true },
    ],
  ]);
  page.checkSelection(['first', 'second'], 'fr').subscribe();
  expect(api.post).toHaveBeenLastCalledWith(
    '/api/admin/pages/bulk/publication-check',
    { ids: ['first', 'second'], locale: 'fr' },
    { handleForbidden: true },
  );
  page.publicationCheck('page/one', 'de').subscribe();
  expect(api.get).toHaveBeenCalledWith(
    '/api/admin/pages/page%2Fone/publication-check',
    { locale: 'de' },
    { cache: false },
  );
});
