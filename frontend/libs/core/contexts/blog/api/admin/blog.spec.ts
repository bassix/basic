import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { CALLER_HANDLES_FORBIDDEN } from '../../../../api/api-client';

import { type AdminBlogPost, BlogAdminApi, type BlogPostChange } from './blog';

const change: BlogPostChange = {
  status: 'draft',
  publishedAt: null,
  teaserMediaId: null,
  translations: [],
};

describe('BlogAdminApi contracts', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }),
  );
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('keeps private reads out of transfer caching and encodes ids', () => {
    const api = TestBed.inject(BlogAdminApi);
    const http = TestBed.inject(HttpTestingController);
    api.get('a/b?').subscribe();
    const post = http.expectOne('/api/admin/blog/posts/a%2Fb%3F');
    expect(post.request.transferCache).toBe(false);
    expect(post.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(false);
    post.flush({});
    api.categories().subscribe();
    const categories = http.expectOne('/api/admin/blog/categories');
    expect(categories.request.transferCache).toBe(false);
    categories.flush({ items: [] });
  });

  it('keeps refused bulk preflight reads with the caller without transfer caching', () => {
    const api = TestBed.inject(BlogAdminApi);
    const http = TestBed.inject(HttpTestingController);
    const rejected = jest.fn();
    api.get('p', { handleForbidden: true }).subscribe({ error: rejected });
    const request = http.expectOne(req => req.method === 'GET');
    expect(request.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    expect(request.request.transferCache).toBe(false);
    request.flush(null, { status: 403, statusText: 'Forbidden' });
    expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
  });

  it('keeps placement separate from republication and sends the selected listing', () => {
    const api = TestBed.inject(BlogAdminApi);
    const http = TestBed.inject(HttpTestingController);
    api.showInBlog('p', 'l').subscribe();
    const placement = http.expectOne('/api/admin/blog/posts/p/publish');
    expect(placement.request.body).toEqual({ placementOnly: true, listingId: 'l' });
    placement.flush({});
    api.publish('p', true, [], 'l').subscribe();
    const publish = http.expectOne('/api/admin/blog/posts/p/publish');
    expect(publish.request.body).toEqual({ releaseMedia: [], listingId: 'l' });
    publish.flush({});
  });

  it('sends image versions on publish and legacy schedule PUT, with caller-handled 403', () => {
    const api = TestBed.inject(BlogAdminApi);
    const http = TestBed.inject(HttpTestingController);
    const releaseMedia = [{ id: '00000000-0000-4000-8000-000000000101', version: 4 }];
    api.publish('p', true, releaseMedia).subscribe();
    let request = http.expectOne('/api/admin/blog/posts/p/publish');
    expect(request.request.body).toEqual({ releaseMedia });
    expect(request.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    request.flush({});
    const change = {
      status: 'published' as const,
      publishedAt: '2099-03-04T10:00:00Z',
      teaserMediaId: null,
      translations: [],
      releaseMedia,
    };
    api.save('p', change).subscribe();
    request = http.expectOne('/api/admin/blog/posts/p');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual(change);
    expect(request.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    request.flush({});
  });

  it('sends full replacements and uses separate publication and delete operations', () => {
    const api = TestBed.inject(BlogAdminApi);
    const http = TestBed.inject(HttpTestingController);
    api.save(null, change).subscribe();
    const create = http.expectOne('/api/admin/blog/posts');
    expect(create.request.method).toBe('POST');
    expect(create.request.body).toEqual(change);
    create.flush({});
    api.save('p', change).subscribe();
    const update = http.expectOne('/api/admin/blog/posts/p');
    expect(update.request.method).toBe('PUT');
    expect(update.request.body).toEqual(change);
    update.flush({});
    for (const published of [true, false]) {
      api.publish('p', published).subscribe();
      const action = http.expectOne(
        `/api/admin/blog/posts/p/${published ? 'publish' : 'withdraw'}`,
      );
      expect(action.request.method).toBe('POST');
      action.flush({});
    }
    api.remove('p').subscribe();
    const remove = http.expectOne('/api/admin/blog/posts/p');
    expect(remove.request.method).toBe('DELETE');
    remove.flush(null);
  });

  it('sends all filters to the server and preserves its pagination and total', () => {
    const api = TestBed.inject(BlogAdminApi);
    const http = TestBed.inject(HttpTestingController);
    const result = jest.fn();
    const post: AdminBlogPost = { ...change, version: 1, id: 'p', categoryIds: ['c'] };
    api
      .browse({
        page: 3,
        status: 'scheduled',
        category: 'c',
        language: 'fr',
        tag: 't',
        q: 'Über 100%_guide',
      })
      .subscribe(result);
    const request = http.expectOne(req => req.url === '/api/admin/blog/posts');
    expect(request.request.params.keys()).toEqual([
      'page',
      'status',
      'category',
      'language',
      'tag',
      'q',
    ]);
    expect(
      Object.fromEntries(
        request.request.params.keys().map(key => [key, request.request.params.get(key)]),
      ),
    ).toEqual({
      page: '3',
      status: 'scheduled',
      category: 'c',
      language: 'fr',
      tag: 't',
      q: 'Über 100%_guide',
    });
    expect(request.request.transferCache).toBe(false);
    const response = { items: [post], total: 52, page: 3, pages: 6 };
    request.flush(response);
    expect(result).toHaveBeenCalledWith(response);
  });

  it('omits empty filters without collecting the remaining server pages', () => {
    const api = TestBed.inject(BlogAdminApi);
    const http = TestBed.inject(HttpTestingController);
    api.browse({ page: 2, status: '', category: '', language: '', tag: '', q: '' }).subscribe();
    const request = http.expectOne('/api/admin/blog/posts?page=2');
    request.flush({ items: [], total: 40, page: 2, pages: 4 });
  });
  it('encodes lifecycle ids, sends only the current version and returns a restored draft', () => {
    const api = TestBed.inject(BlogAdminApi);
    const http = TestBed.inject(HttpTestingController);
    const restored = jest.fn();
    api.trash('page/id?', 7).subscribe();
    const trash = http.expectOne('/api/admin/blog/posts/page%2Fid%3F/trash');
    expect(trash.request.method).toBe('POST');
    expect(trash.request.body).toEqual({ version: 7 });
    expect(trash.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    trash.flush({ id: 'page/id?', version: 8, trashed: true });
    api.restore('page/id?', 8).subscribe(restored);
    const restore = http.expectOne('/api/admin/blog/posts/page%2Fid%3F/restore');
    expect(restore.request.method).toBe('POST');
    expect(restore.request.body).toEqual({ version: 8 });
    expect(restore.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    const draft: AdminBlogPost = {
      ...change,
      id: 'page/id?',
      version: 9,
      trashed: false,
      categoryIds: [],
      publicationState: 'draft',
    };
    restore.flush(draft);
    expect(restored).toHaveBeenCalledWith(draft);
    api.remove('page/id?').subscribe();
    const purge = http.expectOne('/api/admin/blog/posts/page%2Fid%3F');
    expect(purge.request.method).toBe('DELETE');
    expect(purge.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    purge.flush(null, { status: 204, statusText: 'No Content' });
  });
});
