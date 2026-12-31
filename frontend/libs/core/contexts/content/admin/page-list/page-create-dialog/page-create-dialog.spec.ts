import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { ApiError, type EditorPage, EditorPagesApi, PageAdministrationApi } from '@basic/api';
import { FAKE_API_OPTIONS, FakeEditorPagesApi, FakePageAdministrationApi } from '@basic/api/fake';
import { Select } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage } from '@basic/features/admin-language';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, map, of, Subject, throwError } from 'rxjs';

import admin from '../../../../../i18n/en/admin.json';
import { polyfillDialog } from '../../../../../testing/dialog';
import { settle } from '../../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../../testing/texts';

import { PageCreateDialog } from './page-create-dialog';

async function setup() {
  polyfillDialog();
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
      { provide: PageAdministrationApi, useClass: FakePageAdministrationApi },
      { provide: EditorPagesApi, useClass: FakeEditorPagesApi },
      { provide: AdminSession, useValue: { can: () => true } },
      { provide: AdminLanguage, useValue: { locale: signal('en') } },
    ],
  });
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(PageCreateDialog);
  return { fixture, navigate };
}
it('hands the chosen parent and position to the editor together with the list return state', async () => {
  const { fixture, navigate } = await setup();
  fixture.componentRef.setInput('returnQuery', { from: 'pages', list: 'size=50' });
  await fixture.componentInstance.show();
  await settle(fixture);
  const controls = fixture.debugElement.queryAll(By.directive(Select));
  const position = controls.at(-1)?.componentInstance as Select;
  const before = position.options().find(option => option.value !== '')?.value;
  if (!before) throw new Error('Missing sibling fixture');
  position.value.set(before);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  expect(root.textContent).toContain('Address preview');
  expect(root.textContent).toContain('The menu in which the page appears');
  [...root.querySelectorAll('button')]
    .find(button => button.textContent?.trim() === 'Create and edit')
    ?.click();
  await settle(fixture);
  expect(navigate).toHaveBeenCalledWith(['/content/pages/new'], {
    queryParams: {
      from: 'pages',
      list: 'size=50',
      root: 'nav:main',
      parentId: null,
      beforeId: before,
      type: 'page',
    },
  });
});

it.each([
  { count: 0, menu: 'nav:main' },
  { count: 1, menu: 'nav:main' },
  { count: 1, menu: 'nav:footer' },
  { count: 2, menu: 'nav:main' },
])('opens New post with $count listings in $menu', async ({ count, menu }) => {
  const { fixture, navigate } = await setup();
  const api = TestBed.inject(EditorPagesApi);
  const roots = api.roots();
  jest.spyOn(api, 'roots').mockReturnValue(
    roots.pipe(
      map(catalog => ({
        ...catalog,
        items: [
          ...catalog.items,
          ...catalog.items.map(item => ({ ...item, key: 'nav:footer', labels: { en: 'Footer' } })),
        ],
      })),
    ),
  );
  const pages = TestBed.inject(PageAdministrationApi);
  const list = pages.list.bind(pages);
  jest.spyOn(pages, 'list').mockImplementation((query, locale) =>
    list({ ...query, type: '' }, locale).pipe(
      map(result => ({
        ...result,
        total: count,
        items: result.items
          .slice(0, count)
          .map(item => ({ ...item, root: menu, type: 'listing' as const })),
      })),
    ),
  );
  const structure = api.structure.bind(api);
  jest.spyOn(api, 'structure').mockImplementation(root =>
    structure(root).pipe(
      map(tree => ({
        ...tree,
        pages: (tree.pages ?? []).slice(0, root === menu ? count : 0).map((page, index) => ({
          ...page,
          type: 'listing' as const,
          ownerId: 'listing-' + index,
        })),
      })),
    ),
  );
  fixture.componentRef.setInput('fixedPost', true);
  await fixture.componentInstance.show();
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  expect(pages.list).toHaveBeenCalledWith(expect.objectContaining({ type: 'listing' }), 'en');
  expect(root.textContent).toContain('New post');
  expect(root.textContent).not.toContain('Type');
  const button = (label: string) =>
    [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
  if (!count) {
    expect(root.textContent).toContain('There is no listing');
    button('Create listing')?.click();
    await settle(fixture);
    expect(root.textContent).toContain('Section');
    button('Create and edit')?.click();
    expect(navigate).toHaveBeenCalledWith(['/content/pages/new'], {
      queryParams: { root: 'nav:main', parentId: null, type: 'listing', listingType: 'blog' },
    });
    return;
  }
  const listing = root.querySelectorAll('select')[1];
  expect(listing?.value).toBe(count === 1 ? 'listing-0' : '');
  if (count === 2 && listing) {
    expect(button('Create and edit')?.disabled).toBe(true);
    listing.value = 'listing-1';
    listing.dispatchEvent(new Event('change'));
    await settle(fixture);
  }
  button('Create and edit')?.click();
  expect(navigate).toHaveBeenCalledWith(['/content/pages/new'], {
    queryParams: { root: menu, type: 'post', parentId: 'listing-' + (count - 1) },
  });
});

async function copySetup() {
  const { fixture, navigate } = await setup();
  const api = TestBed.inject(EditorPagesApi);
  const choices = await firstValueFrom(api.choices('', 1));
  const id = choices.items.find(item => item.labels.en === 'Services')?.id;
  if (!id) throw new Error('Missing source page');
  const page = await firstValueFrom(api.get(id));
  const section = {
    type: 'section' as const,
    version: 1,
    trashed: false,
    blockTypes: [],
    languages: [],
    usedOn: [],
  };
  const source: EditorPage = {
    ...page,
    translations: page.translations.map(row => ({ ...row, copyPath: '/en/services-copy-2' })),
    version: 7,
    contents: [
      { ...section, position: 0, contentId: 'private', name: 'Introduction', usedOnCount: 1 },
      { ...section, position: 1, contentId: 'shared', name: 'Contact', usedOnCount: 4 },
    ],
  };
  const get = jest.spyOn(api, 'get').mockReturnValue(of(source));
  const copy = jest.spyOn(api, 'copy');
  const root = fixture.nativeElement as HTMLElement;
  const button = (name: string) => {
    const node = [...root.querySelectorAll('button')].find(
      item => item.textContent?.trim() === name,
    );
    if (!node) throw new Error('Missing ' + name);
    return node;
  };
  const choose = async (index: number, value: string) => {
    const select = root.querySelectorAll('select')[index];
    if (!select) throw new Error('Missing select');
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle(fixture);
  };
  return { fixture, navigate, get, copy, button, choose, source, root };
}

it('selects an active page, explains both content outcomes and opens just one new draft', async () => {
  const { fixture, navigate, get, copy, button, choose, source, root } = await copySetup();
  const pending = new Subject<EditorPage>();
  copy.mockReturnValue(pending);
  fixture.componentRef.setInput('returnQuery', { from: 'pages', list: 'size=50' });
  await fixture.componentInstance.show();
  await settle(fixture);
  await choose(0, 'copy');
  const submit = button('Create and edit');
  expect(submit.disabled).toBe(true);
  expect(root.querySelectorAll('select')[1]?.options[0]?.textContent?.trim()).toBe('Choose a page');
  expect(root.querySelectorAll('select')[1]?.textContent).toContain('Services');
  expect(root.querySelectorAll('select')[1]?.textContent).not.toMatch(
    /Journal|Archived page|A new beginning/,
  );
  await choose(1, source.id);
  expect(get).toHaveBeenCalledWith(source.id, 'en', 'top');
  expect(root.querySelector('code')?.textContent).toBe('/en/services-copy-2');
  expect(root.textContent).toContain('Independent copy · Introduction');
  expect(root.textContent).toContain('Shared with the original · Contact');
  expect(root.textContent).toContain('Changes to shared content affect every page');
  submit.click();
  submit.click();
  expect(copy).toHaveBeenCalledTimes(1);
  expect(copy).toHaveBeenCalledWith(source, { root: 'nav:main', parentId: null, beforeId: null });
  pending.next({ ...source, id: 'draft' });
  await settle(fixture);
  expect(navigate).toHaveBeenCalledWith(['/content/pages', 'draft'], {
    queryParams: { from: 'pages', list: 'size=50' },
  });
});

it('requires a new review after sharing changes and never retries a write on reload', async () => {
  const { fixture, navigate, get, copy, button, source, root } = await copySetup();
  copy
    .mockReturnValueOnce(throwError(() => new ApiError(409)))
    .mockReturnValueOnce(of({ ...source, id: 'draft' }));
  await fixture.componentInstance.show(source.root, '', source.id);
  await settle(fixture);
  button('Create and edit').click();
  await settle(fixture);
  expect(button('Create and edit').disabled).toBe(true);
  expect(navigate).not.toHaveBeenCalled();
  const fresh = { ...source, contents: source.contents.map(row => ({ ...row, usedOnCount: 2 })) };
  get.mockReturnValue(of(fresh));
  button(admin.content.section.conflict.reload).click();
  await settle(fixture);
  expect(root.textContent).toContain('Shared with the original · Introduction');
  expect(copy).toHaveBeenCalledTimes(1);
  button('Create and edit').click();
  await settle(fixture);
  expect(copy).toHaveBeenLastCalledWith(fresh, expect.objectContaining({ root: source.root }));
});

it.each(['forbidden', 'trashed', 'post', 'missing write'])(
  'refuses a %s source before copying',
  async reason => {
    const { fixture, copy, get, source, button, root } = await copySetup();
    if (reason === 'forbidden') get.mockReturnValue(throwError(() => new ApiError(403)));
    if (reason === 'trashed') get.mockReturnValue(of({ ...source, trashed: true }));
    if (reason === 'post') get.mockReturnValue(of({ ...source, type: 'post' }));
    if (reason === 'missing write')
      jest
        .spyOn(TestBed.inject(AdminSession), 'can')
        .mockImplementation(action => action !== 'content.write');
    await fixture.componentInstance.show(source.root, '', source.id);
    await settle(fixture);
    if (reason === 'forbidden') expect(root.textContent).toContain(admin.forbidden.text);
    expect(button('Create and edit').disabled).toBe(true);
    button('Create and edit').click();
    expect(copy).not.toHaveBeenCalled();
  },
);

it('clears the previous confirmation when a search has no results', async () => {
  const { fixture, copy, button, choose, source, root } = await copySetup();
  await fixture.componentInstance.show();
  await settle(fixture);
  await choose(0, 'copy');
  await choose(1, source.id);
  expect(button('Create and edit').disabled).toBe(false);
  const search = root.querySelector<HTMLInputElement>('input[type=search]');
  if (!search) throw new Error('Missing source search');
  search.value = 'No matching source';
  search.dispatchEvent(new Event('input'));
  search.form?.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(fixture);
  expect(root.textContent).toContain(admin.page.list.noMatches);
  expect(root.textContent).not.toContain('Introduction');
  expect(button('Create and edit').disabled).toBe(true);
  expect(copy).not.toHaveBeenCalled();
});

it('does not offer to replay a write when the response was lost', async () => {
  const { fixture, copy, button, source, root } = await copySetup();
  copy.mockReturnValue(throwError(() => new ApiError(0)));
  await fixture.componentInstance.show(source.root, '', source.id);
  await settle(fixture);
  button('Create and edit').click();
  await settle(fixture);
  expect(root.textContent).toContain(admin.page.list.create.unknown);
  expect(button('Create and edit').disabled).toBe(true);
  expect(root.textContent).not.toContain(admin.content.section.conflict.reload);
  expect(copy).toHaveBeenCalledTimes(1);
});
