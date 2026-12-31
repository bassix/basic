import { HttpEventType, provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { ApiClient, MUTATION_DEADLINE_MS } from './api-client';
import { ApiError } from './api-error';
import { provideApi } from './provide-api';

describe('ApiClient', () => {
  let http: HttpTestingController;
  let client: ApiClient;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideApi(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(ApiClient);
  });

  afterEach(() => http.verify());

  it.each(['post', 'patch', 'put', 'delete', 'deleteBody', 'upload'] as const)(
    'ends a pending %s at the shared deadline without retrying or leaking request data',
    method => {
      jest.useFakeTimers();
      try {
        const request =
          method === 'upload'
            ? client.upload('/api/x', new File(['private-body'], 'private-name.txt'))
            : method === 'delete'
              ? client.delete('/api/x')
              : client[method]('/api/x', { value: 'private-body' });
        const failed = jest.fn<void, [unknown]>();
        request.subscribe({ error: failed });
        const pending = http.expectOne('/api/x');
        jest.advanceTimersByTime(MUTATION_DEADLINE_MS - 1);
        expect(failed).not.toHaveBeenCalled();
        expect(pending.cancelled).toBe(false);
        if (method === 'upload') {
          pending.event({ type: HttpEventType.UploadProgress, loaded: 1, total: 10 });
        }
        jest.advanceTimersByTime(1);
        expect(pending.cancelled).toBe(true);
        expect(failed).toHaveBeenCalledTimes(1);
        const error: unknown = failed.mock.calls[0]?.[0];
        expect(error).toBeInstanceOf(ApiError);
        expect(error).toMatchObject({ status: 0, code: 'mutation_timeout', violations: [] });
        expect(JSON.stringify(error)).not.toMatch(/private|\/api\/x/);
        http.expectNone('/api/x');
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('clears the deadline after success and does not apply the mutation deadline to reads', () => {
    jest.useFakeTimers();
    try {
      const failed = jest.fn();
      const next = jest.fn();
      client.put('/api/write', {}).subscribe({ next, error: failed });
      http.expectOne('/api/write').flush({ saved: true });
      expect(next).toHaveBeenCalledWith({ saved: true });
      expect(jest.getTimerCount()).toBe(0);
      client.get('/api/read').subscribe({ next, error: failed });
      const read = http.expectOne('/api/read');
      jest.advanceTimersByTime(MUTATION_DEADLINE_MS);
      expect(read.cancelled).toBe(false);
      read.flush({ value: 'read' });
      expect(next).toHaveBeenLastCalledWith({ value: 'read' });
      expect(failed).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('retains only a supported language for a refused duplicate taxonomy name', async () => {
    expect((await failure(409, { code: 'name_taken', locale: 'pl', name: 'private' })).locale).toBe(
      'pl',
    );
    expect((await failure(409, { code: 'name_taken', locale: '<script>' })).locale).toBe(undefined);
    expect((await failure(422, { code: 'name_taken', locale: 'en' })).locale).toBe(undefined);
  });

  async function failure(
    status: number,
    body: Parameters<TestRequest['flush']>[0],
    headers: Record<string, string> = {},
  ): Promise<ApiError> {
    const result = firstValueFrom(client.get('/api/x')).then(
      () => {
        throw new Error('the request should have failed');
      },
      (error: unknown) => error,
    );

    http.expectOne('/api/x').flush(body, { status, statusText: 'Error', headers });

    const error = await result;

    expect(error).toBeInstanceOf(ApiError);

    return error as ApiError;
  }

  it('gets the path with the query parameters and returns the body', async () => {
    const result = firstValueFrom(
      client.get<{ name: string }>('/api/operator', { kind: 'email', n: 2 }),
    );
    const request = http.expectOne(item => item.url === '/api/operator');

    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('kind')).toBe('email');
    expect(request.request.params.get('n')).toBe('2');
    request.flush({ name: 'Ada Studio' });

    await expect(result).resolves.toEqual({ name: 'Ada Studio' });
  });

  it('uses the transfer cache unless a call opts out', () => {
    void firstValueFrom(client.get('/api/a'));
    void firstValueFrom(client.get('/api/b', {}, { cache: false }));

    expect(http.expectOne('/api/a').request.transferCache).toBe(true);
    expect(http.expectOne('/api/b').request.transferCache).toBe(false);
  });

  it('maps a problem response to the status, the code of the body and Retry-After in seconds', async () => {
    const error = await failure(
      429,
      { type: 'about:blank', title: 'Too many requests', status: 429, code: 'rate_limited' },
      { 'Retry-After': '120' },
    );

    expect(error.status).toBe(429);
    expect(error.code).toBe('rate_limited');
    expect(error.retryAfter).toBe(120);
  });

  it('leaves code and retryAfter out when the response has none', async () => {
    const error = await failure(500, 'Internal Server Error');

    expect(error.status).toBe(500);
    expect(error.code).toBeUndefined();
    expect(error.retryAfter).toBeUndefined();
  });

  it('reads the code from a JSON text body and ignores a Retry-After that is not a number of seconds', async () => {
    const error = await failure(503, '{"code":"store_unavailable"}', {
      'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT',
    });

    expect(error.code).toBe('store_unavailable');
    expect(error.retryAfter).toBeUndefined();
  });

  it('maps a transport failure to status 0', async () => {
    const result = firstValueFrom(client.get('/api/x')).catch((error: unknown) => error);

    http.expectOne('/api/x').error(new ProgressEvent('error'));
    const error = await result;

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(0);
  });

  it('keeps the URL and the query out of the error', async () => {
    const result = firstValueFrom(client.get('/api/x', { sig: 'secret-signature' })).catch(
      (error: unknown) => error as ApiError,
    );

    http.expectOne(item => item.url === '/api/x').flush(null, { status: 422, statusText: 'x' });

    const error = (await result) as ApiError;

    expect(`${error.message} ${JSON.stringify(error)}`).not.toContain('secret-signature');
  });

  it.each([
    'known',
    'erased',
    'suppressed',
    'not_after_from',
    'language_in_use',
    'trash',
    'unavailable',
    'duplicate',
    'unknown',
  ])('keeps the violation %s without response diagnostics', async code => {
    const error = await failure(409, {
      code: 'state_conflict',
      violations: [{ field: 'email', code, value: 'private@example.invalid' }],
      detail: 'private diagnostic',
    });
    expect(error.violations).toEqual([{ field: 'email', code }]);
    expect(JSON.stringify(error)).not.toContain('private');
  });
});

describe('ApiClient.post', () => {
  let http: HttpTestingController;
  let client: ApiClient;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideApi(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(ApiClient);
  });

  afterEach(() => http.verify());

  it('posts the body as JSON', async () => {
    const result = firstValueFrom(client.post<{ status: string }>('/api/contact', { name: 'Jo' }));
    const request = http.expectOne('/api/contact');

    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Content-Type')).toBe('application/json');
    expect(request.request.body).toEqual({ name: 'Jo' });
    request.flush({ status: 'accepted' }, { status: 202, statusText: 'Accepted' });

    await expect(result).resolves.toEqual({ status: 'accepted' });
  });

  it('keeps the violations of a validation problem as field and code, nothing else', async () => {
    const result = firstValueFrom(
      client.post('/api/contact', { name: 'J', email: 'secret@example.org' }),
    ).catch((error: unknown) => error as ApiError);

    http.expectOne('/api/contact').flush(
      {
        type: 'about:blank',
        title: 'Unprocessable Content',
        status: 422,
        code: 'validation',
        violations: [
          { field: 'name', code: 'too_short' },
          { field: 'extra.company', code: 'required' },
          { field: 'email', code: 'invalid', value: 'secret@example.org' },
          { field: 'kind', code: 'immutable', value: 'private-kind-value' },
          {
            field: 'translations.de.slug',
            code: 'parent_language',
            message: 'untrusted-parent-message',
            value: 'private-parent-value',
          },
          {
            field: 'translations.fr.slug',
            code: 'parent_language_unknown',
            message: 'untrusted-parent-detail',
          },
          { field: '<script>', code: 'invalid' },
          { field: 'message', code: 'Nope, wrong: secret@example.org' },
          'junk',
        ],
      },
      { status: 422, statusText: 'Unprocessable Content' },
    );
    const error = (await result) as ApiError;

    expect(error.status).toBe(422);
    expect(error.code).toBe('validation');
    expect(error.violations).toEqual([
      { field: 'name', code: 'too_short' },
      { field: 'extra.company', code: 'required' },
      { field: 'email', code: 'invalid' },
      { field: 'kind', code: 'immutable' },
      { field: 'translations.de.slug', code: 'parent_language' },
    ]);
    // the error holds none of the submitted values and none of the server's words
    expect(JSON.stringify(error)).not.toMatch(
      /secret|example\.org|Nope|script|Unprocessable|private-kind-value|untrusted-parent|private-parent|parent_language_unknown/,
    );
  });

  it('keeps the deep field path and the code of a refused block value', async () => {
    const result = firstValueFrom(client.put('/api/admin/blog/posts/1', {})).catch(
      (error: unknown) => error as ApiError,
    );

    http.expectOne('/api/admin/blog/posts/1').flush(
      {
        code: 'validation',
        violations: [
          { field: 'blocks.1.translations.en.cards.0.href', code: 'invalid_link' },
          { field: 'blocks.0.shared.media', code: 'invalid_media' },
          { field: 'blocks.0.shared.<script>', code: 'invalid_media' },
          { propertyPath: 'contents[2].contentId', code: 'unavailable' },
          { propertyPath: 'contents[2].blocks[1].translations[de].body', code: 'required' },
          { propertyPath: 'contents[200].contentId', code: 'unavailable' },
        ],
      },
      { status: 422, statusText: 'Unprocessable Content' },
    );
    const error = (await result) as ApiError;

    expect(error.violations).toEqual([
      { field: 'blocks.1.translations.en.cards.0.href', code: 'invalid_link' },
      { field: 'blocks.0.shared.media', code: 'invalid_media' },
      { field: 'contents.2.contentId', code: 'unavailable' },
      { field: 'contents.2.blocks.1.translations.de.body', code: 'required' },
    ]);
  });

  it('names the entry of a route collision by path and id and drops anything else', async () => {
    const run = async (violation: unknown): Promise<ApiError> => {
      const result = firstValueFrom(client.post('/api/admin/pages', {})).catch(
        (error: unknown) => error as ApiError,
      );
      http
        .expectOne('/api/admin/pages')
        .flush(
          { status: 422, code: 'validation', violations: [violation] },
          { status: 422, statusText: 'Unprocessable Content' },
        );
      return (await result) as ApiError;
    };

    const named = await run({
      field: 'slugs',
      code: 'route_collision',
      path: 'newsletter/confirm',
      id: '0f1e2d3c-0000-4000-8000-000000000001',
    });
    expect(named.pageRoute).toBe('route_collision');
    expect(named.routeConflict).toEqual({
      path: 'newsletter/confirm',
      id: '0f1e2d3c-0000-4000-8000-000000000001',
    });

    const smuggled = await run({
      field: 'slugs',
      code: 'route_collision',
      path: '<b>x</b>',
      id: 'abc',
    });
    expect(smuggled.pageRoute).toBe('route_collision');
    expect(smuggled.routeConflict).toBeUndefined();
  });

  it('has no violations when the problem carries none', async () => {
    const result = firstValueFrom(client.post('/api/contact', {})).catch(
      (error: unknown) => error as ApiError,
    );

    http
      .expectOne('/api/contact')
      .flush({ code: 'token_expired' }, { status: 422, statusText: 'Unprocessable Content' });
    const error = (await result) as ApiError;

    expect(error.code).toBe('token_expired');
    expect(error.violations).toEqual([]);
  });
});

describe('media conflict parsing', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }),
  );
  afterEach(() => TestBed.inject(HttpTestingController).verify());
  async function failure(
    status: number,
    body: Parameters<TestRequest['flush']>[0],
  ): Promise<ApiError> {
    const result = firstValueFrom(TestBed.inject(ApiClient).get('/api/admin/media')).catch(
      (error: unknown) => error,
    );
    TestBed.inject(HttpTestingController).expectOne('/api/admin/media').flush(body, {
      status,
      statusText: 'Conflict',
    });
    const error = await result;
    if (!(error instanceof ApiError)) throw new Error('Expected a safe API error');
    return error;
  }
  const postId = '00000000-0000-4000-8000-000000000765';
  it.each([
    ['blog_post', '/admin/content/' + postId],
    ['blog_post', '/admin/blog/' + postId],
    ['page', '/admin/content/pages/' + postId],
    ['content', null],
  ])('keeps %s usages with destination %s in file and folder conflicts', async (type, href) => {
    const items = [{ type, id: postId, label: 'Referenced here', href }];
    const assets = [{ id: postId, items, revision: 'a'.repeat(64) }];
    const error = await failure(409, { code: 'in_use', items, assets });
    expect(error.media?.items).toEqual(items);
    expect(error.media?.assets).toEqual(assets);
  });
  it('accepts only the fixed site settings usage', async () => {
    const usage = {
      type: 'site_settings',
      id: '1',
      label: 'Default share image',
      href: '/admin/settings/identity',
    };
    const items = [
      usage,
      { ...usage, id: '2' },
      { ...usage, type: 'page' },
      { ...usage, href: usage.href + '?edit' },
      { ...usage, href: 'https://foreign.invalid' + usage.href },
    ];
    expect((await failure(409, { items })).media?.items).toEqual([usage]);
  });
  it.each(['content', 'blog'])('rejects unsafe or mismatched post links under %s', async path => {
    const base = '/admin/' + path + '/';
    const items = [
      base + '00000000-0000-4000-8000-000000000766',
      'https://foreign.invalid' + base + postId,
      '//foreign.invalid' + base + postId,
      'javascript:alert(1)',
      base + '../' + path + '/' + postId,
      base + postId + '?edit',
      base + postId + '#fragment',
      '/admin/content/pages/' + postId,
    ].map(href => ({ type: 'blog_post', id: postId, label: 'Unsafe', href }));
    expect((await failure(409, { code: 'in_use', items })).media?.items).toEqual([]);
  });
  it('keeps validated media conflict previews and revisions while dropping diagnostics and unsafe links', async () => {
    const id = '00000000-0000-4000-8000-000000000765';
    const revision = 'a'.repeat(64);
    const usage = { type: 'blog_post', id, label: 'Using post', href: '/admin/blog/' + id };
    const pageUsage = { type: 'page', id, label: 'Using page', href: '/admin/pages' };
    const editorUsage = { ...pageUsage, href: '/admin/content/pages/' + id };
    const oldUsage = { ...pageUsage, href: '/admin/editorial/pages/' + id };
    const unusedContent = { type: 'content', id, label: 'Unused content', href: null };
    const error = await failure(409, {
      code: 'in_use',
      detail: 'private diagnostic canary',
      currentVersion: 4,
      revision,
      usageRevision: revision,
      contentRevision: revision,
      assetCount: 2,
      items: [
        usage,
        pageUsage,
        editorUsage,
        oldUsage,
        { ...editorUsage, href: '/admin/content/pages/other' },
        unusedContent,
        { ...unusedContent, href: '/admin/editorial/pages/' + id },
        { ...editorUsage, href: '/admin/editorial/pages/other' },
        { ...usage, href: 'javascript:secret()' },
        { ...pageUsage, href: '//foreign.invalid/admin/pages' },
      ],
      assets: [{ id, items: [usage], revision, diagnostics: 'private diagnostic canary' }],
      childFolders: [{ id, name: 'Child', internalPath: 'private diagnostic canary' }],
      collisionRenames: [{ id, name: 'Child', newName: 'Child (2)' }],
    });
    expect(error.media).toMatchObject({
      currentVersion: 4,
      revision,
      usageRevision: revision,
      contentRevision: revision,
      items: [usage, pageUsage, editorUsage, oldUsage, unusedContent],
      assets: [{ id, items: [usage], revision }],
      childFolders: [{ id, name: 'Child' }],
      collisionRenames: [{ id, name: 'Child', newName: 'Child (2)' }],
    });
    expect(JSON.stringify(error)).not.toContain('private diagnostic canary');
    expect(JSON.stringify(error)).not.toContain('javascript:');
    const invalid = await failure(409, {
      code: '<script>canary</script>',
      currentVersion: -1,
      revision: 'secret',
      assetCount: 'two',
      items: null,
    });
    expect(invalid.code).toBeUndefined();
    expect(invalid.media?.revision).toBeUndefined();
    expect(invalid.media?.currentVersion).toBeUndefined();
    expect(invalid.media?.assetCount).toBeUndefined();
  });
});
