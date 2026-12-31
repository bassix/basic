import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { FAKE_API_OPTIONS } from '../../../../api/fake/fake-api';
import * as fakeAuth from '../../../accounts/api/fake/fake-auth';
import { PAGE_LIST_DEFAULT } from '../admin/page-administration';

import { FakeEditorPagesApi, FakePageAdministrationApi, FakePageStore } from './fake-editor-pages';

it('filters state and language together, restores started languages as draft and preserves contents on deletion', async () => {
  TestBed.configureTestingModule({
    providers: [
      FakeEditorPagesApi,
      FakePageAdministrationApi,
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });
  const api = TestBed.inject(FakePageAdministrationApi);
  const editor = TestBed.inject(FakeEditorPagesApi);
  expect(
    (await firstValueFrom(api.list({ ...PAGE_LIST_DEFAULT, state: 'draft', language: 'fr' }, 'en')))
      .total,
  ).toBe(3);
  expect(
    (await firstValueFrom(api.list({ ...PAGE_LIST_DEFAULT, state: 'draft', language: 'de' }, 'en')))
      .total,
  ).toBe(0);
  const page = (await firstValueFrom(api.list(PAGE_LIST_DEFAULT, 'en'))).items[0];
  if (!page) throw new Error('Missing fixture');
  await firstValueFrom(api.change(page, 'trash'));
  expect((await firstValueFrom(editor.get(page.id))).trashed).toBe(true);
  await firstValueFrom(api.change({ ...page, version: 2 }, 'restore'));
  expect(
    (await firstValueFrom(editor.get(page.id))).languages.every(
      row =>
        row.state ===
        (page.languages.find(old => old.locale === row.locale)?.state === 'absent'
          ? 'absent'
          : page.languages.find(old => old.locale === row.locale)?.state === 'not_planned'
            ? 'not_planned'
            : 'draft'),
    ),
  ).toBe(true);
  await firstValueFrom(api.change({ ...page, version: 3 }, 'trash'));
  await firstValueFrom(api.change({ ...page, version: 4 }, 'delete'));
  expect(TestBed.inject(FakePageStore).pages.has(page.id)).toBe(false);
});
it('keeps former addresses only after the captured address change is confirmed', async () => {
  TestBed.configureTestingModule({
    providers: [
      FakeEditorPagesApi,
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });
  const editor = TestBed.inject(FakeEditorPagesApi);
  const page = [...TestBed.inject(FakePageStore).pages.values()][0];
  if (!page) throw new Error('Missing fixture');
  const change = {
    ...page,
    listingType: page.listingType ?? undefined,
    translations: page.translations.map(row => ({ ...row, slug: 'renamed' })),
  };
  await expect(firstValueFrom(editor.save(page.id, change))).rejects.toMatchObject({
    code: 'paths_change',
  });
  expect((await firstValueFrom(editor.get(page.id))).version).toBe(1);
  const saved = await firstValueFrom(editor.save(page.id, { ...change, confirmPaths: true }));
  expect(saved.translations[0]?.formerPaths).toEqual(['/en/services']);
});

it('intersects term filters and publishes only the confirmed draft language', async () => {
  TestBed.configureTestingModule({
    providers: [
      FakePageAdministrationApi,
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });
  const api = TestBed.inject(FakePageAdministrationApi);
  const store = TestBed.inject(FakePageStore);
  const post = [...store.pages.values()].find(page => page.type === 'post');
  if (!post) throw new Error('Missing fixture');
  store.pages.set(post.id, { ...post, categoryIds: ['news'], tagIds: ['local'] });
  const query = { ...PAGE_LIST_DEFAULT, type: 'post' as const, category: 'news', tag: 'local' };
  expect((await firstValueFrom(api.list(query, 'en'))).total).toBe(1);
  expect((await firstValueFrom(api.list({ ...query, tag: 'other' }, 'en'))).total).toBe(0);
  const draft = {
    id: post.id,
    version: post.version,
    locale: 'fr' as const,
    revision: 1,
    checkRevision: 'a'.repeat(64),
  };
  const result = await firstValueFrom(api.publish([{ ...draft, id: 'missing' }, draft]));
  expect(result.items.map(item => item.reason)).toEqual(['not_found', null]);
  expect(store.pages.get(post.id)?.languages.find(row => row.locale === 'fr')?.state).toBe(
    'published',
  );
  expect((await firstValueFrom(api.publish([draft]))).items[0]?.reason).toBe('version_conflict');
});

it.each(['published', 'scheduled', 'draft'] as const)(
  'checks a removed %s translation before writing',
  async state => {
    TestBed.configureTestingModule({
      providers: [
        FakeEditorPagesApi,
        { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
      ],
    });
    const editor = TestBed.inject(FakeEditorPagesApi);
    const store = TestBed.inject(FakePageStore);
    const page = [...store.pages.values()][0];
    if (!page) throw new Error('Missing fixture');
    store.pages.set(page.id, {
      ...page,
      languages: page.languages.map(row => (row.locale === 'de' ? { ...row, state } : row)),
    });
    const change = {
      ...page,
      listingType: undefined,
      translations: page.translations.filter(row => row.locale !== 'de'),
    };
    const save = firstValueFrom(editor.save(page.id, change));
    if (state === 'draft') await expect(save).resolves.toMatchObject({ version: 2 });
    else {
      await expect(save).rejects.toMatchObject({
        status: 422,
        violations: [{ field: 'translations', code: 'language_in_use' }],
      });
      const identity = jest.spyOn(fakeAuth, 'fakeSignedIn').mockReturnValue({
        ...fakeAuth.FAKE_EDITORIAL,
        permissions: ['page.read', 'page.write'],
      });
      try {
        await expect(firstValueFrom(editor.save(page.id, change))).rejects.toMatchObject({
          status: 403,
          violations: [],
        });
      } finally {
        identity.mockRestore();
      }
      expect(store.pages.get(page.id)?.version).toBe(1);
    }
  },
);

it('checks sharing and permissions before copying an ordinary page as a draft', async () => {
  TestBed.configureTestingModule({
    providers: [
      FakeEditorPagesApi,
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });
  const editor = TestBed.inject(FakeEditorPagesApi);
  const store = TestBed.inject(FakePageStore);
  const [page, post] = store.pages.values();
  if (!page || !post) throw new Error('Missing fixture');
  const entry = { root: page.root, parentId: null, beforeId: null };
  await expect(firstValueFrom(editor.copy(page, entry))).rejects.toMatchObject({ status: 403 });
  const identity = jest.spyOn(fakeAuth, 'fakeSignedIn').mockReturnValue(fakeAuth.FAKE_PAGES);
  try {
    await expect(firstValueFrom(editor.copy(post, entry))).rejects.toMatchObject({ status: 422 });
    const block = {
      id: 'original',
      type: 'x-form',
      version: 1,
      shared: { form: 'contact' },
      translations: {},
      omittedIn: [],
      access: 'signed-in' as const,
    };
    const saved = await firstValueFrom(
      editor.save(page.id, {
        ...page,
        listingType: undefined,
        visibleFrom: '2031-02-01T10:00:00Z',
        teaserMediaId: 'photo',
        contents: ['Own', 'Shared'].map(name => ({
          new: { name, type: 'section', blocks: [block] },
        })),
      }),
    );
    const [own, shared] = saved.contents;
    if (!own || !shared) throw new Error('Missing sections');
    store.pages.set(post.id, { ...post, contents: [shared] });
    await expect(firstValueFrom(editor.copy(saved, entry))).rejects.toMatchObject({
      code: 'version_conflict',
    });
    const current = await firstValueFrom(editor.get(page.id));
    identity.mockReturnValue({
      ...fakeAuth.FAKE_PAGES,
      permissions: ['page.read', 'page.write', 'content.read'],
    });
    await expect(firstValueFrom(editor.copy(current, entry))).rejects.toMatchObject({
      status: 403,
    });
    identity.mockReturnValue({
      ...fakeAuth.FAKE_PAGES,
      permissions: ['page.write', 'content.read', 'content.write'],
    });
    await expect(firstValueFrom(editor.copy(current, entry))).rejects.toMatchObject({
      status: 403,
    });
    identity.mockReturnValue(fakeAuth.FAKE_PAGES);
    expect(store.pages.size).toBe(4);
    expect(store.contents.size).toBe(2);
    await expect(
      firstValueFrom(editor.copy({ ...current, version: 0 }, entry)),
    ).rejects.toMatchObject({ code: 'version_conflict' });
    const draft = await firstValueFrom(editor.copy(current, entry));
    expect(draft.id).not.toBe(page.id);
    expect(draft).toMatchObject({ visibleFrom: null, teaserMediaId: 'photo', home: false });
    expect(draft.languages.map(row => row.state)).toEqual(['draft', 'draft', 'draft']);
    expect(draft.translations[0]).toMatchObject({
      title: 'Services (copy)',
      path: '/en/services-copy',
    });
    expect(
      (await firstValueFrom(editor.get(current.id, 'en', 'top'))).translations[0]?.copyPath,
    ).toBe('/en/services-copy-2');
    expect(draft.contents[1]).toMatchObject({ contentId: shared.contentId, usedOnCount: 3 });
    const copied = draft.contents[0]?.contentId;
    if (!copied) throw new Error('Missing copy');
    expect(copied).not.toBe(own.contentId);
    const copyBlock = store.contents.get(copied)?.blocks[0];
    expect(copyBlock).toMatchObject({
      type: block.type,
      access: block.access,
      shared: block.shared,
    });
    expect(typeof copyBlock?.id).toBe('string');
    expect(copyBlock?.id).not.toBe(block.id);
    expect(copyBlock?.shared).not.toBe(block.shared);
  } finally {
    identity.mockRestore();
  }
});
