import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { BlogTaxonomyApi, type BlogTaxonomyKind } from './blog-taxonomy';

describe('private blog taxonomy contracts', () => {
  it('normalizes the omitted null parent on real detail and write responses', () => {
    const api = TestBed.inject(BlogTaxonomyApi);
    const http = TestBed.inject(HttpTestingController);
    const seen = jest.fn();
    api.get('categories', 'root').subscribe(seen);
    http.expectOne('/api/admin/blog/categories/root').flush({ id: 'root' });
    expect(seen).toHaveBeenLastCalledWith({ id: 'root', parentId: null });
    api.save('categories', null, { parentId: null, translations: [] }).subscribe(seen);
    http.expectOne('/api/admin/blog/categories').flush({ id: 'created' });
    expect(seen).toHaveBeenLastCalledWith({ id: 'created', parentId: null });
    api.get('categories', 'child').subscribe(seen);
    http.expectOne('/api/admin/blog/categories/child').flush({ id: 'child', parentId: 'root' });
    expect(seen).toHaveBeenLastCalledWith({ id: 'child', parentId: 'root' });
  });
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }),
  );
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it.each<BlogTaxonomyKind>(['categories', 'tags'])(
    'keeps %s reads private and uses encoded stable IDs',
    kind => {
      const api = TestBed.inject(BlogTaxonomyApi);
      const http = TestBed.inject(HttpTestingController);
      api.list(kind).subscribe();
      const list = http.expectOne(`/api/admin/blog/${kind}`);
      expect(list.request.transferCache).toBe(false);
      list.flush({ items: [] });
      api.get(kind, 'a/b?').subscribe();
      const detail = http.expectOne(`/api/admin/blog/${kind}/a%2Fb%3F`);
      expect(detail.request.transferCache).toBe(false);
      detail.flush({});
    },
  );

  it('sends explicit root, translations and slug acknowledgement unchanged', () => {
    const api = TestBed.inject(BlogTaxonomyApi);
    const http = TestBed.inject(HttpTestingController);
    const body = {
      parentId: null,
      translations: [{ locale: 'fr' as const, name: 'Atelier', slug: 'atelier' }],
      confirmSlugChanges: true,
    };
    api.save('categories', null, body).subscribe();
    const create = http.expectOne('/api/admin/blog/categories');
    expect(create.request.method).toBe('POST');
    expect(create.request.body).toEqual(body);
    create.flush({});
    api.save('categories', 'c', body).subscribe();
    const update = http.expectOne('/api/admin/blog/categories/c');
    expect(update.request.method).toBe('PUT');
    expect(update.request.body).toEqual(body);
    update.flush({});
  });

  it.each<BlogTaxonomyKind>(['categories', 'tags'])(
    'keeps %s trash reads private and sends the displayed lifecycle revision',
    kind => {
      const api = TestBed.inject(BlogTaxonomyApi);
      const http = TestBed.inject(HttpTestingController);
      api.list(kind, 'a:b', true).subscribe();
      const read = http.expectOne(`/api/admin/blog/${kind}?root=a:b&trash=1`);
      expect(read.request.transferCache).toBe(false);
      read.flush({ items: [] });
      const confirmation = { confirm: true as const, usageRevision: 'a'.repeat(64) };
      for (const action of ['trash', 'restore'] as const) {
        const seen = jest.fn();
        api[action](kind, 'a/b?', confirmation, 'a:b').subscribe(seen);
        const write = http.expectOne(`/api/admin/blog/${kind}/a%2Fb%3F/${action}?root=a%3Ab`);
        expect(write.request.method).toBe('POST');
        expect(write.request.body).toEqual(confirmation);
        write.flush({ id: 'a/b?', trashed: action === 'trash' });
        expect(seen).toHaveBeenCalledWith({
          id: 'a/b?',
          parentId: null,
          trashed: action === 'trash',
        });
      }
    },
  );

  it.each<BlogTaxonomyKind>(['categories', 'tags'])(
    'pages the private %s Trash explicitly without loading its normal view',
    kind => {
      const api = TestBed.inject(BlogTaxonomyApi);
      const http = TestBed.inject(HttpTestingController);
      api.page(kind, { page: 2, size: 20, trash: true }).subscribe();
      const page = http.expectOne(request => request.url === `/api/admin/blog/${kind}`);
      expect(page.request.transferCache).toBe(false);
      expect(
        Object.fromEntries(
          page.request.params.keys().map(key => [key, page.request.params.get(key)]),
        ),
      ).toEqual({
        page: '2',
        size: '20',
        q: '',
        locale: 'en',
        sort: 'name',
        unused: '0',
        trash: '1',
      });
      page.flush({ items: [], total: 0, page: 2, pages: 1, pageSize: 20, unusedCount: 0 });
    },
  );

  it('carries the displayed revision and explicit empty destinations on confirmed deletion', () => {
    const api = TestBed.inject(BlogTaxonomyApi);
    const http = TestBed.inject(HttpTestingController);
    const revision = 'a'.repeat(64);
    api
      .remove('categories', 'c', {
        confirm: true,
        usageRevision: revision,
        reassignTo: null,
        childPolicy: 'reassign',
        childParentId: null,
        confirmSlugChanges: true,
      })
      .subscribe();
    const request = http.expectOne(req => req.url.startsWith('/api/admin/blog/categories/c?'));
    expect(request.request.method).toBe('DELETE');
    expect(
      Object.fromEntries(new URL(request.request.url, 'https://example.invalid').searchParams),
    ).toEqual({
      confirm: 'true',
      usageRevision: revision,
      reassignTo: '',
      childPolicy: 'reassign',
      childParentId: '',
      confirmSlugChanges: 'true',
    });
    expect(request.request.headers.get('Content-Type')).toBe('application/json');
    request.flush(null);
  });

  it('reorders an entire sibling level and merges a tag with current informed confirmation', () => {
    const api = TestBed.inject(BlogTaxonomyApi);
    const http = TestBed.inject(HttpTestingController);
    api.reorder(null, ['second', 'first']).subscribe();
    const reorder = http.expectOne('/api/admin/blog/categories/reorder');
    expect(reorder.request.body).toEqual({ parentId: null, ids: ['second', 'first'] });
    reorder.flush({ items: [] });
    api.merge('source', 'target', 'b'.repeat(64)).subscribe();
    const merge = http.expectOne('/api/admin/blog/tags/source/merge');
    expect(merge.request.body).toEqual({
      targetId: 'target',
      confirm: true,
      usageRevision: 'b'.repeat(64),
    });
    merge.flush({});
  });
});

it('keeps selected-root requests explicit and sends the exact informed removal tokens', () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const api = TestBed.inject(BlogTaxonomyApi),
    http = TestBed.inject(HttpTestingController);
  const key = 'blog:taxonomy:second';
  api.list('categories', key).subscribe();
  const list = http.expectOne('/api/admin/blog/categories?root=blog:taxonomy:second');
  expect(list.request.transferCache).toBe(false);
  list.flush({ items: [] });
  api.save('categories', null, { translations: [] }, key).subscribe();
  const save = http.expectOne('/api/admin/blog/categories?root=blog%3Ataxonomy%3Asecond');
  expect(save.request.method).toBe('POST');
  save.flush({ id: 'created' });
  const preview = {
    key,
    mode: 'delete' as const,
    revision: 7,
    treeRevision: 4,
    usageRevision: 'a'.repeat(64),
    categoryCount: 2,
    postCount: 1,
    membershipCount: 2,
    preservedIds: [],
    removedIds: ['a', 'b'],
    navigationReferenceCount: null,
  };
  api.removeRoot(preview).subscribe();
  const remove = http.expectOne('/api/admin/blog/category-roots/blog%3Ataxonomy%3Asecond/remove');
  expect(remove.request.body).toEqual({
    revision: 7,
    treeRevision: 4,
    usageRevision: 'a'.repeat(64),
    confirm: true,
    acknowledgeLinks: true,
  });
  expect(remove.request.headers.get('Content-Type')).toBe('application/json');
  remove.flush({ revision: 8, items: [] });
  http.verify();
});
