import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  ApiError,
  MediaAdminApi,
  type MediaAsset,
  type MediaFolder,
  type MediaPage,
  type MediaQuery,
  SiteApi,
} from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminTranslationLoader } from '@basic/features/admin-language';
import { TRANSLOCO_LOADER } from '@jsverse/transloco';
import { of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { AdminMedia } from './media';
import { MediaPicker } from './media-picker';
import { MediaPreferences } from './media-preferences';
import { MediaUploadDock } from './media-upload-dock';
import { MediaUploadQueue } from './media-upload-queue';

const asset: MediaAsset = {
  id: 'asset',
  kind: 'image',
  key: null,
  status: 'ready',
  releaseState: 'protected',
  releaseRevision: 1,
  publicUrl: null,
  originalUrl: '/media/image.png',
  width: 1,
  height: 1,
  variants: [
    { name: 'thumb', mime: 'image/png', width: 1, height: 1, bytes: 1, url: '/media/image.png' },
  ],
  alt: { en: 'Image' },
  title: { en: 'Image' },
  filename: 'image.png',
  version: 1,
};
const folder: MediaFolder = {
  id: 'campaign',
  name: 'Campaign',
  parentId: null,
  version: 1,
  revision: 1,
  createdAt: '',
  breadcrumbs: [{ id: 'campaign', name: 'Campaign' }],
};
const api = {
  trashCount: jest.fn(() => of(0)),
  trash: jest.fn(),
  restore: jest.fn(),
  get: jest.fn(() => of(asset)),
  list: jest.fn<ReturnType<MediaAdminApi['list']>, [query: MediaQuery]>(() =>
    of({ items: [asset], total: 1, page: 1, pages: 1 }),
  ),
  folders: jest.fn<ReturnType<MediaAdminApi['folders']>, Parameters<MediaAdminApi['folders']>>(),
  bulkItems: jest.fn<
    ReturnType<MediaAdminApi['bulkItems']>,
    Parameters<MediaAdminApi['bulkItems']>
  >(),
  folder: () => of(folder),
  usages: () => of({ items: [], revision: 'a'.repeat(64) }),
};
const account = signal<typeof FAKE_ADMIN | null>(FAKE_ADMIN);
let navigation: jest.SpyInstance;
let replacement: jest.SpyInstance;

@Component({ template: '' })
class Away {}

@Component({
  imports: [AdminMedia, MediaPicker],
  template: `<input aria-label="Unsaved title" value="Draft" />
    <bx-admin-media />
    <bx-media-picker [permissions]="['media.read']" [userId]="userId" [(open)]="open" />`,
})
class PickerOverLibrary {
  public readonly userId = FAKE_ADMIN.id;
  public readonly open = signal(true);
}

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  // Finish navigation microtasks before starting the search debounce, then render its resource.
  // Do not wait for whenStable() while a fake render timer may still be pending.
  TestBed.tick();
  await jest.advanceTimersByTimeAsync(0);
  TestBed.tick();
  await jest.advanceTimersByTimeAsync(200);
  TestBed.tick();
  fixture.detectChanges();
}

async function render(url: string): Promise<RouterTestingHarness> {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      { provide: TRANSLOCO_LOADER, useClass: AdminTranslationLoader },
      provideLocationMocks(),
      provideRouter([
        { path: 'media', component: AdminMedia },
        { path: 'away', component: Away },
        { path: 'editor', component: PickerOverLibrary },
      ]),
      { provide: MediaAdminApi, useValue: api },
      {
        provide: AdminSession,
        useValue: { me: account, can: () => true },
      },
      { provide: SiteApi, useValue: { get: () => of({ defaultLocale: 'en' }) } },
    ],
  });
  await useLanguage();
  navigation = jest.spyOn(TestBed.inject(Router), 'navigate');
  replacement = jest.spyOn(TestBed.inject(Location), 'replaceState');
  TestBed.inject(Router).setUpLocationChangeListener();
  const harness = await RouterTestingHarness.create(url);
  await settle(harness.fixture);
  return harness;
}

function host(harness: RouterTestingHarness): HTMLElement {
  const element = harness.routeNativeElement;
  if (!element) throw new Error('Missing media route');
  return element;
}

beforeAll(polyfillDialog);
beforeEach(() => {
  document.defaultView?.localStorage.clear();
  jest.clearAllMocks();
  account.set(FAKE_ADMIN);
  api.folders
    .mockReset()
    .mockReturnValue(of({ items: [folder], total: 1, page: 1, pages: 1, revision: 1 }));
  api.bulkItems.mockReset();
  api.list.mockReturnValue(of({ items: [asset], total: 1, page: 1, pages: 1 }));
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
});
afterEach(() => {
  TestBed.resetTestingModule();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it.each(['button', 'escape', 'backdrop'])(
  'removes the viewer URL on %s close and preserves the remaining library URL state',
  async close => {
    api.list.mockImplementation(query =>
      of({ items: [asset], total: 201, page: query.page ?? 1, pages: 5 }),
    );
    const harness = await render(
      `/media?id=${asset.id}&released=false&page=3&limit=48&otherPage=7#library`,
    );
    const router = TestBed.inject(Router);
    expect(host(harness).querySelector('bx-media-viewer .stage')).not.toBeNull();
    if (close === 'button') {
      host(harness).querySelector<HTMLButtonElement>('[aria-label="Close image viewer"]')?.click();
    } else if (close === 'escape') {
      host(harness)
        .querySelector('.viewer')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    } else {
      host(harness).querySelector<HTMLElement>('.viewer-backdrop')?.click();
    }
    await settle(harness.fixture);
    expect(host(harness).querySelector('bx-media-viewer')).toBeNull();
    expect(document.documentElement.style.overflow).toBe('');
    expect(router.url).toBe('/media?released=false&page=3&limit=48&otherPage=7#library');
    expect(api.list).toHaveBeenCalledTimes(1);
  },
);

it('keeps a dismissed viewer closed through upload updates, reload and folder navigation', async () => {
  api.list.mockImplementation(query =>
    of({ items: [asset], total: 201, page: query.page ?? 1, pages: 5 }),
  );
  const harness = await render(
    `/media?id=${asset.id}&released=false&page=3&limit=48&otherPage=7#library`,
  );
  const router = TestBed.inject(Router);
  const close = host(harness).querySelector<HTMLButtonElement>('[aria-label="Close image viewer"]');
  if (!close) throw new Error('Missing viewer close button');
  close.click();
  await settle(harness.fixture);
  expect(host(harness).querySelector('bx-media-viewer')).toBeNull();
  TestBed.inject(MediaUploadQueue).revealVersion.update(value => value + 1);
  await settle(harness.fixture);
  expect(host(harness).querySelector('.stage')).toBeNull();
  const reloadUrl = router.url;
  await harness.navigateByUrl('/away');
  await harness.navigateByUrl(reloadUrl);
  await settle(harness.fixture);
  expect(host(harness).querySelector('bx-media-viewer')).toBeNull();
  expect(api.get).toHaveBeenCalledTimes(1);
  const campaign = [...host(harness).querySelectorAll<HTMLButtonElement>('button')].find(
    button => button.textContent?.trim() === folder.name,
  );
  if (!campaign) throw new Error('Missing folder button');
  campaign.click();
  await settle(harness.fixture);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ folder: folder.id }));
  expect(host(harness).querySelector('.stage')).toBeNull();
});

it.each(['/media', '/media?folder='])(
  'opens on a fresh load only when the URL requests an asset (%s)',
  async initialUrl => {
    const harness = await render(initialUrl);
    expect(host(harness).querySelector('bx-media-viewer')).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ folder: 'root' }));
    const url = `/media?id=${asset.id}`;
    await harness.navigateByUrl(url);
    await settle(harness.fixture);
    expect(host(harness).querySelector('bx-media-viewer .stage')).not.toBeNull();
    await harness.navigateByUrl('/away');
    await harness.navigateByUrl(url);
    await settle(harness.fixture);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(host(harness).querySelector('bx-media-viewer .stage')).not.toBeNull();
  },
);

it('restores shared filters and size through history and a recreated route', async () => {
  const initial =
    '/media?q=Alpine&folder=campaign&scope=subtree&sort=name&order=asc&released=false&page=3&limit=24&otherPage=7#library';
  api.list.mockImplementation(query =>
    of({
      items: [asset],
      total: 201,
      page: query.page ?? 1,
      pages: Math.ceil(201 / (query.limit ?? 20)),
    }),
  );
  const harness = await render(initial);
  const router = TestBed.inject(Router);
  expect(api.list).toHaveBeenLastCalledWith({
    q: 'Alpine',
    folder: 'campaign',
    scope: 'subtree',
    sort: 'name',
    order: 'asc',
    released: false,
    page: 3,
    limit: 24,
  });
  const size = host(harness).querySelector<HTMLSelectElement>('bx-pagination select');
  if (!size) throw new Error('Missing page size');
  expect(api.list).toHaveBeenCalledTimes(1);
  expect(navigation).not.toHaveBeenCalled();
  size.value = '48';
  size.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(harness.fixture);
  const changed = router.url;
  expect(changed).toBe(initial.replace('page=3&limit=24', 'page=1&limit=48'));
  expect(navigation).toHaveBeenCalledTimes(1);
  expect(api.list).toHaveBeenCalledTimes(2);
  expect(api.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ page: 1, limit: 48, folder: 'campaign' }),
  );
  TestBed.inject(Location).back();
  await settle(harness.fixture);
  expect(router.url).toBe(initial);
  expect(api.list).toHaveBeenCalledTimes(3);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 3, limit: 24 }));
  TestBed.inject(Location).forward();
  await settle(harness.fixture);
  expect(router.url).toBe(changed);
  expect(api.list).toHaveBeenCalledTimes(4);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 48 }));
  await harness.navigateByUrl('/away');
  await harness.navigateByUrl(changed);
  await settle(harness.fixture);
  expect(host(harness).querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('48');
});

it('keeps the chosen folder through size history, route recreation and clearing an empty search', async () => {
  api.list.mockImplementation(query => {
    const items = query.q
      ? []
      : query.folder === folder.id
        ? [asset]
        : [asset, { ...asset, id: 'outside-one' }, { ...asset, id: 'outside-two' }];
    return of({ items, total: items.length, page: 1, pages: 1 });
  });
  const harness = await render('/media');
  const campaign = [...host(harness).querySelectorAll<HTMLButtonElement>('button')].find(
    button => button.textContent?.trim() === folder.name,
  );
  if (!campaign) throw new Error('Missing folder button');
  campaign.click();
  await settle(harness.fixture);
  expect(TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams).toEqual(
    expect.objectContaining({ folder: folder.id, scope: 'folder' }),
  );
  const size = host(harness).querySelector<HTMLSelectElement>('bx-pagination select');
  if (!size) throw new Error('Missing page size');
  for (const value of ['24', '48']) {
    size.value = value;
    size.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(harness.fixture);
  }
  const location = TestBed.inject(Location);
  location.back();
  await settle(harness.fixture);
  location.forward();
  await settle(harness.fixture);
  const url = TestBed.inject(Router).url;
  await harness.navigateByUrl('/away');
  await harness.navigateByUrl(url);
  await settle(harness.fixture);
  const search = host(harness).querySelector<HTMLInputElement>('.search input');
  if (!search) throw new Error('Missing search');
  search.value = 'no-matching-image';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(harness.fixture);
  const clear = [
    ...host(harness).querySelectorAll<HTMLButtonElement>('bx-empty-state button'),
  ].find(button => button.textContent?.trim() === 'Clear search');
  if (!clear) throw new Error('Missing clear search');
  clear.click();
  await settle(harness.fixture);
  expect(api.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ folder: folder.id, scope: 'folder', q: '', limit: 48, page: 1 }),
  );
  expect(host(harness).querySelectorAll('.asset')).toHaveLength(1);
});

it('preserves the folder and filters when opening a finished upload before resizing and reloading', async () => {
  const initial =
    '/media?folder=campaign&scope=folder&sort=name&order=asc&released=false&page=2#library';
  document.defaultView?.localStorage.setItem(`bx_media_page_size:${FAKE_ADMIN.id}`, '48');
  api.list.mockImplementation(query => {
    const items = query.q
      ? []
      : query.folder === folder.id
        ? [asset]
        : [asset, { ...asset, id: 'outside-one' }, { ...asset, id: 'outside-two' }];
    const total = query.q ? 0 : 201;
    return of({
      items,
      total,
      page: query.page ?? 1,
      pages: Math.max(1, Math.ceil(total / (query.limit ?? 20))),
    });
  });
  const harness = await render(initial);
  const router = TestBed.inject(Router);
  const restored = router.url;
  const dock = TestBed.createComponent(MediaUploadDock);
  TestBed.inject(MediaUploadQueue).enqueue(
    [new File(['image'], 'upload.png', { type: 'image/png' })],
    folder.id,
    {
      upload: () => of({ type: 'asset', asset }),
      get: () => of(asset),
      regenerate: () => of(asset),
    },
  );
  await settle(dock);
  const open = (dock.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
    '.open-upload button',
  );
  if (!open) throw new Error('Missing finished upload');
  open.click();
  await settle(harness.fixture);
  expect(router.url).toBe(restored.replace('#library', `&id=${asset.id}#library`));
  dock.destroy();
  const close = host(harness).querySelector<HTMLButtonElement>('[aria-label="Close image viewer"]');
  if (!close) throw new Error('Missing viewer close action');
  close.click();
  await settle(harness.fixture);
  expect(router.url).toBe(restored);
  const size = host(harness).querySelector<HTMLSelectElement>('bx-pagination select');
  if (!size) throw new Error('Missing page size');
  size.value = '24';
  size.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(harness.fixture);
  const resized = router.url;
  await harness.navigateByUrl('/away');
  await harness.navigateByUrl(resized);
  await settle(harness.fixture);
  const search = host(harness).querySelector<HTMLInputElement>('.search input');
  if (!search) throw new Error('Missing search');
  search.value = 'missing';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(harness.fixture);
  const clear = [
    ...host(harness).querySelectorAll<HTMLButtonElement>('bx-empty-state button'),
  ].find(button => button.textContent?.trim() === 'Clear search');
  if (!clear) throw new Error('Missing clear search');
  clear.click();
  await settle(harness.fixture);
  expect(api.list).toHaveBeenLastCalledWith({
    folder: folder.id,
    scope: 'folder',
    sort: 'name',
    order: 'asc',
    released: false,
    q: '',
    page: 1,
    limit: 24,
  });
  expect(host(harness).querySelectorAll('.asset')).toHaveLength(1);
});

it('keeps the legacy default page boundaries and status when no size was chosen', async () => {
  api.list.mockImplementation(query => {
    // Request boundaries come from limit/page; three tiles are enough to verify the rendered page.
    const items = Array.from({ length: 3 }, (_, index) => ({
      ...asset,
      id: `page-${query.page}-asset-${index}`,
    }));
    return of({ items, total: 24, page: query.page ?? 1, pages: 2 });
  });
  const harness = await render('/media?q=Alpine&sort=name&order=asc');
  expect(api.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ q: 'Alpine', sort: 'name', order: 'asc', limit: 20, page: 1 }),
  );
  expect(host(harness).querySelectorAll('.asset')).toHaveLength(3);
  expect(host(harness).querySelector('bx-pagination')?.textContent).toContain('Page 1 of 2');
  const next = host(harness).querySelector<HTMLAnchorElement>('bx-pagination li:last-child a');
  if (!next) throw new Error('Missing next page');
  next.click();
  await settle(harness.fixture);
  expect(api.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ q: 'Alpine', sort: 'name', order: 'asc', limit: 20, page: 2 }),
  );
  expect(host(harness).querySelectorAll('.asset')).toHaveLength(3);
  expect(host(harness).querySelector('bx-pagination .range')?.textContent?.trim()).toBe(
    '21–24 of 24',
  );
  expect(host(harness).querySelector('bx-pagination')?.textContent).toContain('Page 2 of 2');
  await harness.navigateByUrl('/media?q=Alpine&sort=name&order=asc&page=2');
  await settle(harness.fixture);
  expect(api.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ q: 'Alpine', sort: 'name', order: 'asc', limit: 20, page: 2 }),
  );
  expect(host(harness).querySelectorAll('.asset')).toHaveLength(3);
  expect(host(harness).querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('20');
});

it('records the saved size in an implicit link and restores it with Back after a change', async () => {
  document.defaultView?.localStorage.setItem(`bx_media_page_size:${FAKE_ADMIN.id}`, '96');
  const harness = await render('/media');
  expect(TestBed.inject(Router).url).toBe('/media?page=1&limit=96');
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 96 }));
  const size = host(harness).querySelector<HTMLSelectElement>('bx-pagination select');
  if (!size) throw new Error('Missing page size');
  size.value = '24';
  size.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(harness.fixture);
  expect(TestBed.inject(MediaPreferences).readPageSize(FAKE_ADMIN.id)).toBe(24);
  TestBed.inject(Location).back();
  await settle(harness.fixture);
  expect(host(harness).querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('96');
});

it('shares a URL-selected library size with the picker and restores the picker choice in the library', async () => {
  const harness = await render('/media?limit=48');
  expect(TestBed.inject(MediaPreferences).readPageSize(FAKE_ADMIN.id)).toBe(48);
  const picker = TestBed.createComponent(MediaPicker);
  picker.componentRef.setInput('permissions', ['media.read']);
  picker.componentRef.setInput('userId', FAKE_ADMIN.id);
  picker.componentInstance.open.set(true);
  await settle(picker);
  const pickerHost = picker.nativeElement as HTMLElement;
  const size = pickerHost.querySelector<HTMLSelectElement>('bx-pagination select');
  if (!size) throw new Error('Missing picker page size');
  expect(size.value).toBe('48');
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 48 }));
  size.value = '96';
  size.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(picker);
  expect(TestBed.inject(MediaPreferences).readPageSize(FAKE_ADMIN.id)).toBe(96);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 96, page: 1 }));
  picker.componentInstance.open.set(false);
  await settle(picker);
  picker.componentInstance.open.set(true);
  await settle(picker);
  expect(pickerHost.querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('96');
  picker.destroy();
  await harness.navigateByUrl('/away');
  await harness.navigateByUrl('/media');
  await settle(harness.fixture);
  expect(TestBed.inject(Router).url).toBe('/media?page=1&limit=96');
  expect(host(harness).querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('96');
});

it('uses admin pagination links and back without losing size or filters, clearing selection each time', async () => {
  api.list.mockReturnValue(of({ items: [asset], total: 100, page: 1, pages: 5 }));
  const harness = await render('/media?q=Alpine&scope=all&limit=24#library');
  const linkNavigation = jest.spyOn(TestBed.inject(Router), 'navigateByUrl');
  expect(host(harness).querySelector('bx-pagination')?.parentElement?.className).toBe('collection');
  const checkbox = host(harness).querySelector<HTMLInputElement>('.asset input');
  if (!checkbox) throw new Error('Missing selection');
  checkbox.click();
  await settle(harness.fixture);
  const next = host(harness).querySelector<HTMLAnchorElement>('bx-pagination li:last-child a');
  if (!next) throw new Error('Missing next page');
  expect(next.getAttribute('href')).toBe('/media?q=Alpine&scope=all&limit=24&page=2#library');
  api.list.mockReturnValue(of({ items: [asset], total: 100, page: 2, pages: 5 }));
  next.click();
  await settle(harness.fixture);
  expect(navigation).toHaveBeenCalledTimes(1); // Only the initial canonical replacement.
  expect(linkNavigation).toHaveBeenCalledTimes(1); // RouterLink owns the page transition.
  expect(api.list).toHaveBeenCalledTimes(2);
  expect(TestBed.inject(Router).url).toBe('/media?q=Alpine&scope=all&limit=24&page=2#library');
  expect(api.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ page: 2, limit: 24, q: 'Alpine' }),
  );
  expect(host(harness).querySelector<HTMLInputElement>('.asset input')?.checked).toBe(false);
  host(harness).querySelector<HTMLInputElement>('.asset input')?.click();
  await settle(harness.fixture);
  expect(host(harness).querySelector<HTMLInputElement>('.asset input')?.checked).toBe(true);
  api.list.mockReturnValue(of({ items: [asset], total: 100, page: 1, pages: 5 }));
  TestBed.inject(Location).back();
  await settle(harness.fixture);
  expect(TestBed.inject(Router).url).toBe('/media?q=Alpine&scope=all&limit=24&page=1#library');
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 24 }));
  expect(host(harness).querySelector<HTMLInputElement>('.asset input')?.checked).toBe(false);
});

it.each([
  { query: '', page: 1, limit: 48, replacements: 1 },
  { query: 'page=3', page: 3, limit: 48, replacements: 1 },
  { query: 'limit=24', page: 1, limit: 24, replacements: 1 },
  { query: 'page=3&limit=24', page: 3, limit: 24, replacements: 0 },
  { query: 'page=01&limit=all', page: 1, limit: 48, replacements: 1 },
  { query: 'page=1000000&limit=100', page: 1, limit: 48, replacements: 1 },
  { query: 'page=-2&limit=24px', page: 1, limit: 48, replacements: 1 },
  { query: 'page=2&page=3&limit=24&limit=96', page: 1, limit: 48, replacements: 1 },
  { query: 'page=2&limit=96', page: 2, limit: 96, replacements: 0 },
])(
  'resolves $query before one bounded request and canonicalizes once',
  async ({ query, page, limit, replacements }) => {
    document.defaultView?.localStorage.setItem(`bx_media_page_size:${FAKE_ADMIN.id}`, '48');
    api.list.mockImplementation(request =>
      of({
        items: [asset],
        total: 201,
        page: request.page ?? 1,
        pages: Math.ceil(201 / (request.limit ?? 20)),
      }),
    );
    const harness = await render(`/media?${query ? query + '&' : ''}otherPage=7#library`);
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ page, limit }));
    expect(navigation).toHaveBeenCalledTimes(replacements);
    expect(replacement).toHaveBeenCalledTimes(replacements);
    if (replacements)
      expect(navigation).toHaveBeenCalledWith([], expect.objectContaining({ replaceUrl: true }));
    const router = TestBed.inject(Router);
    expect(router.parseUrl(router.url).queryParams).toEqual({
      page: String(page),
      limit: String(limit),
      otherPage: '7',
    });
    expect(router.parseUrl(router.url).fragment).toBe('library');
    // Recreating the route from its canonical URL needs no repair or default-size request.
    const restored = router.url;
    await harness.navigateByUrl('/away?page=1&limit=20');
    await settle(harness.fixture);
    navigation.mockClear();
    api.list.mockClear();
    await harness.navigateByUrl(restored);
    await settle(harness.fixture);
    expect(navigation).not.toHaveBeenCalled();
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ page, limit }));
  },
);

it('waits for identity and keeps account preferences isolated through account changes', async () => {
  const storage = document.defaultView?.localStorage;
  storage?.setItem(`bx_media_page_size:${FAKE_ADMIN.id}`, '48');
  storage?.setItem('bx_media_page_size:second', '96');
  account.set(null);
  const harness = await render('/media?otherPage=7#library');
  expect(api.list).not.toHaveBeenCalled();
  expect(navigation).not.toHaveBeenCalled();
  expect(storage?.getItem(`bx_media_page_size:${FAKE_ADMIN.id}`)).toBe('48');
  account.set({ ...FAKE_ADMIN, id: 'second' });
  await settle(harness.fixture);
  expect(api.list).toHaveBeenCalledTimes(1);
  expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ limit: 96 }));
  expect(navigation).toHaveBeenCalledTimes(1);
  expect(storage?.getItem(`bx_media_page_size:${FAKE_ADMIN.id}`)).toBe('48');
  account.set(null);
  await settle(harness.fixture);
  // A new account on a link with no explicit size restores its own preference.
  await harness.navigateByUrl('/media?otherPage=8#library');
  account.set(FAKE_ADMIN);
  await settle(harness.fixture);
  expect(api.list).toHaveBeenCalledTimes(2);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 48 }));
  expect(storage?.getItem('bx_media_page_size:second')).toBe('96');
});

it('keeps picker paging above a routed list isolated from the URL, history and unsaved form', async () => {
  api.list.mockImplementation(query =>
    of({
      items: [asset],
      total: 201,
      page: query.page ?? 1,
      pages: Math.ceil(201 / (query.limit ?? 20)),
    }),
  );
  const initial = '/editor?q=outer&page=3&limit=24&mediaPickerPage=8#draft';
  const harness = await render(initial);
  const router = TestBed.inject(Router);
  const location = TestBed.inject(Location);
  const push = jest.spyOn(location, 'go');
  const input = host(harness).querySelector<HTMLInputElement>('[aria-label="Unsaved title"]');
  if (!input) throw new Error('Missing unsaved form');
  input.value = 'Unsaved draft';
  const picker = host(harness).querySelector<HTMLElement>('bx-media-picker');
  if (!picker) throw new Error('Missing picker');
  const next = picker.querySelector<HTMLButtonElement>('bx-pagination li:last-child button');
  if (!next) throw new Error('Missing local page control');
  expect(picker.querySelector('bx-pagination a')).toBeNull();
  expect(api.list.mock.calls.filter(([query]) => query.q === 'outer')).toHaveLength(1);
  expect(api.list.mock.calls.filter(([query]) => query.q === '')).toEqual([
    [expect.objectContaining({ page: 1, limit: 24 })],
  ]);
  next.click();
  await settle(harness.fixture);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ q: '', page: 2, limit: 24 }));
  const size = picker.querySelector<HTMLSelectElement>('bx-pagination select');
  if (!size) throw new Error('Missing picker size');
  size.value = '48';
  size.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(harness.fixture);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ q: '', page: 1, limit: 48 }));
  const secondPage = picker.querySelector<HTMLButtonElement>('bx-pagination li:last-child button');
  if (!secondPage) throw new Error('Missing local next page');
  secondPage.click();
  await settle(harness.fixture);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 48 }));
  const component = harness.routeDebugElement?.componentInstance as PickerOverLibrary;
  component.open.set(false);
  await settle(harness.fixture);
  component.open.set(true);
  await settle(harness.fixture);
  expect(picker.querySelector<HTMLSelectElement>('bx-pagination select')?.value).toBe('48');
  expect(api.list).toHaveBeenCalledTimes(6); // Outer, picker, page, size, page 2, reopened picker.
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ q: '', page: 1, limit: 48 }));
  expect(api.list.mock.calls.filter(([query]) => query.q === 'outer')).toHaveLength(1);
  expect(router.url).toBe(initial);
  expect(navigation).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
  expect(replacement).not.toHaveBeenCalled();
  expect(input.value).toBe('Unsaved draft');
  expect(TestBed.inject(MediaPreferences).readPageSize(FAKE_ADMIN.id)).toBe(48);
});

it.each([21, 101, 0])(
  'replaces an out-of-range routed page once, retaining size and context (total=%s)',
  async total => {
    const last = Math.max(1, Math.ceil(total / 24));
    const removed = new Subject<MediaPage>();
    const corrected = new Subject<MediaPage>();
    api.list.mockReturnValueOnce(removed).mockReturnValue(corrected);
    const harness = await render('/media?page=8&limit=24&q=Alpine&otherPage=7#library');
    const push = jest.spyOn(TestBed.inject(Location), 'go');
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(host(harness).querySelector('bx-pagination .range')).toBeNull();
    removed.next({ items: [], total, page: 8, pages: Math.ceil(total / 24) });
    await settle(harness.fixture);
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: last, limit: 24, q: 'Alpine' }),
    );
    expect(navigation).toHaveBeenCalledTimes(1);
    expect(navigation).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ replaceUrl: true, preserveFragment: true }),
    );
    expect(replacement).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    const tree = TestBed.inject(Router).parseUrl(TestBed.inject(Router).url);
    expect(tree.queryParams).toEqual(
      expect.objectContaining({ page: String(last), limit: '24', q: 'Alpine', otherPage: '7' }),
    );
    expect(tree.fragment).toBe('library');
    corrected.next({
      items: total ? [asset] : [],
      total,
      page: last,
      pages: Math.ceil(total / 24),
    });
    await settle(harness.fixture);
    removed.next({ items: [], total: 0, page: 8, pages: 0 }); // Unsubscribed stale response.
    await settle(harness.fixture);
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(host(harness).querySelector('bx-pagination .range')?.textContent?.trim()).toBe(
      total === 101 ? '97–101 of 101' : total ? '1–21 of 21' : '0–0 of 0',
    );
  },
);

it('does not recover a failed or inconsistent routed response, and does not loop when correction fails', async () => {
  api.list
    .mockReturnValueOnce(of({ items: [], total: 21, page: 8, pages: 2 }))
    .mockReturnValue(throwError(() => new ApiError(429, {})));
  const harness = await render('/media?page=8&limit=20#library');
  expect(api.list).toHaveBeenCalledTimes(2);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
  expect(replacement).toHaveBeenCalledTimes(1);
  expect(host(harness).querySelector('bx-error-state')).not.toBeNull();
  expect(host(harness).querySelector('bx-pagination .range')).toBeNull();
  api.list.mockReturnValue(of({ items: [], total: 0, page: 2, pages: 0 }));
  // A new, malformed response at a distinct URL must be an error, not a recovery source.
  await harness.navigateByUrl('/media?page=4&limit=20#library');
  await settle(harness.fixture);
  expect(api.list).toHaveBeenCalledTimes(3);
  expect(replacement).toHaveBeenCalledTimes(1);
  expect(host(harness).querySelector('bx-error-state')).not.toBeNull();
});

it('stops after one correction when a second successful response shrinks again', async () => {
  api.list
    .mockReturnValueOnce(of({ items: [], total: 41, page: 8, pages: 3 }))
    .mockReturnValue(of({ items: [], total: 21, page: 3, pages: 2 }));
  const harness = await render('/media?page=8&limit=20#library');
  expect(api.list).toHaveBeenCalledTimes(2);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 3, limit: 20 }));
  expect(replacement).toHaveBeenCalledTimes(1);
  expect(host(harness).querySelector('bx-error-state')).not.toBeNull();
  expect(host(harness).querySelector('bx-pagination .range')).toBeNull();
});

it('ignores an old out-of-range response after navigation to different criteria', async () => {
  const stale = new Subject<MediaPage>();
  api.list
    .mockReturnValueOnce(stale)
    .mockReturnValue(of({ items: [asset], total: 1, page: 1, pages: 1 }));
  const harness = await render('/media?page=8&limit=20&q=old#library');
  await harness.navigateByUrl('/media?page=1&limit=24&q=current#library');
  await settle(harness.fixture);
  stale.next({ items: [], total: 0, page: 8, pages: 0 });
  await settle(harness.fixture);
  expect(api.list).toHaveBeenCalledTimes(2);
  expect(navigation).not.toHaveBeenCalled();
  expect(replacement).not.toHaveBeenCalled();
  expect(TestBed.inject(Router).url).toBe('/media?page=1&limit=24&q=current#library');
  expect(host(harness).querySelector('bx-pagination .range')?.textContent?.trim()).toBe('1–1 of 1');
});

it('shares local folder sizing across a routed library and picker without changing outer URL or asset size', async () => {
  api.folders.mockImplementation(q =>
    of({
      items: [folder],
      total: 101,
      page: q?.page ?? 1,
      pages: Math.ceil(101 / (q?.limit ?? 100)),
      revision: 1,
    }),
  );
  const initial = '/editor?page=1&limit=24&q=outer&mediaPickerPage=8&otherPage=7#draft';
  const harness = await render(initial);
  const root = host(harness);
  const size = root.querySelector<HTMLSelectElement>(
    'bx-media-picker bx-media-folders > bx-pagination select',
  );
  if (!size) throw new Error('Missing picker folder footer');
  size.value = '48';
  size.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(harness.fixture);
  const sizes = [
    ...root.querySelectorAll<HTMLSelectElement>('bx-media-folders bx-pagination select'),
  ];
  expect(sizes.length).toBeGreaterThan(1);
  expect(sizes.every(select => select.value === '48')).toBe(true);
  const next = root.querySelector<HTMLButtonElement>(
    'bx-media-picker bx-media-folders > bx-pagination li:last-child button',
  );
  next?.click();
  await settle(harness.fixture);
  expect(api.folders).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 48, page: 2 }));
  expect(TestBed.inject(Router).url).toBe(initial);
  expect(navigation).not.toHaveBeenCalled();
  expect(replacement).not.toHaveBeenCalled();
  expect(document.defaultView?.localStorage.getItem('bx_media_page_size:' + FAKE_ADMIN.id)).toBe(
    '24',
  );
  expect(TestBed.inject(MediaPreferences).readFolderPageSize(FAKE_ADMIN.id)).toBe(48);
});

it('deletes only the selected last page, leaves earlier rows untouched and replaces the URL once', async () => {
  const failed = { ...asset, id: 'failed', title: { en: 'Failed image' } };
  const last = [1, 2].map(n => ({ ...asset, id: 'last-' + n }));
  let deleted = false;
  api.list.mockImplementation(query =>
    of({
      items: query.page === 3 ? (deleted ? [] : last) : [failed],
      total: deleted ? 40 : 42,
      page: query.page ?? 1,
      pages: deleted ? 2 : 3,
    }),
  );
  api.bulkItems.mockImplementation(request => {
    deleted = true;
    return of({
      results: request.items.map(item =>
        item.id === failed.id
          ? { id: item.id, status: 'failed' as const, code: 'version_conflict' as const }
          : { id: item.id, status: 'ok' as const },
      ),
      summary: { ok: request.items.length, unchanged: 0, failed: 0 },
    });
  });
  const harness = await render('/media?page=2&limit=20&otherPage=7#library');
  host(harness).querySelector<HTMLInputElement>('.asset input')?.click();
  await settle(harness.fixture);
  host(harness)
    .querySelector<HTMLAnchorElement>('.collection bx-pagination li:last-child a')
    ?.click();
  await settle(harness.fixture);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 3 }));
  for (const box of host(harness).querySelectorAll<HTMLInputElement>('.asset input')) box.click();
  await settle(harness.fixture);
  const buttons = (): HTMLButtonElement[] => [
    ...host(harness).querySelectorAll<HTMLButtonElement>('button'),
  ];
  buttons()
    .find(button => button.textContent?.trim() === 'Move to trash')
    ?.click();
  await settle(harness.fixture);
  navigation.mockClear();
  replacement.mockClear();
  api.list.mockClear();
  host(harness)
    .querySelectorAll<HTMLButtonElement>('dialog[open] button')
    .forEach(button => {
      if (button.textContent?.trim() === 'Confirm') button.click();
    });
  await settle(harness.fixture);
  expect(api.bulkItems).toHaveBeenCalledWith({
    action: 'trash',
    items: last.map(item => ({ id: item.id, version: item.version })),
  });
  expect(api.bulkItems.mock.calls[0]?.[0].items.some(item => item.id === failed.id)).toBe(false);
  expect(host(harness).querySelector('[data-media-id="failed"]')).not.toBeNull();
  expect(api.list.mock.calls.map(([query]) => query.page)).toEqual([3, 2]);
  expect(navigation).toHaveBeenCalledTimes(1);
  expect(navigation).toHaveBeenCalledWith(
    [],
    expect.objectContaining({ replaceUrl: true, preserveFragment: true }),
  );
  expect(replacement).toHaveBeenCalledTimes(1);
  const recovered = TestBed.inject(Router).parseUrl(TestBed.inject(Router).url);
  expect(recovered.queryParams).toEqual(
    expect.objectContaining({ page: '2', limit: '20', otherPage: '7' }),
  );
  expect(recovered.fragment).toBe('library');
  expect(host(harness).querySelector<HTMLInputElement>('.asset input')?.checked).toBe(false);
  expect(host(harness).querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
    '0 selected',
  );
});

it('recovers an identical out-of-range query after its earlier recovery navigation was cancelled', async () => {
  const pending = new Subject<MediaPage>();
  api.list.mockReturnValueOnce(pending).mockImplementation(query =>
    of({
      items: query.page === 8 ? [] : [asset],
      total: 21,
      page: query.page ?? 1,
      pages: 2,
    }),
  );
  const initial = '/media?page=8&limit=20&otherPage=7#library';
  const harness = await render(initial);
  navigation.mockResolvedValueOnce(false);
  pending.next({ items: [], total: 21, page: 8, pages: 2 });
  await settle(harness.fixture);
  expect(navigation).toHaveBeenCalledTimes(1);
  expect(api.list).toHaveBeenCalledTimes(1);
  await harness.navigateByUrl('/media?page=1&limit=20&q=other#library');
  await settle(harness.fixture);
  await harness.navigateByUrl(initial);
  await settle(harness.fixture);
  await settle(harness.fixture);
  expect(navigation).toHaveBeenCalledTimes(2);
  expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
  expect(host(harness).querySelector('bx-skeleton')).toBeNull();
  expect(host(harness).querySelector('.collection bx-pagination .range')?.textContent).toContain(
    '21–21 of 21',
  );
});

it('keeps trash URL state through view switching, canonical paging and unrelated parameters', async () => {
  api.trashCount.mockReturnValue(of(4));
  api.list.mockImplementation(query =>
    of({
      items: [{ ...asset, trashed: query.trashed }],
      total: 1,
      page: query.page ?? 1,
      pages: 1,
    }),
  );
  const harness = await render(
    '/media?trashed=true&folder=campaign&scope=folder&q=Image&sort=name&limit=24&otherPage=7#library',
  );
  expect(api.list).toHaveBeenCalledWith(
    expect.objectContaining({
      trashed: true,
      scope: 'all',
      folder: 'root',
      q: 'Image',
      sort: 'name',
      limit: 24,
    }),
  );
  const view = host(harness).querySelector<HTMLSelectElement>(
    'bx-form-field:has(option[value="trash"]) select',
  );
  if (!view) throw new Error('Missing lifecycle selector');
  view.value = 'normal';
  view.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(harness.fixture);
  let params = TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams;
  expect(params['trashed']).toBeUndefined();
  expect(params).toMatchObject({
    q: 'Image',
    sort: 'name',
    limit: '24',
    page: '1',
    otherPage: '7',
  });
  view.value = 'trash';
  view.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(harness.fixture);
  params = TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams;
  expect(params).toMatchObject({ trashed: 'true', scope: 'all', folder: 'root', page: '1' });
  expect(TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).fragment).toBe('library');
});
