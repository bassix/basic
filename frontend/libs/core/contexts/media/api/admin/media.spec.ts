import { HttpEventType, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import {
  HttpMediaAdminApi,
  type MediaAsset,
  type MediaUploadEvent,
  mediaPublicNameFrom,
  mediaPublicNameValid,
} from './media';

const ITEM: MediaAsset = {
  id: 'image-1',
  kind: 'image',
  key: null,
  status: 'processing',
  releaseState: 'protected',
  releaseRevision: 0,
  publicUrl: null,
  originalUrl: '/api/admin/media/image-1/original',
  width: null,
  height: null,
  variants: [],
  alt: {},
  title: {},
  version: 3,
};

describe('the public file name as a person types it', () => {
  it.each([
    ['Unser Team 2026', true, 'unser-team-2026'],
    ['  Grüße aus Köln!  ', true, 'gruesse-aus-koeln'],
    ['Grüße aus Köln', false, 'grusse-aus-koln'],
    ['Été à Łódź', false, 'ete-a-lodz'],
    ['Straße & Café', true, 'strasse-cafe'],
    ['Price list.PDF', false, 'price-list'],
    ['--a__b--', false, 'a-b'],
    ['team-2024', true, 'team-2024'],
    ['CON', false, 'con-image'],
  ])('converts %j (German: %j) to %j', (text, german, name) => {
    expect(mediaPublicNameFrom(text, german, 'image')).toBe(name);
    expect(mediaPublicNameValid(name)).toBe(true);
  });
  it('puts the kind behind a name Windows reserves and cuts a long text at a word', () => {
    expect(mediaPublicNameFrom('nul', false, 'document')).toBe('nul-document');
    const long = mediaPublicNameFrom(`${'word '.repeat(20)}`, false, 'image');
    expect(long).toBe(Array<string>(16).fill('word').join('-'));
    expect(mediaPublicNameFrom('x'.repeat(100), false, 'image')).toBe('x'.repeat(80));
  });
  it.each(['', '   ', '---', '☃', '漢字', 'Привет', 'team 漢字'])(
    'refuses %j, which it cannot convert',
    text => {
      expect(mediaPublicNameFrom(text, true, 'image')).toBeNull();
    },
  );
  it.each(['con', 'nul', 'lpt1', 'com9', 'Team', 'a--b', '-a', 'a-', 'köln', 'x'.repeat(81)])(
    'does not take %j for a valid name',
    name => {
      expect(mediaPublicNameValid(name)).toBe(false);
    },
  );
  it.each(['a', 'team-2024', 'con-image', 'com10', 'x'.repeat(80)])('takes %j', name => {
    expect(mediaPublicNameValid(name)).toBe(true);
  });
});

describe('HttpMediaAdminApi', () => {
  let api: HttpMediaAdminApi;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), HttpMediaAdminApi],
    });
    api = TestBed.inject(HttpMediaAdminApi);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('pages and searches on the server without transfer caching', () => {
    api.list({ q: 'banner', page: 2, limit: 20 }).subscribe();
    const request = http.expectOne(req => req.url === '/api/admin/media');
    expect(request.request.params.get('q')).toBe('banner');
    expect(request.request.params.get('page')).toBe('2');
    expect(request.request.params.get('limit')).toBe('20');
    expect(request.request.transferCache).toBe(false);
    request.flush({ items: [], total: 0, page: 2, pages: 0 });
  });

  it('lists all-folder trash, counts it without a search, and sends versioned lifecycle bodies', () => {
    api.list({ trashed: true, scope: 'all', q: 'retained', page: 2 }).subscribe();
    const list = http.expectOne(req => req.url === '/api/admin/media');
    expect(list.request.params.get('trashed')).toBe('true');
    expect(list.request.params.get('scope')).toBe('all');
    list.flush({ items: [], total: 21, pages: 2, page: 2 });
    let count = -1;
    api.trashCount().subscribe(value => {
      count = value;
    });
    const counter = http.expectOne(req => req.url === '/api/admin/media-summary');
    expect(counter.request.params.get('recent')).toBe('0');
    expect(counter.request.transferCache).toBe(false);
    counter.flush({ trashed: 21 });
    expect(count).toBe(21);
    api.trash('id/one', { version: 3, confirm: true, usageRevision: 'a'.repeat(64) }).subscribe();
    const trash = http.expectOne('/api/admin/media/id%2Fone/trash');
    expect(trash.request.method).toBe('POST');
    expect(trash.request.body).toEqual({
      version: 3,
      confirm: true,
      usageRevision: 'a'.repeat(64),
    });
    trash.flush({ id: 'id/one', version: 4, trashed: true });
    api.restore('id/one', 4).subscribe();
    const restore = http.expectOne('/api/admin/media/id%2Fone/restore');
    expect(restore.request.body).toEqual({ version: 4 });
    restore.flush({ id: 'id/one', version: 5, trashed: false });
    for (const action of ['trash', 'restore'] as const) {
      const items = [{ id: 'id/one', version: 5 }];
      api.bulkItems({ action, items }).subscribe();
      const request = http.expectOne('/api/admin/media/bulk-' + action);
      expect(request.request.body).toEqual({ items });
      request.flush({ results: [], summary: { ok: 0, unchanged: 0, failed: 0 } });
    }
  });

  it('uploads multipart with the CSRF header, browser boundary and real progress events', () => {
    const file = new File(['synthetic'], 'sample.png', { type: 'image/png' });
    const events: MediaUploadEvent[] = [];
    api.upload(file).subscribe(value => events.push(value));
    const request = http.expectOne('/api/admin/media');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toBeInstanceOf(FormData);
    expect((request.request.body as FormData).get('file')).toBe(file);
    expect((request.request.body as FormData).has('duplicateAction')).toBe(false);
    expect(request.request.headers.get('X-Requested-With')).toBe('XMLHttpRequest');
    expect(request.request.headers.has('Content-Type')).toBe(false);
    expect(request.request.reportProgress).toBe(true);
    request.event({ type: HttpEventType.UploadProgress, loaded: 5, total: 10 });
    request.flush(ITEM, {
      status: 202,
      statusText: 'Accepted',
      headers: { Location: '/api/admin/media/image-1' },
    });
    expect(events).toEqual([
      { type: 'progress', loaded: 5, total: 10 },
      { type: 'asset', asset: ITEM },
    ]);
  });

  it('sends duplicate detection only when explicitly requested', () => {
    api
      .upload(new File(['synthetic'], 'sample.png'), null, {
        operationId: '00000000-0000-4000-8000-000000000001',
        duplicateAction: 'detect',
      })
      .subscribe();
    const request = http.expectOne('/api/admin/media');
    expect((request.request.body as FormData).get('duplicateAction')).toBe('detect');
    request.flush(ITEM, { status: 202, statusText: 'Accepted' });
  });

  it('sends replacement identity and optimistic version as multipart fields', () => {
    api
      .upload(new File(['image'], 'sample.png'), 'captured-folder', {
        operationId: '00000000-0000-4000-8000-000000000001',
        duplicateAction: 'replace',
        replaceId: 'existing-image',
        version: 7,
      })
      .subscribe();
    const request = http.expectOne('/api/admin/media');
    const body = request.request.body as FormData;
    expect(body.get('duplicateAction')).toBe('replace');
    expect(body.get('replaceId')).toBe('existing-image');
    expect(body.get('version')).toBe('7');
    expect(body.get('folderId')).toBe('captured-folder');
    request.flush(
      { ...ITEM, id: 'existing-image', version: 8 },
      {
        status: 202,
        statusText: 'Accepted',
      },
    );
  });

  it('encodes IDs and sends the required version and per-language merge patch', () => {
    api.update('id/one', { version: 3, alt: { fr: 'Une image', de: null } }).subscribe();
    const request = http.expectOne('/api/admin/media/id%2Fone');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.headers.get('Content-Type')).toBe('application/merge-patch+json');
    expect(request.request.body).toEqual({ version: 3, alt: { fr: 'Une image', de: null } });
    request.flush({ ...ITEM, version: 4 });
  });

  it('changes public preview access only through an explicit versioned JSON action', () => {
    api.release('id/one', 3, true).subscribe();
    const release = http.expectOne('/api/admin/media/id%2Fone/release');
    expect(release.request.method).toBe('POST');
    expect(release.request.headers.get('Content-Type')).toBe('application/json');
    expect(release.request.body).toEqual({ version: 3, released: true });
    release.flush({ ...ITEM, releaseState: 'public', releaseRevision: 1, version: 4 });
    api.release('id/one', 4, false).subscribe();
    const revoke = http.expectOne('/api/admin/media/id%2Fone/release');
    expect(revoke.request.body).toEqual({ version: 4, released: false });
    revoke.flush({ ...ITEM, releaseRevision: 2, version: 5 });
    // A release carries the name that was shown; a withdrawal never carries one.
    api.release('id/one', 5, true, 'summer-fete').subscribe();
    const named = http.expectOne('/api/admin/media/id%2Fone/release');
    expect(named.request.body).toEqual({ version: 5, released: true, publicName: 'summer-fete' });
    named.flush({ ...ITEM, releaseState: 'public', publicName: 'summer-fete', version: 6 });
    api.release('id/one', 6, false, 'summer-fete').subscribe();
    const unnamed = http.expectOne('/api/admin/media/id%2Fone/release');
    expect(unnamed.request.body).toEqual({ version: 6, released: false });
    unnamed.flush({ ...ITEM, version: 7 });
  });

  it('queues regeneration as a version-only action without changing public approval', () => {
    api.regenerate('id/one', 3).subscribe();
    const request = http.expectOne('/api/admin/media/id%2Fone/regenerate');
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Content-Type')).toBe('application/json');
    expect(request.request.body).toEqual({ version: 3 });
    request.flush({
      ...ITEM,
      version: 4,
      regeneration: { status: 'queued', attempts: 0, error: null },
    });
  });

  it('keeps processing reads uncached and reduces a delete conflict to a safe ApiError', () => {
    api.get('one').subscribe();
    const read = http.expectOne('/api/admin/media/one');
    expect(read.request.transferCache).toBe(false);
    read.flush(ITEM);
    let failure: unknown;
    api.remove('one', { version: 3 }).subscribe({
      error: error => {
        failure = error;
      },
    });
    const request = http.expectOne(req => req.url === '/api/admin/media/one');
    expect(request.request.method).toBe('DELETE');
    request.flush(
      { code: 'in_use', usages: 2, detail: 'private diagnostic canary' },
      { status: 409, statusText: 'Conflict' },
    );
    expect(failure).toMatchObject({ status: 409, code: 'in_use' });
    expect(JSON.stringify(failure)).not.toContain('private diagnostic canary');
  });
  it('sends explicit folder scope and sort, destination multipart field, usages and versioned confirmations', () => {
    api.list({ folder: 'destination', scope: 'all', sort: 'size', order: 'asc' }).subscribe();
    const list = http.expectOne(req => req.url === '/api/admin/media');
    expect(list.request.params.get('folder')).toBe('destination');
    expect(list.request.params.get('scope')).toBe('all');
    expect(list.request.params.get('sort')).toBe('size');
    expect(list.request.params.get('order')).toBe('asc');
    list.flush({ items: [], total: 0, page: 1, pages: 0 });
    api
      .upload(new File(['image'], 'lake.png'), 'destination', {
        operationId: '00000000-0000-4000-8000-000000000001',
        duplicateAction: 'keep_both',
      })
      .subscribe();
    const upload = http.expectOne('/api/admin/media');
    expect((upload.request.body as FormData).get('folderId')).toBe('destination');
    expect((upload.request.body as FormData).get('operationId')).toBe(
      '00000000-0000-4000-8000-000000000001',
    );
    expect((upload.request.body as FormData).get('duplicateAction')).toBe('keep_both');
    upload.flush(ITEM);
    api.usages('one').subscribe();
    const usages = http.expectOne('/api/admin/media/one/usages');
    expect(usages.request.transferCache).toBe(false);
    usages.flush({ items: [], revision: 'a'.repeat(64) });
    api.usages('one', 'de').subscribe();
    http
      .expectOne('/api/admin/media/one/usages?locale=de')
      .flush({ items: [], revision: 'a'.repeat(64) });
    api.remove('one', { version: 3, confirm: true, usageRevision: 'a'.repeat(64) }).subscribe();
    const deletion = http.expectOne(req => req.url === '/api/admin/media/one');
    expect(deletion.request.params.get('version')).toBe('3');
    expect(deletion.request.params.get('confirm')).toBe('true');
    expect(deletion.request.params.get('usageRevision')).toBe('a'.repeat(64));
    deletion.flush(null);
  });
  it('covers folder paging, versioned rename and promotion, and bulk contracts', () => {
    api.folders({ folder: 'parent', scope: 'all', q: 'summer', page: 2, limit: 48 }).subscribe();
    const folders = http.expectOne(req => req.url === '/api/admin/media-folders');
    expect(folders.request.params.get('parent')).toBe('parent');
    expect(folders.request.params.get('scope')).toBe('all');
    expect(folders.request.params.get('page')).toBe('2');
    expect(folders.request.params.get('limit')).toBe('48');
    folders.flush({});
    api.createFolder('Summer', 'parent').subscribe();
    const create = http.expectOne('/api/admin/media-folders');
    expect(create.request.body).toEqual({ name: 'Summer', parentId: 'parent' });
    create.flush({});
    api.renameFolder('child', 2, 'Autumn').subscribe();
    const rename = http.expectOne('/api/admin/media-folders/child');
    expect(rename.request.body).toEqual({ version: 2, name: 'Autumn' });
    rename.flush({});
    api.folderDeletionPreview('child', 3).subscribe();
    const preview = http.expectOne(
      req => req.url === '/api/admin/media-folders/child/deletion-preview',
    );
    expect(preview.request.method).toBe('GET');
    expect(preview.request.params.get('version')).toBe('3');
    preview.flush({
      folderCount: 1,
      assetCount: 0,
      usedCount: 0,
      trashedCount: 0,
      contentRevision: 'b'.repeat(64),
    });
    api
      .removeFolder('child', {
        version: 3,
        confirm: true,
        recursive: true,
        contentRevision: 'b'.repeat(64),
      })
      .subscribe();
    const remove = http.expectOne(req => req.url === '/api/admin/media-folders/child');
    expect(remove.request.params.get('contentRevision')).toBe('b'.repeat(64));
    expect(remove.request.params.get('recursive')).toBe('true');
    expect(remove.request.params.has('preview')).toBe(false);
    remove.flush(null);
    const change = {
      action: 'move' as const,
      ids: ['one'],
      versions: { one: 3 },
      folderId: 'child',
    };
    api.bulk(change).subscribe();
    const bulk = http.expectOne('/api/admin/media/bulk');
    expect(bulk.request.body).toEqual(change);
    bulk.flush({ items: [], previousFolders: [] });
  });

  it('sends the release filter and one bulk request per action with versions', () => {
    api.list({ scope: 'all', released: false }).subscribe();
    const list = http.expectOne(req => req.url === '/api/admin/media');
    expect(list.request.params.get('released')).toBe('false');
    list.flush({ items: [], total: 0, page: 1, pages: 1 });
    api.list({}).subscribe();
    const all = http.expectOne(req => req.url === '/api/admin/media');
    expect(all.request.params.has('released')).toBe(false);
    expect(all.request.params.has('kind')).toBe(false);
    all.flush({ items: [], total: 0, page: 1, pages: 1 });
    api.list({ kind: 'document' }).subscribe();
    const documents = http.expectOne(req => req.url === '/api/admin/media');
    expect(documents.request.params.get('kind')).toBe('document');
    documents.flush({ items: [], total: 0, page: 1, pages: 1 });
    const items = [{ id: 'image-1', version: 3 }];
    api.bulkItems({ action: 'release', items }).subscribe();
    const release = http.expectOne('/api/admin/media/bulk-release');
    expect(release.request.body).toEqual({ items });
    release.flush({ results: [], summary: { ok: 0, unchanged: 0, failed: 0 } });
    api.bulkItems({ action: 'move', items, folderId: null }).subscribe();
    const move = http.expectOne('/api/admin/media/bulk-move');
    expect(move.request.body).toEqual({ items, folderId: null });
    move.flush({ results: [], summary: { ok: 0, unchanged: 0, failed: 0 } });
    api.bulkItems({ action: 'delete', items }).subscribe();
    expect(http.expectOne('/api/admin/media/bulk-delete').request.body).toEqual({ items });
  });
});
