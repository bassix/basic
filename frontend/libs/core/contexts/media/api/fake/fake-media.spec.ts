import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, lastValueFrom, toArray } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import { FAKE_API_OPTIONS } from '../../../../api/fake/fake-api';
import * as fakeAuth from '../../../accounts/api/fake/fake-auth';
import { FAKE_ADMIN, FAKE_CONTACT } from '../../../accounts/api/fake/fake-auth';

import { FAKE_MEDIA, FakeMediaAdminApi } from './fake-media';

function setup(account: string | null = FAKE_ADMIN.id): FakeMediaAdminApi {
  TestBed.configureTestingModule({
    providers: [
      FakeMediaAdminApi,
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });
  const storage = TestBed.inject(DOCUMENT).defaultView?.sessionStorage;
  storage?.clear();
  if (account !== null) storage?.setItem('bx_fake_admin_session', account);
  return TestBed.inject(FakeMediaAdminApi);
}

describe('FakeMediaAdminApi contract', () => {
  it('refuses visitors and accounts without media rights without data', async () => {
    let api = setup(null);
    await expect(firstValueFrom(api.list())).rejects.toMatchObject({ status: 401 });
    TestBed.resetTestingModule();
    api = setup(FAKE_CONTACT.id);
    await expect(firstValueFrom(api.list())).rejects.toMatchObject({ status: 403 });
  });

  it('requires explicit release permission and optimistic versions without releasing on metadata changes', async () => {
    const api = setup();
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing fixture');
    const edited = await firstValueFrom(
      api.update(item.id, { version: item.version, title: { en: 'Changed' } }),
    );
    expect(edited).toMatchObject({
      releaseState: 'protected',
      publicUrl: null,
      releaseRevision: 0,
    });
    // The library shows the proposal and sends it with the release.
    const shown = (await firstValueFrom(api.get(item.id))).publicNameSuggestion ?? '';
    expect(shown).toBe('changed');
    const released = await firstValueFrom(api.release(item.id, edited.version, true, shown));
    expect(released).toMatchObject({
      releaseState: 'public',
      releaseRevision: 1,
      version: edited.version + 1,
    });
    // The released address carries the name in front of the width, here the words of the title.
    expect(released.publicUrl).toMatch(/^\/media\/[^/]+\/v1-[a-f0-9]{64}\/changed-2400\.webp$/);
    const revoked = await firstValueFrom(api.release(item.id, released.version, false));
    expect(revoked).toMatchObject({
      releaseState: 'protected',
      publicUrl: null,
      releaseRevision: 2,
    });
    await expect(firstValueFrom(api.release(item.id, edited.version, true))).rejects.toMatchObject({
      status: 409,
    });
    expect((await firstValueFrom(api.get(item.id))).releaseState).toBe('protected');
    TestBed.resetTestingModule();
    await expect(
      firstValueFrom(setup(FAKE_CONTACT.id).release(item.id, revoked.version, true)),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("names the public address: a suggestion before the release, an editor's name after it, the plain address without one", async () => {
    const api = setup();
    const item = FAKE_MEDIA[0];
    if (!item) throw new Error('Missing fixture');
    const listed = (await firstValueFrom(api.list())).items.find(row => row.id === item.id);
    expect(listed?.publicName ?? null).toBeNull();
    expect(listed?.publicNameSuggestion).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    for (const publicName of ['Brand Banner', 'a--b', '-a', 'a'.repeat(81), '', 'con', 'lpt1'])
      await expect(
        firstValueFrom(api.update(item.id, { version: item.version, publicName })),
      ).rejects.toMatchObject({
        status: 422,
        violations: [{ field: 'publicName', code: 'invalid' }],
      });
    await expect(
      firstValueFrom(
        api.update(item.id, { version: item.version, publicName: 'call-0211-7654321' }),
      ),
    ).rejects.toMatchObject({ violations: [{ field: 'publicName', code: 'contact_data' }] });
    const named = await firstValueFrom(
      api.update(item.id, { version: item.version, publicName: 'spring-sale' }),
    );
    expect(named).toMatchObject({ publicName: 'spring-sale', publicUrl: null });
    expect((await firstValueFrom(api.list({ q: 'Spring-Sale' }))).items.map(row => row.id)).toEqual(
      [item.id],
    );
    await expect(
      firstValueFrom(api.update(item.id, { version: item.version, publicName: 'late' })),
    ).rejects.toMatchObject({ status: 409, code: 'version_conflict' });
    // A release keeps the name the file has, also when its request carries another one.
    const released = await firstValueFrom(api.release(item.id, named.version, true, 'another'));
    expect(released.publicName).toBe('spring-sale');
    expect(released.publicUrl).toMatch(/\/spring-sale-2400\.webp$/);
    const renamed = await firstValueFrom(
      api.update(item.id, { version: released.version, publicName: 'summer-sale' }),
    );
    expect(renamed.publicUrl).toMatch(/\/summer-sale-2400\.webp$/);
    // An emptied name is taken away as it is asked: no name is derived from the title of the same change.
    const plain = await firstValueFrom(
      api.update(item.id, {
        version: renamed.version,
        publicName: null,
        title: Object.fromEntries(Object.keys(item.title).map(locale => [locale, 'Quay wall'])),
      }),
    );
    expect(plain.publicName).toBeNull();
    expect(plain.publicUrl).toMatch(/\/v1-a{64}\/2400\.webp$/);
    // "Assign names" gives the public file the name it was shown; a second run changes nothing.
    const assign = {
      action: 'name' as const,
      items: [{ id: item.id, version: plain.version, name: 'quay-wall' }],
    };
    const assigned = await firstValueFrom(api.bulkItems(assign));
    expect(assigned.summary).toEqual({ ok: 1, unchanged: 0, failed: 0 });
    expect(assigned.results[0]?.item).toMatchObject({ publicName: 'quay-wall' });
    expect((await firstValueFrom(api.bulkItems(assign))).summary.unchanged).toBe(1);
    const titled = await firstValueFrom(
      api.update(item.id, { version: plain.version + 1, title: { en: 'Pier' } }),
    );
    expect(titled.publicName).toBe('quay-wall');
    expect(titled.publicUrl).toMatch(/\/quay-wall-2400\.webp$/);
  });

  it('searches before paging and keeps an empty result explicit', async () => {
    const api = setup();
    const result = await firstValueFrom(api.list({ q: 'colour', limit: 24 }));
    expect(result.total).toBe(1);
    expect(result.items[0]?.id).toBe(FAKE_MEDIA[1]?.id);
    expect((await firstValueFrom(api.list({ q: 'absent' }))).items).toEqual([]);
  });

  it('preserves requested out-of-range asset and folder pages with truthful totals', async () => {
    const api = setup();
    for (const limit of [20, 24, 48, 96]) {
      const first = await firstValueFrom(api.list({ limit }));
      expect(await firstValueFrom(api.list({ limit, page: 8 }))).toMatchObject({
        items: [],
        page: 8,
        total: first.total,
        pages: first.pages,
      });
      const folders = await firstValueFrom(api.folders({ limit }));
      expect(await firstValueFrom(api.folders({ limit, page: 8 }))).toMatchObject({
        items: [],
        page: 8,
        total: folders.total,
        pages: folders.pages,
      });
    }
  });

  it('accepts the library page sizes and rejects arbitrary values', async () => {
    const api = setup();
    for (const limit of [20, 24, 48, 96]) {
      expect((await firstValueFrom(api.list({ limit }))).total).toBe(2);
    }
    for (const limit of [1, 25, 50, 100, 101]) {
      await expect(firstValueFrom(api.list({ limit }))).rejects.toMatchObject({ status: 422 });
    }
  });

  it('keeps one document and switches its address only on release', async () => {
    const api = setup();
    const file = new File(['prices'], 'list.pdf', { type: 'application/pdf' });
    const first = await lastValueFrom(api.upload(file));
    if (first.type !== 'asset') throw new Error('Missing document');
    const live = await firstValueFrom(
      api.release(first.asset.id, first.asset.version, true, 'prices'),
    );
    const options = {
      duplicateAction: 'replace' as const,
      replaceId: live.id,
      version: live.version,
      operationId: 'operation',
    };
    const next = new File(['new prices'], 'new.pdf', { type: 'application/pdf' });
    await lastValueFrom(api.upload(next, null, options));
    await expect(lastValueFrom(api.upload(next, null, options))).rejects.toMatchObject({
      status: 409,
    });
    const pending = await firstValueFrom(api.get(live.id));
    expect(pending).toMatchObject({
      publicUrl: live.publicUrl,
      releaseCurrent: false,
      originalBytes: next.size,
    });
    const current = await firstValueFrom(api.release(live.id, pending.version, true));
    expect(current.publicUrl).not.toBe(live.publicUrl);
    expect(current.publicUrl).toMatch(/prices\.pdf$/);
    expect((await firstValueFrom(api.list({ kind: 'document' }))).total).toBe(1);
  });

  it('stores a PDF as a ready document without previews', async () => {
    const api = setup();
    const events = await lastValueFrom(
      api
        .upload(new File(['%PDF-1.4'], 'catalogue.pdf', { type: 'application/pdf' }))
        .pipe(toArray()),
    );
    expect(events[1]).toMatchObject({
      type: 'asset',
      asset: { kind: 'document', status: 'ready', variants: [], mime: 'application/pdf' },
    });
  });

  it('lists and counts one kind of file on request, and both without it', async () => {
    const api = setup();
    const file = new File(['%PDF-1.4'], 'catalogue.pdf', { type: 'application/pdf' });
    await lastValueFrom(api.upload(file));
    const total = async (kind?: 'image' | 'document'): Promise<number> =>
      (await firstValueFrom(api.list({ scope: 'all', kind }))).total;
    expect(await total('document')).toBe(1);
    expect(await total('image')).toBe(FAKE_MEDIA.length);
    expect(await total()).toBe(FAKE_MEDIA.length + 1);
  });

  it('reports progress and processing before a ready variant can be selected', async () => {
    const api = setup();
    const events = await lastValueFrom(
      api.upload(new File(['data'], 'sample.png', { type: 'image/png' })).pipe(toArray()),
    );
    expect(events[0]).toMatchObject({ type: 'progress', loaded: 2, total: 4 });
    const last = events[1];
    expect(last).toMatchObject({ type: 'asset', asset: { status: 'processing', variants: [] } });
    if (last?.type !== 'asset') throw new Error('Missing fake upload item');
    expect(last.asset).toMatchObject({
      releaseState: 'protected',
      publicUrl: null,
      releaseRevision: 0,
    });
    expect(await firstValueFrom(api.get(last.asset.id))).toMatchObject({
      status: 'ready',
      releaseState: 'protected',
      publicUrl: null,
    });
  });

  it('merges only supplied languages, removes nulls and refuses stale edits', async () => {
    const api = setup();
    const item = FAKE_MEDIA[0];
    if (item === undefined) throw new Error('Missing seed');
    const changed = await firstValueFrom(
      api.update(item.id, { version: 1, alt: { fr: 'Bannière', de: null } }),
    );
    expect(changed.alt).toEqual({ en: 'Abstract brand banner', fr: 'Bannière' });
    expect(changed.version).toBe(2);
    await expect(
      firstValueFrom(api.update(item.id, { version: 1, alt: { en: 'stale' } })),
    ).rejects.toMatchObject({ status: 409, code: 'version_conflict' });
    expect((await firstValueFrom(api.get(item.id))).alt).toEqual(changed.alt);
  });

  it('refuses active purge, confirms used trash and retains metadata until a protected restore', async () => {
    const api = setup();
    const [used, unused] = FAKE_MEDIA;
    if (!used || !unused) throw new Error('Missing seeds');
    for (const item of [used, unused]) {
      await expect(
        firstValueFrom(api.remove(item.id, { version: item.version })),
      ).rejects.toMatchObject({ status: 409, code: 'state_conflict' });
    }
    await expect(firstValueFrom(api.trash(used.id, { version: 1 }))).rejects.toMatchObject({
      status: 409,
      code: 'in_use',
    });
    const usages = await firstValueFrom(api.usages(used.id));
    const released = await firstValueFrom(api.release(used.id, 1, true));
    await expect(firstValueFrom(api.trash(used.id, { version: 1 }))).rejects.toMatchObject({
      code: 'version_conflict',
    });
    const currentUsages = await firstValueFrom(api.usages(used.id));
    const trashed = await firstValueFrom(
      api.trash(used.id, {
        version: released.version,
        confirm: true,
        usageRevision: currentUsages.revision,
      }),
    );
    expect(await firstValueFrom(api.get(used.id))).toMatchObject({
      trashed: true,
      variants: used.variants,
      originalUrl: null,
      publicUrl: null,
      title: used.title,
    });
    expect((await firstValueFrom(api.list())).items.map(item => item.id)).toEqual([unused.id]);
    expect(await firstValueFrom(api.trashCount())).toBe(1);
    for (const action of ['release', 'move'] as const) {
      expect(
        (
          await firstValueFrom(
            api.bulkItems({
              action,
              items: [{ id: used.id, version: trashed.version }],
              folderId: null,
            }),
          )
        ).results,
      ).toMatchObject([{ status: 'failed', code: 'state_conflict' }]);
    }
    await expect(
      firstValueFrom(api.update(used.id, { version: trashed.version, folderId: null })),
    ).rejects.toMatchObject({ code: 'state_conflict' });
    await expect(firstValueFrom(api.release(used.id, trashed.version, true))).rejects.toMatchObject(
      { code: 'state_conflict' },
    );
    await expect(firstValueFrom(api.restore(used.id, 1))).rejects.toMatchObject({
      code: 'version_conflict',
    });
    const restored = await firstValueFrom(api.restore(used.id, trashed.version));
    expect(await firstValueFrom(api.get(used.id))).toMatchObject({
      trashed: false,
      releaseState: 'protected',
      publicUrl: null,
      alt: used.alt,
      variants: used.variants,
    });
    expect((await firstValueFrom(api.usages(used.id))).items).toEqual(usages.items);
    expect((await firstValueFrom(api.restore(used.id, 1))).version).toBe(restored.version);
    await expect(
      firstValueFrom(api.remove(restored.id, { version: restored.version })),
    ).rejects.toMatchObject({ code: 'state_conflict' });
    const discarded = await firstValueFrom(api.trash(unused.id, { version: 1 }));
    await firstValueFrom(api.remove(unused.id, { version: discarded.version }));
    await expect(firstValueFrom(api.get(unused.id))).rejects.toMatchObject({ status: 404 });
  });

  it('pages trash across folders with paths and gives truthful mixed lifecycle results', async () => {
    const api = setup();
    const [used, unused] = FAKE_MEDIA;
    if (!used || !unused) throw new Error('Missing seeds');
    const folder = await firstValueFrom(api.createFolder('Campaign', null));
    const moved = await firstValueFrom(api.update(unused.id, { version: 1, folderId: folder.id }));
    const request = {
      action: 'trash' as const,
      items: [
        { id: used.id, version: 1 },
        { id: unused.id, version: moved.version },
        { id: 'absent', version: 1 },
      ],
    };
    const result = await firstValueFrom(api.bulkItems(request));
    expect(result.summary).toEqual({ ok: 1, unchanged: 0, failed: 2 });
    expect(result.results).toMatchObject([
      { code: 'in_use' },
      { status: 'ok' },
      { code: 'not_found' },
    ]);
    const trash = await firstValueFrom(
      api.list({ trashed: true, folder: 'root', scope: 'folder' }),
    );
    expect(trash.items).toMatchObject([
      { id: unused.id, folderId: folder.id, folderPath: folder.breadcrumbs },
    ]);
    expect((await firstValueFrom(api.bulkItems(request))).summary).toEqual({
      ok: 0,
      unchanged: 1,
      failed: 2,
    });
    const version = trash.items[0]?.version ?? 0;
    expect(
      (
        await firstValueFrom(
          api.bulkItems({
            action: 'restore',
            items: [{ id: unused.id, version }],
          }),
        )
      ).results,
    ).toMatchObject([{ status: 'ok', item: { trashed: false, releaseState: 'protected' } }]);
    const restored = await firstValueFrom(api.get(unused.id));
    await firstValueFrom(api.trash(unused.id, { version: restored.version }));
    const notEmpty = await firstValueFrom(
      api.removeFolder(folder.id, { version: folder.version }),
    ).catch((error: unknown) => error);
    if (!(notEmpty instanceof ApiError)) throw new Error('Expected folder refusal');
    expect(notEmpty).toMatchObject({ code: 'folder_not_empty', media: { assetCount: 0 } });
    await firstValueFrom(
      api.removeFolder(folder.id, {
        version: folder.version,
        confirm: true,
        recursive: true,
        contentRevision: notEmpty.media?.contentRevision,
      }),
    );
    const retained = await firstValueFrom(api.get(unused.id));
    await firstValueFrom(api.restore(unused.id, retained.version));
    expect(await firstValueFrom(api.get(unused.id))).toMatchObject({
      folderId: null,
      releaseState: 'protected',
    });
    TestBed.resetTestingModule();
    const denied = setup(FAKE_CONTACT.id);
    await expect(firstValueFrom(denied.trash(unused.id, { version: 1 }))).rejects.toMatchObject({
      status: 403,
    });
    await expect(firstValueFrom(denied.restore(unused.id, 1))).rejects.toMatchObject({
      status: 403,
    });
  });
  it('redacts lifecycle records and blocks used rows even when the caller cannot read media or usage labels', async () => {
    const api = setup();
    const [used, unused] = FAKE_MEDIA;
    if (!used || !unused) throw new Error('Missing fixtures');
    const identity = jest.spyOn(fakeAuth, 'fakeSignedIn').mockReturnValue({
      ...FAKE_ADMIN,
      permissions: ['media.delete', 'blog.read'],
    });
    try {
      expect(await firstValueFrom(api.trash(unused.id, { version: 1 }))).toEqual({
        id: unused.id,
        version: 2,
        trashed: true,
      });
      const result = await firstValueFrom(
        api.bulkItems({
          action: 'trash',
          items: [
            { id: used.id, version: 1 },
            { id: unused.id, version: 1 },
          ],
        }),
      );
      expect(result.results).toEqual([
        { id: used.id, status: 'failed', code: 'in_use' },
        { id: unused.id, status: 'unchanged', item: { id: unused.id, version: 2, trashed: true } },
      ]);
      await expect(firstValueFrom(api.trash(used.id, { version: 1 }))).rejects.toMatchObject({
        code: 'in_use',
        media: { items: [] },
      });
    } finally {
      identity.mockRestore();
    }
  });

  it('finds moved assets in their folder and in all-folder filename searches, and returns undo versions (#783)', async () => {
    const api = setup();
    const folder = await firstValueFrom(api.createFolder('Campaign', null));
    const item = FAKE_MEDIA[1];
    if (!item) throw new Error('Missing fixture');
    const moved = await firstValueFrom(
      api.bulk({ action: 'move', ids: [item.id], versions: { [item.id]: 1 }, folderId: folder.id }),
    );
    expect(moved.previousFolders).toEqual([{ id: item.id, folderId: null }]);
    expect(
      (await firstValueFrom(api.list({ folder: folder.id, scope: 'folder' }))).items.map(
        row => row.id,
      ),
    ).toEqual([item.id]);
    expect(
      (await firstValueFrom(api.list({ folder: 'root', scope: 'folder' }))).items.map(
        row => row.id,
      ),
    ).not.toContain(item.id);
    expect(
      (
        await firstValueFrom(api.list({ folder: 'root', scope: 'all', q: 'colour-study.webp' }))
      ).items.map(row => row.id),
    ).toEqual([item.id]);
    await firstValueFrom(
      api.bulk({
        action: 'move',
        ids: [item.id],
        versions: { [item.id]: moved.items[0]?.version ?? 0 },
        folderId: null,
      }),
    );
    expect((await firstValueFrom(api.get(item.id))).folderId).toBeNull();
  });
  it('previews bulk usages and recursive folder deletion before revision-checked confirmation', async () => {
    const api = setup();
    const item = FAKE_MEDIA[1];
    if (!item) throw new Error('Missing fixture');
    const parent = await firstValueFrom(api.createFolder('Parent', null));
    await firstValueFrom(api.createFolder('Child', parent.id));
    await firstValueFrom(api.update(item.id, { version: 1, folderId: parent.id }));
    const folderError = await firstValueFrom(api.removeFolder(parent.id, { version: 1 })).catch(
      (error: unknown) => error,
    );
    if (!(folderError instanceof ApiError)) throw new Error('Expected a folder preview');
    expect(folderError).toMatchObject({ code: 'folder_not_empty', media: { assetCount: 1 } });
    const preview = await firstValueFrom(api.folderDeletionPreview(parent.id, 1));
    expect(preview).toMatchObject({
      folderCount: 2,
      assetCount: 1,
      contentRevision: folderError.media?.contentRevision,
    });
    expect((await firstValueFrom(api.get(item.id))).trashed).toBe(false);
    await firstValueFrom(
      api.removeFolder(parent.id, {
        version: 1,
        confirm: true,
        recursive: true,
        contentRevision: folderError.media?.contentRevision,
      }),
    );
    const fresh = await firstValueFrom(api.get(item.id));
    expect(fresh.folderId).toBeNull();
    expect(fresh.trashed).toBe(true);
    const trashed = fresh;
    const change = {
      action: 'delete' as const,
      ids: [item.id],
      versions: { [item.id]: trashed.version },
    };
    const error = await firstValueFrom(api.bulk(change)).catch((error: unknown) => error);
    if (!(error instanceof ApiError)) throw new Error('Expected a usage preview');
    expect(error).toMatchObject({ code: 'in_use', media: { assets: [{ id: item.id }] } });
    await firstValueFrom(
      api.bulk({ ...change, confirm: true, usageRevision: error.media?.usageRevision }),
    );
    await expect(firstValueFrom(api.get(item.id))).rejects.toMatchObject({ status: 404 });
  });
  it('names a file at a release only with the name the request carries, single and in bulk', async () => {
    const api = setup();
    const [one, two] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!one || !two) throw new Error('Missing fixture');
    // No name in the request: the file is public under its plain address, whatever its title says.
    const unseen = await firstValueFrom(api.release(one.id, one.version, true));
    expect([unseen.releaseState, unseen.publicName]).toEqual(['public', null]);
    expect(unseen.publicUrl).toMatch(/\/v1-a{64}\/2400\.webp$/);
    await expect(
      firstValueFrom(api.release(two.id, two.version, true, 'call-0211-7654321')),
    ).rejects.toMatchObject({
      status: 422,
      violations: [{ field: 'publicName', code: 'contact_data' }],
    });
    const refused = await firstValueFrom(
      api.bulkItems({
        action: 'release',
        items: [{ id: two.id, version: two.version, name: 'Summer Fete' }],
      }),
    );
    expect(refused.results[0]).toMatchObject({ status: 'failed', code: 'name_invalid' });
    const named = await firstValueFrom(
      api.bulkItems({
        action: 'release',
        items: [{ id: two.id, version: two.version, name: 'summer-fete' }],
      }),
    );
    expect(named.results[0]?.item).toMatchObject({ publicName: 'summer-fete' });
  });
  it('answers a bulk release per file: alt text, stale versions, unknown files and repeats (#970)', async () => {
    const api = setup();
    const [withAlt, other] = [FAKE_MEDIA[0], FAKE_MEDIA[1]];
    if (!withAlt || !other) throw new Error('Missing fixture');
    const request = {
      action: 'release' as const,
      items: [
        { id: withAlt.id, version: withAlt.version },
        { id: other.id, version: 99 },
        { id: 'missing', version: 1 },
      ],
    };
    const first = await firstValueFrom(api.bulkItems(request));
    expect(first.results.map(row => [row.status, row.code])).toEqual([
      ['ok', undefined],
      ['failed', 'version_conflict'],
      ['failed', 'not_found'],
    ]);
    expect(first.summary).toEqual({ ok: 1, unchanged: 0, failed: 2 });
    expect((await firstValueFrom(api.get(withAlt.id))).releaseState).toBe('public');
    expect((await firstValueFrom(api.bulkItems(request))).results[0]?.status).toBe('unchanged');
    const released = await firstValueFrom(api.list({ scope: 'all', released: true }));
    expect(released.items.map(row => row.id)).toEqual([withAlt.id]);
    await expect(
      firstValueFrom(api.bulkItems({ action: 'release', items: [] })),
    ).rejects.toMatchObject({ status: 422 });
  });
});
