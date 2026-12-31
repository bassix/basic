import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  ApiError,
  ContentAdministrationApi,
  EditorPagesApi,
  ModuleState,
  PageAdministrationApi,
  type PageListItem,
  PagePublicationApi,
  SiteApi,
} from '@basic/api';
import {
  FAKE_API_OPTIONS,
  FAKE_MEDIA,
  FakeContentAdministrationApi,
  FakeContentSiteApi,
  FakeEditorPagesApi,
  FakePageAdministrationApi,
  FakePageStore,
} from '@basic/api/fake';
import { Pagination, type Select, Table, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { BlogTaxonomyApi } from '@basic/contexts/blog/api';
import { AdminLanguage } from '@basic/features/admin-language';
import { TranslocoService } from '@jsverse/transloco';
import { map, of, Subject, throwError } from 'rxjs';

import admin from '../../../i18n/en/admin.json';
import polish from '../../../i18n/pl/admin.json';
import { polyfillDialog } from '../../../testing/dialog';
import { find, frame, plainText, settleAlerts } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { PageLifecycle } from '../editorial-lifecycle/editorial-lifecycle';

import { AdminPageList } from './editorial-list';

async function render(
  permissions = ['page.read', 'page.write', 'page.delete', 'page.publish', 'structure.read'],
  query = '',
  flags: Partial<Pick<PageListItem, 'home' | 'hasDescendants' | 'languages' | 'publishedAt'>> = {},
  kind: 'page' | 'content' | 'post' = 'page',
) {
  polyfillDialog();
  const asset = FAKE_MEDIA[0];
  if (!asset) throw new Error('Missing media fixture');
  const live = new Set<string>();
  const locale = signal('en');
  const imageTitle: { en?: string } = {};
  const publication = {
    checkSelection: jest.fn((ids: string[], locale: string) =>
      of({
        items: ids.map((id, index) => ({
          id,
          retainedDate: index === 0 ? flags.publishedAt : null,
          language: {
            locale,
            version: 1,
            state: live.has(id) ? 'published' : 'draft',
            hasTranslation: true,
          },
          check: {
            sharedContents: [
              {
                name: 'Shared text',
                pages: [...live, 'outside'].map(pageId => ({
                  pageId,
                  title: pageId === 'outside' ? 'Also live' : 'Selected title',
                  publishedLanguages: [locale],
                })),
              },
            ],
            pageVersion: 1,
            checkRevisions: { [locale]: locale + '-digest' },
            truncated: false,
            references:
              locale === 'de'
                ? [
                    {
                      id: asset.id,
                      version: 4,
                      state: 'releasable',
                      usedIn: [{ place: 'block', locale }],
                      asset: { ...asset, filename: null, title: imageTitle, trashed: false },
                    },
                  ]
                : [],
          },
        })),
      }),
    ),
  };
  const terms = {
    list: jest.fn((kind: string, _root?: string, trash?: boolean) =>
      of({
        items: [
          {
            id: trash
              ? '11111111-2222-5333-8444-555555555556'
              : '11111111-2222-5333-8444-555555555555',
            trashed: trash ?? false,
            parentId: null,
            translations: [
              { locale: 'de', name: 'Deutsch' },
              { locale: 'en', name: trash ? 'Archived' : kind === 'tags' ? 'Local' : 'News' },
            ],
          },
        ],
      }),
    ),
  };
  const allowed = signal(permissions);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        {
          path: 'content/' + (kind === 'content' ? 'blocks' : kind === 'post' ? 'posts' : 'pages'),
          component: AdminPageList,
          data: { editorialKind: kind, fixedKind: kind },
        },
      ]),
      provideCoreTexts(),
      { provide: PagePublicationApi, useValue: publication },
      { provide: BlogTaxonomyApi, useValue: terms },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
      { provide: ContentAdministrationApi, useClass: FakeContentAdministrationApi },
      { provide: PageAdministrationApi, useClass: FakePageAdministrationApi },
      { provide: EditorPagesApi, useClass: FakeEditorPagesApi },
      { provide: SiteApi, useClass: FakeContentSiteApi },
      { provide: AdminLanguage, useValue: { locale } },
      {
        provide: AdminSession,
        useValue: {
          can: (permission: string) => allowed().includes(permission),
          permissions: computed(() => new Set(allowed())),
          me: () => ({ id: 'editor' }),
          generation: signal(1),
        },
      },
    ],
  });
  TestBed.inject(ModuleState).adopt(['blog']);
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const api = TestBed.inject(PageAdministrationApi);
  const originalList = api.list.bind(api);
  const reads = jest.spyOn(api, 'list').mockImplementation((query, locale) =>
    originalList(query, locale).pipe(
      map(result => ({
        ...result,
        items: result.items.map((item, index) => (index === 0 ? { ...item, ...flags } : item)),
      })),
    ),
  );
  if (kind === 'content') {
    const store = TestBed.inject(FakePageStore);
    for (let i = 0; i < 2; i++)
      store.contents.set('content-' + i, {
        id: 'content-' + i,
        version: 1,
        name: i === 0 ? 'Reference gallery' : 'On no page',
        type: 'section',
        blockTypes: ['text'],
        blocks: [
          {
            type: 'text',
            version: 1,
            shared: {},
            translations: { en: { body: 'Äpfel canary' } },
            omittedIn: [],
          },
        ],
        trashed: false,
        languages: [
          { locale: 'en', state: 'published', unpublishedChanges: true },
          { locale: 'fr', state: 'draft', unpublishedChanges: false },
        ],
        usedOnCount: 0,
        usedOn: [],
      });
    for (const page of store.pages.values())
      store.pages.set(page.id, {
        ...page,
        trashed: false,
        contents: [{ ...store.readContent('content-0'), contentId: 'content-0', position: 0 }],
      });
  }
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(
    '/content/' + (kind === 'content' ? 'blocks' : kind === 'post' ? 'posts' : 'pages') + query,
    AdminPageList,
  );
  await settle(harness.fixture);
  const root = harness.routeNativeElement;
  if (!root) throw new Error('Missing page list');
  return { root, harness, api, reads, allowed, terms, publication, live, locale, imageTitle };
}
function button(root: HTMLElement, label: string): HTMLButtonElement {
  const match = [...root.querySelectorAll('button')].find(
    button => button.textContent?.trim() === label,
  );
  if (!match) throw new Error(`Missing button ${label}`);
  return match;
}
afterEach(() => {
  document.body.replaceChildren();
  jest.restoreAllMocks();
});

it('links the translated post chips to the address and clears both filters', async () => {
  const id = '11111111-2222-5333-8444-555555555555';
  const { root, reads, harness } = await render(
    ['blog.read', 'page.read'],
    `?category=${id}&tag=${id}`,
    {},
    'post',
  );
  expect(reads).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'post', category: id, tag: id }),
    'en',
  );
  expect(root.querySelector('bx-active-filters[data-shown]')?.textContent).toContain(
    'Category: News',
  );
  expect(root.querySelector('bx-active-filters[data-shown]')?.textContent).toContain('Tag: Local');
  button(root, 'Clear filters').click();
  await settle(harness.fixture);
  expect(TestBed.inject(Router).url).not.toMatch(/category=|tag=/);
});
it('names a trashed tag from its deletion link and distinguishes a deleted tag', async () => {
  const { root, terms, harness } = await render(
    ['blog.read', 'page.read'],
    '?tag=11111111-2222-5333-8444-555555555556',
    {},
    'post',
  );
  expect(terms.list).toHaveBeenCalledWith('tags', undefined, true);
  expect(root.querySelector('bx-active-filters[data-shown]')?.textContent).toContain(
    'Tag: Archived',
  );
  await harness.navigateByUrl(
    '/content/posts?tag=11111111-2222-5333-8444-555555555557',
    AdminPageList,
  );
  await settle(harness.fixture);
  expect(root.querySelector('bx-active-filters[data-shown]')?.textContent).toContain(
    'no longer exists',
  );
  expect(root.querySelector('bx-action-bar')?.textContent).toContain('no longer exists');
});

it('keeps taxonomy reads and hidden filters off Pages', async () => {
  const { terms, reads } = await render(
    ['blog.read', 'page.read'],
    '?type=post&tag=11111111-2222-5333-8444-555555555555',
  );
  expect(terms.list).not.toHaveBeenCalled();
  expect(reads.mock.calls[0]?.[0]).not.toHaveProperty('tag');
});
it.each(['Private cover', ''])(
  'checks one language again and waits for explicit release without delete access (%s)',
  async title => {
    const { root, harness, api, publication, imageTitle } = await render([
      'page.read',
      'page.publish',
      'page.write',
      'content.read',
      'media.publish',
    ]);
    if (title) imageTitle.en = title;
    const publish = jest
      .spyOn(api, 'publish')
      .mockImplementation(items =>
        of({ items: items.map(item => ({ id: item.id, changed: true, reason: null })) }),
      );
    const table = harness.fixture.debugElement.query(By.directive(Table))
      .componentInstance as Table;
    const id = String(table.rows()[0]?.['selectionId']);
    table.selectedIdsChange.emit([id]);
    await settle(harness.fixture);
    button(root, 'Publish').click();
    await settle(harness.fixture);
    expect(button(root, 'Unpublish')).toBeDefined();
    expect(root.querySelector('bx-list-toolbar [data-action="trash"]')).toBeNull();
    expect(publication.checkSelection).toHaveBeenCalledWith([id], 'en');
    const select = harness.fixture.debugElement.query(By.css('dialog[open] bx-select'))
      .componentInstance as Select;
    select.value.set('de');
    await settle(harness.fixture);
    const dialog = root.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing dialog');
    expect(dialog.textContent).toContain(title || 'Untitled');
    expect(dialog.querySelector('.image-row img')?.getAttribute('src')).toMatch(/\S/);
    expect(dialog.querySelector('.image-row .address')?.textContent).toContain(
      'In content blocks: Deutsch',
    );
    expect(publish).not.toHaveBeenCalled();
    button(dialog, 'Publish with 1 image').click();
    await settle(harness.fixture);
    expect(publish).toHaveBeenCalledWith([
      expect.objectContaining({
        id,
        locale: 'de',
        checkRevision: 'de-digest',
        releaseMedia: [{ id: FAKE_MEDIA[0]?.id, version: 4 }],
      }),
    ]);
    await frame();
    harness.fixture.detectChanges();
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('1 published.');
  },
);

it.each([1, 2, 5])('translates the Polish warning for %i live pages', async count => {
  const { root, harness, live, locale } = await render([
    'page.read',
    'page.publish',
    'page.write',
    'content.read',
  ]);
  locale.set('pl');
  const text = TestBed.inject(TranslocoService);
  text.setTranslation({ admin: polish }, 'pl', { merge: true });
  await useLanguage('pl');
  await settle(harness.fixture);
  for (let i = 1; i < count; i++) live.add('other-' + i);
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  table.selectedIdsChange.emit([String(table.rows()[0]?.['selectionId'])]);
  await settle(harness.fixture);
  button(root, polish.blog.publish).click();
  await settle(harness.fixture);
  const dialog = root.querySelector('dialog[open]');
  expect(dialog?.textContent).toContain(
    'Spowoduje to również aktualizację ' +
      count +
      (count === 1 ? ' innej strony' : ' innych stron'),
  );
  expect(dialog?.textContent).toContain(polish.publishDialog.shared.selectionHint);
});

it('puts the failed check and retry in the same alert', async () => {
  const { root, harness, publication } = await render([
    'page.read',
    'page.publish',
    'page.write',
    'content.read',
  ]);
  publication.checkSelection.mockReturnValueOnce(throwError(() => new ApiError(503)));
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  table.selectedIdsChange.emit([String(table.rows()[0]?.['selectionId'])]);
  await settle(harness.fixture);
  button(root, 'Publish').click();
  await settle(harness.fixture);
  const alert = root.querySelector('dialog[open] bx-alert');
  expect(alert?.textContent).toContain(admin.selection.reason.checkFailed);
  expect(alert?.querySelector('button')?.textContent).toContain(admin.legal.retry);
});

it.each([1, 2])('names selected live pages before confirming with %i live', async count => {
  const { root, harness, api, live } = await render([
    'page.read',
    'page.publish',
    'page.write',
    'content.read',
  ]);
  const publish = jest.spyOn(api, 'publish');
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  const rows = table.rows().slice(0, 2);
  const ids = rows.map(row => String(row['selectionId']));
  for (const id of ids.slice(-count)) live.add(id);
  table.selectedIdsChange.emit(ids);
  await settle(harness.fixture);
  button(root, 'Publish').click();
  await settle(harness.fixture);
  const dialog = root.querySelector<HTMLElement>('dialog[open]');
  if (!dialog) throw new Error('Missing publication confirmation');
  expect(dialog.querySelector('[role=status]')?.textContent).toContain(
    `${2 - count} of 2 can be published`,
  );
  expect(dialog.textContent).toContain(String(rows[1]?.['title']));
  expect(dialog.textContent).toContain('Already in this state');
  if (count === 1) {
    expect(dialog.textContent).toContain('Selected title');
    expect(dialog.textContent).toContain('Also live');
  }
  expect(button(dialog, 'Publish').disabled).toBe(count === 2);
  expect(publish).not.toHaveBeenCalled();
});

it.each([
  [403, 'Missing permission'],
  [413, 'The request was refused'],
  [422, 'The request was refused'],
  [429, 'The request was refused'],
  [408, 'Result unknown'],
  [503, 'Result unknown'],
  [0, 'Result unknown'],
] as const)('reports publication failure %i without replay', async (status, reason) => {
  const { root, harness, api } = await render([
    'page.read',
    'page.publish',
    'page.write',
    'content.read',
  ]);
  const publish = jest
    .spyOn(api, 'publish')
    .mockReturnValue(throwError(() => new ApiError(status, {})));
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  table.selectedIdsChange.emit([String(table.rows()[0]?.['selectionId'])]);
  await settle(harness.fixture);
  button(root, 'Publish').click();
  await settle(harness.fixture);
  const dialog = root.querySelector<HTMLElement>('dialog[open]');
  if (!dialog) throw new Error('Missing publication confirmation');
  button(dialog, 'Publish').click();
  await settle(harness.fixture);
  await frame();
  harness.fixture.detectChanges();
  expect(root.querySelector('bx-list-report')?.textContent).toContain(reason);
  expect(publish).toHaveBeenCalledTimes(1);
});

it('reports a refused draft by title without losing other publications', async () => {
  const { root, harness, api, publication } = await render(
    ['page.read', 'page.publish', 'page.write', 'content.read'],
    '?language=fr',
    { publishedAt: '2036-01-01T12:00:00Z' },
  );
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  const [first, second] = table.rows();
  if (!first || !second) throw new Error('Missing publication fixtures');
  const ids = [first, second].map(row => String(row['selectionId']));
  jest.spyOn(api, 'publish').mockReturnValue(
    of({
      items: ids.map((id, i) => ({
        id,
        changed: i === 0,
        reason: i === 0 ? null : 'version_conflict',
      })),
    }),
  );
  table.selectedIdsChange.emit(ids);
  await settle(harness.fixture);
  button(root, 'Publish').click();
  await settle(harness.fixture);
  expect(publication.checkSelection).toHaveBeenCalledTimes(1);
  expect(publication.checkSelection).toHaveBeenCalledWith(ids, 'fr');
  const dialog = root.querySelector<HTMLElement>('dialog[open]');
  if (!dialog) throw new Error('Missing publication confirmation');
  expect(dialog.textContent).toContain('2036');
  expect(dialog.textContent?.match(/Also live/g)).toHaveLength(1);
  expect(dialog.textContent).not.toContain('Selected title');
  expect(api.publish).not.toHaveBeenCalled();
  button(dialog, 'Publish').click();
  await settle(harness.fixture);
  await frame();
  harness.fixture.detectChanges();
  const result = root.querySelector('bx-list-report');
  expect(result?.textContent).toContain('1 published, 1 skipped');
  expect(result?.querySelectorAll('li')).toHaveLength(2);
  // First what was published with a remark, then what was not.
  const [remark, refusal] = [...(result?.querySelectorAll('li') ?? [])].map(row => row.textContent);
  expect(remark).toContain('2036');
  expect(refusal).toContain(String(second['title']));
  expect(refusal).toContain('Version or state conflict');
});

it.each(['page', 'content'] as const)(
  'shows a changed published language in both status groups in the %s list',
  async kind => {
    const { root } = await render(
      [kind + '.read'],
      '',
      { languages: [{ locale: 'en', state: 'published', unpublishedChanges: true }] },
      kind,
    );
    const states = root.querySelector('tbody bx-list-language-states');
    expect(states?.querySelectorAll('[aria-label="Published: English"]').length).toBe(1);
    expect(states?.querySelectorAll('[aria-label="Unpublished changes: English"]').length).toBe(1);
  },
);

it('retries only refused items after address confirmation in a partially committed delete', async () => {
  const { root, harness, api } = await render();
  const store = TestBed.inject(FakePageStore);
  const records = [...store.pages.values()].slice(0, 2);
  for (const page of records) store.pages.set(page.id, { ...page, trashed: true });
  await harness.navigateByUrl('/content/pages?status=trash', AdminPageList);
  await settle(harness.fixture);
  const ids = records.map(page => page.id);
  const refused = ids[1];
  if (!refused) throw new Error('Missing fixture');
  const bulk = jest
    .spyOn(api, 'bulk')
    .mockReturnValueOnce(
      of({
        items: ids.map((id, index) => ({
          id,
          changed: index === 0,
          reason: index === 0 ? null : 'paths_change',
          ...(index === 0
            ? {}
            : { paths: [{ locale: 'en' as const, from: '/en/parent/child', to: '/en/child' }] }),
        })),
      }),
    )
    .mockReturnValueOnce(of({ items: [{ id: refused, changed: true, reason: null }] }));
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  table.selectedIdsChange.emit(ids);
  await settle(harness.fixture);
  button(
    root.querySelector<HTMLElement>('bx-list-toolbar .bulk') ?? root,
    'Delete permanently',
  ).click();
  await settle(harness.fixture);
  const confirmation = root.querySelector<HTMLElement>('dialog[open]');
  if (!confirmation) throw new Error('Missing bulk confirmation');
  button(confirmation, 'Delete permanently').click();
  await settle(harness.fixture);
  const paths = root.querySelector<HTMLElement>('bx-page-path-confirmation dialog[open]');
  if (!paths) throw new Error('Missing address confirmation');
  button(paths, 'Confirm').click();
  await settle(harness.fixture);
  expect(
    bulk.mock.calls.map(([, items, confirmed]) => ({ ids: items.map(item => item.id), confirmed })),
  ).toEqual([
    { ids, confirmed: undefined },
    { ids: [refused], confirmed: true },
  ]);
});

it('keeps the trash view in the address, removes incompatible filters and exposes card heading actions', async () => {
  const { root, harness } = await render(undefined, '?state=draft&language=fr');
  expect(root.textContent).toContain('Status per language');
  expect(root.querySelector('bx-tab:not([hidden]) form')).not.toBeNull();
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  expect(table.columns().map(column => column.key)).toEqual([
    'title',
    'type',
    'state',
    'changed',
    'actions',
  ]);
  expect(table.columns().at(-1)?.cardHeading).toBe(true);
  expect(table.cardBreakpoint()).toBe('lg');
  expect(
    [...root.querySelectorAll('thead th[data-width]')].map(th => th.getAttribute('data-width')),
  ).toEqual(['type', 'states', 'changed', 'menu']);
  button(root, 'Trash (1)').click();
  await settle(harness.fixture);
  expect(TestBed.inject(Router).url).toContain('status=trash');
  expect(root.textContent).toContain('Nothing is deleted automatically.');
  const trashTable = harness.fixture.debugElement.query(By.directive(Table))
    .componentInstance as Table;
  expect(trashTable.columns().map(column => column.key)).toEqual([
    'title',
    'type',
    'changed',
    'actions',
  ]);
  expect(
    [...root.querySelectorAll('thead th[data-width]')].map(th => th.getAttribute('data-width')),
  ).toEqual(['type', 'changed', 'restore']);
  expect(root.querySelector('form')?.textContent).not.toContain('Status');
  expect(root.querySelector('form')?.textContent).not.toContain('Language');
});
it('offers no protected selection, trash view, unpublish or creation without the corresponding permission', async () => {
  const { root, reads } = await render(['page.read'], '?status=trash');
  expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  expect(root.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
  expect([...root.querySelectorAll('[role="tab"]')].map(tab => tab.textContent?.trim())).toEqual([
    'Pages (3)',
  ]);
  expect(root.querySelector('.actions')?.textContent?.trim()).toBe('');
  expect(reads.mock.calls.every(([query]) => query.status === '')).toBe(true);
  expect(reads).toHaveBeenCalledTimes(1);
  expect(root.querySelector('a.title')?.getAttribute('href')).toContain('/content/pages/');
});
it('names the number of pages only once it is known', async () => {
  const { root, harness, reads } = await render();
  const count = root.querySelector('.count');
  expect(count?.textContent?.trim()).toMatch(/^[1-9]/);
  reads.mockReturnValue(throwError(() => new ApiError(500)));
  const list = harness.routeDebugElement?.componentInstance as { list: { reload(): boolean } };
  list.list.reload();
  await settle(harness.fixture);
  expect(root.querySelector('bx-error-state')).not.toBeNull();
  expect(count?.textContent?.trim()).toBe('');
});

it('publishes every batch of the confirmed drafts although the list answers before and in between', async () => {
  const { root, harness, api, reads, publication } = await render([
    'page.read',
    'page.publish',
    'page.write',
    'content.read',
  ]);
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  const ids = table
    .rows()
    .slice(0, 2)
    .map(row => String(row['selectionId']));
  const checked = publication.checkSelection.getMockImplementation();
  // Too large for one request: two batches.
  publication.checkSelection.mockImplementation((ids: string[], locale: string) =>
    (checked?.(ids, locale) ?? of({ items: [] })).pipe(
      map(({ items }) => ({
        items: items.map(item => ({
          ...item,
          check: { ...item.check, checkRevisions: { [locale]: 'x'.repeat(17000) } },
        })),
      })),
    ),
  );
  const answer = reads.getMockImplementation();
  const list = harness.routeDebugElement?.componentInstance as { list: { reload(): boolean } };
  // Each answer leaves out the first draft: somebody added a page above it.
  const reload = async (): Promise<void> => {
    reads.mockImplementation((query, locale) =>
      (answer?.(query, locale) ?? of()).pipe(
        map(page => ({ ...page, items: page.items.filter(item => item.id !== ids[0]) })),
      ),
    );
    list.list.reload();
    await settle(harness.fixture);
  };
  const first = new Subject<{ items: { id: string; changed: boolean; reason: null }[] }>();
  const publish = jest
    .spyOn(api, 'publish')
    .mockReturnValueOnce(first)
    .mockImplementation(batch =>
      of({ items: batch.map(({ id }) => ({ id, changed: true, reason: null })) }),
    );
  table.selectedIdsChange.emit(ids);
  await settle(harness.fixture);
  button(root, 'Publish').click();
  await settle(harness.fixture);
  await reload();
  const dialog = root.querySelector<HTMLElement>('dialog[open]');
  if (!dialog) throw new Error('The answer closed the confirmation');
  button(dialog, 'Publish').click();
  await settle(harness.fixture);
  reads.mockImplementation(answer);
  list.list.reload();
  await settle(harness.fixture);
  first.next({ items: ids.slice(0, 1).map(id => ({ id, changed: true, reason: null })) });
  first.complete();
  await settle(harness.fixture);
  await frame();
  harness.fixture.detectChanges();
  expect(publish.mock.calls.map(([batch]) => batch.map(({ id }) => id))).toEqual(
    ids.map(id => [id]),
  );
  expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('2 published.');
});

it('names posts in the single dialog, the selection and its toast', async () => {
  const { root, harness, api } = await render(undefined, '', {}, 'post');
  const row = root.querySelector<HTMLElement>('tbody .row-actions');
  if (!row) throw new Error('Missing post actions');
  button(row, 'Move to trash').click();
  await settle(harness.fixture);
  const dialog = root.querySelector<HTMLElement>('dialog[open]');
  if (!dialog) throw new Error('Missing confirmation');
  expect(dialog.textContent).toContain('The post “A new beginning”');
  button(dialog, 'Cancel').click();
  await settle(harness.fixture);
  const post = [...TestBed.inject(FakePageStore).pages.values()].find(page => page.type === 'post');
  if (!post) throw new Error('Missing post');
  jest
    .spyOn(api, 'bulk')
    .mockReturnValue(of({ items: [{ id: post.id, changed: true, reason: null }] }));
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  table.selectedIdsChange.emit([post.id]);
  await settle(harness.fixture);
  button(root.querySelector<HTMLElement>('bx-list-toolbar .bulk') ?? root, 'Move to trash').click();
  await settle(harness.fixture);
  const bulk = root.querySelector<HTMLElement>('dialog[open]');
  if (!bulk) throw new Error('Missing bulk confirmation');
  expect(bulk.textContent).toContain('The selected post goes offline');
  button(bulk, 'Move to trash').click();
  await settle(harness.fixture);
  await frame();
  harness.fixture.detectChanges();
  expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('1 post moved to the trash.');
});

async function showPosts(harness: RouterTestingHarness, store: FakePageStore): Promise<void> {
  for (const page of store.pages.values())
    store.pages.set(page.id, { ...page, type: 'post', publishedAt: '2026-01-01T00:00:00Z' });
  const list = harness.routeDebugElement?.componentInstance as { list: { reload(): boolean } };
  list.list.reload();
  await settle(harness.fixture);
}

it('explains how to keep other pages unchanged when publishing several posts', async () => {
  const { root, harness } = await render(
    ['page.read', 'page.publish', 'page.write', 'content.read'],
    '',
    {},
    'post',
  );
  await showPosts(harness, TestBed.inject(FakePageStore));
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  table.selectedIdsChange.emit(
    table
      .rows()
      .slice(0, 2)
      .map(row => String(row['selectionId'])),
  );
  await settle(harness.fixture);
  button(root, 'Publish').click();
  await settle(harness.fixture);
  expect(root.querySelector('dialog[open]')?.textContent).toContain('for the selected posts.');
});

it.each(['page', 'post'] as const)(
  'confirms a %s selection once and reports every item the backend refused',
  async kind => {
    const { root, harness, api } = await render(undefined, '', {}, kind);
    const store = TestBed.inject(FakePageStore);
    if (kind === 'post') await showPosts(harness, store);
    const ids = [...store.pages.keys()].slice(0, 2);
    // Posts at the same publication time appear in descending ID order.
    if (kind === 'post') ids.reverse();
    const bulk = jest.spyOn(api, 'bulk').mockReturnValue(
      of({
        items: ids.map((id, index) => ({
          id,
          changed: index === 0,
          reason: index === 0 ? null : 'forbidden',
        })),
      }),
    );
    const table = harness.fixture.debugElement.query(By.directive(Table))
      .componentInstance as Table;
    table.selectedIdsChange.emit(ids);
    await settle(harness.fixture);
    const bar = root.querySelector<HTMLElement>('bx-list-toolbar .bulk');
    if (!bar) throw new Error('Missing selection bar');
    button(bar, 'Move to trash').click();
    await settle(harness.fixture);
    // A replacement row must not replace the revisions in the open confirmation.
    for (const id of ids) {
      const row = store.pages.get(id);
      if (row) store.pages.set(id, { ...row, version: 2, publicationRevision: 'newer' });
    }
    const list = harness.routeDebugElement?.componentInstance as { list: { reload(): boolean } };
    list.list.reload();
    await settle(harness.fixture);
    const dialog = root.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing confirmation');
    expect(dialog.textContent).toContain('Their contents stay.');
    expect(dialog.textContent).toContain(
      kind === 'post' ? 'selected posts (2)' : 'selected pages (2)',
    );
    button(dialog, 'Move to trash').click();
    await settle(harness.fixture);
    expect(bulk).toHaveBeenCalledTimes(1);
    expect(bulk.mock.calls[0]?.[1]).toEqual(
      ids.map(id => ({ id, version: 1, publicationRevision: id })),
    );
    await frame();
    harness.fixture.detectChanges();
    expect(root.querySelector('bx-list-report li')?.textContent).toContain('Missing permission.');
    if (kind === 'post')
      expect(root.querySelector('bx-list-report .summary')?.textContent).toBe(
        '1 post moved to the trash, 1 skipped.',
      );
    expect(root.ownerDocument.activeElement).toBe(
      root.querySelector('bx-list-report .details button'),
    );
  },
);
it('names a restore collision and restores a page without a confirmation before focusing the count', async () => {
  const { root, harness, api } = await render(undefined, '?status=trash');
  const change = jest.spyOn(api, 'change').mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(409, {
          code: 'route_collision',
          editor: {
            conflicts: [],
            collision: { locale: 'en', path: '/en/services', title: 'Services', pageId: 'owner' },
          },
        }),
    ),
  );
  const rowActions = root.querySelector<HTMLElement>('tbody .row-actions');
  if (!rowActions) throw new Error('Missing row action');
  button(rowActions, 'Restore').click();
  await settle(harness.fixture);
  expect(root.textContent).toContain('the address /en/services now belongs to "Services"');
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(root.querySelectorAll('[data-lifecycle-error]')).toHaveLength(1);
  expect(root.querySelector('bx-page-lifecycle')?.textContent).not.toContain('Try again');
  button(rowActions, 'Restore').click();
  await settle(harness.fixture);
  expect(change).toHaveBeenCalledTimes(2);
  expect(root.ownerDocument.activeElement).toBe(root.querySelector('.count'));
});

it.each([
  ['a copy', 'Make a copy', '', false],
  ['a restored entry', 'Restore', '?status=trash', false],
  ['a refused restore', 'Restore', '?status=trash', true],
])(
  'goes back to the list after %s only while nobody has gone on',
  async (_, action, query, refused) => {
    for (const goesOn of [false, true]) {
      TestBed.resetTestingModule();
      const { root, harness } = await render(
        ['content.read', 'content.write', 'content.delete'],
        '',
        {},
        'content',
      );
      const store = TestBed.inject(FakePageStore);
      if (query)
        for (const [id, row] of store.contents) store.contents.set(id, { ...row, trashed: true });
      const path = TestBed.inject(Router).url.split('?')[0] ?? '';
      await harness.navigateByUrl(path + (query || '?search='), AdminPageList);
      await settle(harness.fixture);
      const api = TestBed.inject(ContentAdministrationApi);
      const answer = new Subject<never>();
      jest.spyOn(api, 'copy').mockReturnValue(answer);
      jest.spyOn(api, 'change').mockReturnValue(answer);
      const rows = root.querySelectorAll<HTMLElement>('tbody tr');
      const [first, second] = rows;
      if (!first || !second) throw new Error('Missing rows');
      button(first, action).click();
      await frame();
      const trigger = second.querySelector<HTMLButtonElement>('bx-menu-button .trigger');
      if (goesOn) trigger?.focus();
      if (goesOn) trigger?.click();
      harness.fixture.detectChanges();
      await frame();
      if (refused) answer.error(new ApiError(409, { code: 'version_conflict' }));
      else {
        answer.next({ id: 'item', changed: true, reason: null } as never);
        answer.complete();
      }
      await settle(harness.fixture);
      expect(trigger?.getAttribute('aria-expanded')).toBe(String(goesOn));
      const focused = root.ownerDocument.activeElement;
      expect(focused?.closest(goesOn ? 'bx-menu-button' : '.count')).toBe(
        goesOn ? trigger?.parentElement : root.querySelector('.count'),
      );
    }
  },
);
it('says only how long to wait after a limited copy, and nothing more once the next one has worked', async () => {
  const { root, harness } = await render(['content.read', 'content.write'], '', {}, 'content');
  const copy = jest
    .spyOn(TestBed.inject(ContentAdministrationApi), 'copy')
    .mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));
  const messages = async (): Promise<string[]> => {
    button(find(root, 'tbody tr'), 'Make a copy').click();
    await settle(harness.fixture);
    await settleAlerts(harness.fixture);
    return Array.from(root.querySelectorAll('bx-alert .text'), plainText);
  };
  expect(await messages()).toEqual(['Please try again in 2 minutes, 5 seconds.']);
  expect(await messages()).toEqual([]);
  expect(copy).toHaveBeenCalledTimes(2);
});

it('focuses the count after a single trash action has closed and restored its opener focus', async () => {
  const { root, harness, api, reads } = await render();
  expect(reads).toHaveBeenCalledTimes(1);
  const change = jest.spyOn(api, 'change');
  const menu = root.querySelector<HTMLButtonElement>('tbody bx-menu-button button');
  menu?.click();
  await settle(harness.fixture);
  button(root.querySelector<HTMLElement>('tbody .row-actions') ?? root, 'Move to trash').click();
  await settle(harness.fixture);
  const dialog = root.querySelector<HTMLElement>('bx-page-lifecycle dialog[open]');
  if (!dialog) throw new Error('Missing trash confirmation');
  button(dialog, 'Move to trash').click();
  await settle(harness.fixture);
  await frame();
  harness.fixture.detectChanges();
  expect(change).toHaveBeenCalledTimes(1);
  expect(root.querySelector('bx-page-lifecycle dialog[open]')).toBeNull();
  expect(root.ownerDocument.activeElement).toBe(root.querySelector('.count'));
});

it('includes the home and descendant consequences once in the bulk trash confirmation', async () => {
  const { root, harness } = await render(undefined, '', { home: true, hasDescendants: true });
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  const id = table.rows()[0]?.['selectionId'];
  if (typeof id !== 'string') throw new Error('Missing row');
  table.selectedIdsChange.emit([id]);
  await settle(harness.fixture);
  button(root.querySelector<HTMLElement>('bx-list-toolbar .bulk') ?? root, 'Move to trash').click();
  await settle(harness.fixture);
  const dialog = root.querySelector<HTMLElement>('dialog[open]');
  expect(dialog?.textContent).toContain(admin.page.list.trashHome);
  expect(dialog?.textContent).toContain(admin.page.list.trashDescendants);
});

it('renders the Contents columns, bounded use titles and hint preferences with the shared table', async () => {
  const { root, harness } = await render(
    ['content.read', 'content.write', 'content.delete', 'page.read'],
    '',
    {},
    'content',
  );
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  expect(table.columns().map(column => column.key)).toEqual([
    'name',
    'usage',
    'state',
    'changed',
    'actions',
  ]);
  expect(root.textContent).toContain('Used on 4 pages');
  expect(root.querySelector('.cards bx-chip')?.hasAttribute('data-wrap')).toBe(true);
  expect(
    root.querySelector('.cards bx-list-language-states bx-badge')?.hasAttribute('data-wrap'),
  ).toBe(true);
  expect(root.textContent).toContain('and 1 more');
  expect(root.textContent).toContain('1 block: Text');
  expect(root.querySelector('a.title')?.getAttribute('href')).toContain('/content/blocks/');
  const info = root.querySelector<HTMLButtonElement>(
    'bx-icon-button button[aria-label="Show hint"]',
  );
  info?.click();
  await settle(harness.fixture);
  expect(root.textContent).toContain('A content on no page is not public.');
  expect(localStorage.getItem('bx_admin_hints:editor')).toContain('contents.reuse');
  button(root, 'Hide hint').click();
  await settle(harness.fixture);
  expect(root.textContent).not.toContain('A content on no page is not public.');
});

it('withholds content mutation controls, trash, selection and page titles without their permissions', async () => {
  const { root } = await render(['content.read'], '?status=trash', {}, 'content');
  expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  expect(root.querySelector('.actions')?.textContent?.trim()).toBe('');
  expect(root.textContent).not.toContain('Trash (');
  expect(root.textContent).not.toContain('Services');
  expect(root.textContent).toContain('Used on 4 pages');
  expect(root.querySelector('a.title')?.getAttribute('href')).toContain('/content/blocks/');
});

it('checks every affected page before content trash and names the public pages', async () => {
  const { root, harness } = await render(
    ['content.read', 'content.delete', 'page.read'],
    '',
    {},
    'content',
  );
  const api = TestBed.inject(ContentAdministrationApi);
  const check = jest.spyOn(api, 'trashCheck');
  const row = root.querySelector<HTMLElement>('tbody .row-actions');
  if (!row) throw new Error('Missing content row');
  button(row, 'Move to trash').click();
  await settle(harness.fixture);
  const dialog = root.querySelector<HTMLElement>('bx-page-lifecycle dialog[open]');
  if (!dialog) throw new Error('Missing confirmation');
  expect(check).toHaveBeenCalledTimes(1);
  expect(dialog.textContent).toContain('Services');
  expect(dialog.textContent).toContain('The website changes immediately.');
  button(dialog, 'Move to trash').click();
  await settle(harness.fixture);
  expect(TestBed.inject(FakePageStore).readContent('content-0').trashed).toBe(true);
});

it('counts used contents in the one bulk confirmation and reports individual refusals', async () => {
  const { root, harness } = await render(['content.read', 'content.delete'], '', {}, 'content');
  const api = TestBed.inject(ContentAdministrationApi);
  const bulk = jest.spyOn(api, 'bulk').mockReturnValue(
    of({
      items: [
        { id: 'content-0', changed: false, reason: 'version_conflict' },
        { id: 'content-1', changed: true, reason: null },
      ],
    }),
  );
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  table.selectedIdsChange.emit(['content-0', 'content-1']);
  await settle(harness.fixture);
  button(root.querySelector<HTMLElement>('bx-list-toolbar .bulk') ?? root, 'Move to trash').click();
  await settle(harness.fixture);
  const dialog = root.querySelector<HTMLElement>('dialog[open]');
  if (!dialog) throw new Error('Missing confirmation');
  expect(dialog.textContent).toContain('1 of the 2 selected contents');
  button(dialog, 'Move to trash').click();
  await settle(harness.fixture);
  expect(bulk).toHaveBeenCalledTimes(1);
  await frame();
  harness.fixture.detectChanges();
  expect(root.querySelector('bx-list-report li')?.textContent).toContain('Reference gallery');
});

it.each(['page', 'content'] as const)(
  'keeps filters and size on the next %s list page and resets page on a size change',
  async kind => {
    const { harness } = await render(
      [kind + '.read', kind + '.write'],
      '?search=example&language=en&size=25',
      {},
      kind,
    );
    const pagination = harness.fixture.debugElement.query(By.directive(Pagination))
      .componentInstance as Pagination;
    if (kind === 'page')
      jest.spyOn(TestBed.inject(PageAdministrationApi), 'list').mockImplementation(query =>
        of({
          items: [],
          total: 100,
          activeTotal: 100,
          trashTotal: 0,
          page: query.page,
          pages: Math.ceil(100 / query.pageSize),
        }),
      );
    else
      jest.spyOn(TestBed.inject(ContentAdministrationApi), 'list').mockImplementation(query =>
        of({
          items: [],
          total: 100,
          activeTotal: 100,
          trashTotal: 0,
          page: query.page,
          pages: Math.ceil(100 / query.pageSize),
        }),
      );
    pagination.paginationChange.emit({ page: 2, size: 25 });
    await settle(harness.fixture);
    let params = TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams;
    expect(params).toMatchObject({ search: 'example', language: 'en', page: '2', size: '25' });
    pagination.paginationChange.emit({ page: 2, size: 50 });
    await settle(harness.fixture);
    params = TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams;
    expect(params).toMatchObject({ search: 'example', language: 'en', size: '50' });
    expect(params['page']).toBe('1');
  },
);

it.each(['page', 'post', 'content'] as const)(
  'keeps text typed right after a change of the tab in the %s list and searches for it',
  async kind => {
    const area = kind === 'content' ? 'content' : 'page';
    const { root, harness } = await render(
      [area + '.read', area + '.write', area + '.delete'],
      '?search=example',
      {},
      kind,
    );
    const router = TestBed.inject(Router);
    const [path = ''] = router.url.split('?');
    const input = (): HTMLInputElement => {
      const field = root.querySelector<HTMLInputElement>('form[role="search"] input');
      if (!field) throw new Error('Missing search field');
      return field;
    };
    const type = (text: string): void => {
      input().value = text;
      input().dispatchEvent(new Event('input'));
    };

    expect(input().value).toBe('example');
    type('garden');
    await router.navigateByUrl(path + '?search=example&status=trash');
    await settle(harness.fixture);
    expect(input().value).toBe('garden');

    root
      .querySelector('form[role="search"]')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(harness.fixture);
    expect(router.parseUrl(router.url).queryParams).toMatchObject({
      search: 'garden',
      status: 'trash',
    });

    // a link or the back button with another search still fills the field
    await router.navigateByUrl(path + '?search=linked');
    await settle(harness.fixture);
    expect(input().value).toBe('linked');
  },
);

it('forgets typed text together with the filters', async () => {
  const { root, harness } = await render(['page.read'], '?language=en');
  const input = root.querySelector<HTMLInputElement>('form[role="search"] input');
  if (!input) throw new Error('Missing search field');

  input.value = 'garden';
  input.dispatchEvent(new Event('input'));
  await settle(harness.fixture);
  (harness.routeDebugElement?.componentInstance as { reset(): void }).reset();
  await settle(harness.fixture);
  expect(root.querySelector<HTMLInputElement>('form[role="search"] input')?.value).toBe('');
});

it('says plainly when none of the bulk selection is on a page', async () => {
  const { root, harness } = await render(['content.read', 'content.delete'], '', {}, 'content');
  const table = harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  table.selectedIdsChange.emit(['content-1']);
  await settle(harness.fixture);
  button(root.querySelector<HTMLElement>('bx-list-toolbar .bulk') ?? root, 'Move to trash').click();
  await settle(harness.fixture);
  expect(root.querySelector('dialog[open]')?.textContent).toContain(
    'None of the selected contents (1) is shown on a page.',
  );
});

it.each(['page', 'content'] as const)(
  'keeps the %s bulk delete confirmation silent after password cancellation and names a completed deletion',
  async kind => {
    const { root, harness } = await render([kind + '.read', kind + '.delete'], '', {}, kind);
    const store = TestBed.inject(FakePageStore);
    if (kind === 'page')
      for (const page of store.pages.values()) store.pages.set(page.id, { ...page, trashed: true });
    else
      for (const content of store.contents.values())
        store.contents.set(content.id, { ...content, trashed: true });
    await harness.navigateByUrl(
      '/content/' + (kind === 'page' ? 'pages' : 'blocks') + '?status=trash',
      AdminPageList,
    );
    await settle(harness.fixture);
    const api =
      kind === 'page'
        ? TestBed.inject(PageAdministrationApi)
        : TestBed.inject(ContentAdministrationApi);
    const bulk = jest
      .spyOn(api, 'bulk')
      .mockReturnValueOnce(
        throwError(() => new ApiError(403, { code: 'password_confirmation_required' })),
      );
    const table = harness.fixture.debugElement.query(By.directive(Table))
      .componentInstance as Table;
    const ids = (kind === 'page' ? [...store.pages.keys()] : [...store.contents.keys()]).slice(
      0,
      2,
    );
    table.selectedIdsChange.emit(ids);
    await settle(harness.fixture);
    button(
      root.querySelector<HTMLElement>('bx-list-toolbar .bulk') ?? root,
      'Delete permanently',
    ).click();
    await settle(harness.fixture);
    const dialog = root.querySelector<HTMLElement>('dialog[open]');
    if (!dialog) throw new Error('Missing bulk confirmation');
    button(dialog, 'Delete permanently').click();
    await settle(harness.fixture);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(root.textContent).not.toContain('could not be saved');
    expect(root.querySelector('bx-list-report')).toBeNull();
    bulk.mockReturnValueOnce(of({ items: ids.map(id => ({ id, changed: true, reason: null })) }));
    button(dialog, 'Delete permanently').click();
    await settle(harness.fixture);
    await frame();
    harness.fixture.detectChanges();
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('2 permanently deleted.');
  },
);

it.each(
  (['page', 'content'] as const).flatMap(kind =>
    (['trash', 'restore'] as const).flatMap(action =>
      ([200, 409, 404] as const).map(status => ({ kind, action, status })),
    ),
  ),
)(
  'closes and refreshes a refused $kind $action (status: $status)',
  async ({ kind, action, status }) => {
    const { root, harness } = await render(
      [kind + '.read', kind + '.delete'],
      '?search=Example',
      {},
      kind,
    );
    const api =
      kind === 'page'
        ? TestBed.inject(PageAdministrationApi)
        : TestBed.inject(ContentAdministrationApi);
    const reads = jest.spyOn(api, 'list');
    reads.mockClear();
    jest.spyOn(api, 'change').mockReturnValue(
      status !== 200
        ? throwError(
            () => new ApiError(status, { code: status === 404 ? 'not_found' : 'version_conflict' }),
          )
        : of({
            id: 'item',
            changed: false,
            reason: action === 'trash' ? 'already_trashed' : 'not_trashed',
          }),
    );
    const lifecycle = harness.fixture.debugElement.query(By.directive(PageLifecycle))
      .componentInstance as PageLifecycle;
    lifecycle.prepare(
      { id: kind === 'content' ? 'content-0' : 'services', version: 1, title: 'Example' },
      action,
    );
    await settle(harness.fixture);
    if (action === 'trash') {
      const dialog = root.querySelector<HTMLElement>('bx-page-lifecycle dialog[open]');
      if (!dialog) throw new Error('Missing lifecycle confirmation');
      button(dialog, 'Move to trash').click();
      await settle(harness.fixture);
    }
    expect(root.querySelector('bx-page-lifecycle dialog[open]')).toBeNull();
    expect(root.querySelector('bx-page-lifecycle [role="alert"]')?.textContent).toContain(
      status === 404
        ? admin.selection.reason.missing
        : status === 409
          ? admin.selection.reason.conflict
          : admin.selection.reason.unchanged,
    );
    expect(root.querySelector('bx-page-lifecycle [role="alert"] button')).toBeNull();
    // one read has the rows and the numbers of both tabs
    expect(reads).toHaveBeenCalledTimes(1);
    expect(reads).toHaveBeenCalledWith(expect.objectContaining({ search: 'Example' }), 'en');
  },
);

it('defaults Posts to publication, preserves changed through reload and leaves mixed Pages unchanged', async () => {
  const { root, harness, reads } = await render(['page.read']);
  const store = TestBed.inject(FakePageStore);
  for (const page of store.pages.values())
    store.pages.set(page.id, { ...page, type: 'post', publishedAt: '2026-01-01T00:00:00Z' });
  await harness.navigateByUrl('/content/pages?type=post&size=25', AdminPageList);
  await settle(harness.fixture);
  expect(reads).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'post', sort: 'publication', direction: 'desc' }),
    'en',
  );
  const table = (): Table =>
    harness.fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  expect(table().serverSort()).toEqual({ key: 'publication', direction: 'descending' });
  expect(table().additionalSorts()).toEqual([{ key: 'publication', label: 'Publication date' }]);
  const select = harness.fixture.debugElement.query(By.css('.card-sort bx-select'))
    ?.componentInstance as Select | undefined;
  if (!select) throw new Error('Missing cards sort control');
  select.value.set('publication|ascending');
  await settle(harness.fixture);
  expect(table().serverSort()).toEqual({ key: 'publication', direction: 'ascending' });
  expect(TestBed.inject(Router).url).toContain('sort=publication');

  table().sortChange.emit({ key: 'changed', direction: 'ascending' });
  await settle(harness.fixture);
  expect(TestBed.inject(Router).url).toContain('sort=changed');
  expect(reads).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'post', sort: 'changed', direction: 'asc' }),
    'en',
  );
  expect(table().serverSort()).toEqual({ key: 'changed', direction: 'ascending' });
  const url = TestBed.inject(Router).url;
  await harness.navigateByUrl('/content/pages', AdminPageList);
  await settle(harness.fixture);
  expect(table().serverSort()).toEqual({ key: 'changed', direction: 'descending' });
  await harness.navigateByUrl(url, AdminPageList);
  await settle(harness.fixture);
  expect(table().serverSort()).toEqual({ key: 'changed', direction: 'ascending' });
  expect(root.querySelector('bx-table')).not.toBeNull();
});

it.each(['page', 'content'] as const)(
  'shows on the tabs of the %s list how many entries the search finds, also from the trash',
  async kind => {
    const { root, harness } = await render(
      [kind + '.read', kind + '.write', kind + '.delete'],
      '',
      {},
      kind,
    );
    const tabs = (): string[] =>
      Array.from(root.querySelectorAll('[role="tab"]'), tab => tab.textContent?.trim() ?? '');
    const numbers = (): number[] => tabs().map(tab => Number(/\((\d+)\)/.exec(tab)?.[1]));
    const [all = 0, trash = 0] = numbers();
    expect(all).toBeGreaterThan(1);
    const store = TestBed.inject(FakePageStore);
    const rows: Map<string, { readonly trashed: boolean }> =
      kind === 'page' ? store.pages : store.contents;
    const [id = '', row] = [...rows].find(([, entry]) => !entry.trashed) ?? [];
    if (!row) throw new Error('Missing fixture');
    rows.set(id, { ...row, trashed: true });
    const word = encodeURIComponent(
      kind === 'page'
        ? (store.pages.get(id)?.translations[0]?.title ?? '')
        : (store.contents.get(id)?.name ?? ''),
    );
    const path = TestBed.inject(Router).url.split('?')[0] ?? '';
    for (const [query, expected] of [
      ['?', [all - 1, trash + 1]],
      ['?search=no-such-word', [0, 0]],
      [`?search=${word}`, [0, 1]],
      [`?search=${word}&status=trash`, [0, 1]],
    ] as const) {
      await harness.navigateByUrl(path + query);
      await settle(harness.fixture);
      expect([query, ...numbers()]).toEqual([query, ...expected]);
    }
  },
);

it('fixes posts and ignores a conflicting type filter', async () => {
  const { root, reads } = await render(undefined, '?type=listing&state=draft', {}, 'post');
  expect(new Set(reads.mock.calls.map(([q]) => q.type))).toEqual(new Set(['post']));
  expect(new Set(reads.mock.calls.map(([q]) => q.state))).toEqual(new Set(['draft']));
  expect(reads.mock.calls[0]?.[0]).toMatchObject({ sort: 'publication', direction: 'desc' });
  expect(root.textContent).not.toContain('Type');
  expect(root.textContent).toContain('New post');
});
it('replaces Type with the sortable publication date on Posts', async () => {
  const { root } = await render(undefined, '', {}, 'post');
  expect(root.querySelector('thead')?.textContent).toContain('Publication date');
  expect(root.querySelectorAll('tbody time[datetime="2026-11-01T12:00:00Z"]')).toHaveLength(2);
  expect(root.textContent).toContain('Trash (0)');
  expect(root.querySelector('thead')?.textContent).not.toContain('Type');
});

it('consumes the dashboard and palette creation request even on the current list', async () => {
  const { harness, root } = await render(undefined, '', {}, 'post');
  await harness.navigateByUrl('/content/posts?create=post', AdminPageList);
  await settle(harness.fixture);
  expect(root.querySelector('dialog[open]')?.textContent).toContain('New post');
  expect(TestBed.inject(Router).url).not.toContain('create=');
});

it.each([true, false])(
  'places a list copy beside its source when the parent is available (%s)',
  async available => {
    const { root, harness } = await render(['page.read', 'page.write', 'content.read']);
    const api = TestBed.inject(EditorPagesApi);
    const structure = api.structure.bind(api);
    const get = jest.spyOn(api, 'get');
    const copy = jest.spyOn(api, 'copy').mockReturnValue(new Subject<never>());
    jest.spyOn(api, 'structure').mockImplementation(key =>
      structure(key).pipe(
        map(tree => ({
          ...tree,
          items: tree.items
            .map(entry =>
              entry.labels.en === 'Services' ? { ...entry, parentId: 'group' } : entry,
            )
            .concat(
              available && tree.items[0]
                ? [{ ...tree.items[0], id: 'group', labels: { en: 'Group' } }]
                : [],
            ),
        })),
      ),
    );
    button(find(root, 'tbody'), 'Duplicate').click();
    await settle(harness.fixture);
    await settle(harness.fixture);
    expect(get).toHaveBeenLastCalledWith(expect.any(String), 'en', available ? 'group' : 'top');
    button(find(root, 'dialog[open]'), 'Create and edit').click();
    expect(copy).toHaveBeenCalledWith(expect.anything(), {
      root: 'nav:main',
      parentId: available ? 'group' : null,
      beforeId: null,
    });
  },
);

it('offers Duplicate only on the active ordinary page and opens its review', async () => {
  const { root, harness } = await render(['page.read', 'page.write', 'content.read']);
  const duplicates = [
    ...root.querySelectorAll<HTMLButtonElement>('tbody [role="menuitem"]'),
  ].filter(item => item.textContent?.trim() === 'Duplicate');
  expect(duplicates).toHaveLength(1);
  duplicates[0]?.click();
  await settle(harness.fixture);
  await settle(harness.fixture);
  expect(root.querySelector('dialog[open] .summary')?.textContent).toContain('Services');
});

it.each([
  ['page.read', 'content.read'],
  ['page.read', 'page.write'],
])('hides Duplicate without both write and content access (%s, %s)', async (first, second) => {
  const { root } = await render([first, second]);
  expect(root.querySelector('tbody')?.textContent).toContain('Services');
  expect(root.querySelector('tbody')?.textContent).not.toContain('Duplicate');
});
