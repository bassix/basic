import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { FAKE_API_OPTIONS } from '../../../../api/fake/fake-api';
import {
  contentQuery,
  editorialListView,
} from '../../../../features/admin-layout/editorial-list-data';

import { FakeContentAdministrationApi } from './fake-content-administration';
import { FakeEditorPagesApi, FakePageStore } from './fake-editor-pages';

it('shares search with the picker, copies independently and continues a bulk action after a refused item', async () => {
  TestBed.configureTestingModule({
    providers: [
      FakeEditorPagesApi,
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });
  const api = TestBed.inject(FakeContentAdministrationApi);
  const editor = TestBed.inject(FakeEditorPagesApi);
  await expect(firstValueFrom(api.save(null, { name: '', blocks: [] }))).rejects.toHaveProperty(
    'violations',
    [{ field: 'name', code: 'required' }],
  );
  const created = await firstValueFrom(
    api.save(null, {
      name: 'ÜbEr gallery',
      type: 'section',
      blocks: [
        {
          type: 'text',
          version: 1,
          shared: {},
          translations: { en: { body: 'ÄpFeL canary' } },
          omittedIn: [],
        },
      ],
    }),
  );
  const query = contentQuery(editorialListView('content', () => null, true));
  expect((await firstValueFrom(api.list({ ...query, search: 'äpfel' }, 'en'))).total).toBe(1);
  expect((await firstValueFrom(editor.contents('ÄPFEL', '', 1))).total).toBe(1);
  for (const search of ['body', 'translations', created.id])
    expect((await firstValueFrom(api.list({ ...query, search }, 'en'))).total).toBe(0);
  const copy = await firstValueFrom(api.copy(created.id, 'Independent (copy)'));
  expect((await firstValueFrom(editor.content(copy.id))).usedOnCount).toBe(0);
  expect((await firstValueFrom(editor.content(copy.id))).blocks[0]?.id).not.toBe(
    (await firstValueFrom(editor.content(created.id))).blocks[0]?.id,
  );
  const page = [...TestBed.inject(FakePageStore).pages.values()][0];
  if (!page) throw new Error('Missing page');
  const attached = await firstValueFrom(
    editor.save(page.id, {
      ...page,
      listingType: page.listingType ?? undefined,
      contents: [{ contentId: copy.id }],
    }),
  );
  await firstValueFrom(api.change(copy, 'trash'));
  await firstValueFrom(
    editor.save(page.id, {
      ...attached,
      listingType: attached.listingType ?? undefined,
      contents: [{ contentId: copy.id }],
    }),
  );
  expect((await firstValueFrom(editor.content(copy.id))).trashed).toBe(true);
  expect((await firstValueFrom(editor.content(copy.id))).version).toBe(2);
  const bulk = await firstValueFrom(api.bulk('delete', [created, { ...copy, version: 2 }]));
  expect(bulk.items.map(item => item.changed)).toEqual([false, true]);
  expect(TestBed.inject(FakePageStore).contents.has(created.id)).toBe(true);
  expect(TestBed.inject(FakePageStore).contents.has(copy.id)).toBe(false);
});
