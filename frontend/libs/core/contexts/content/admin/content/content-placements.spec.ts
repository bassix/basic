import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  AdminContentApi,
  AdminNavigationApi,
  ApiError,
  type ContentDetail,
  PAGES_EDITOR,
} from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { of, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import { settle } from '../../../../testing/settle';

import { ContentPlacements } from './content-placements';

const item = {
  id: 'c1',
  kind: 'page' as const,
  status: 'published' as const,
  publicationState: 'published' as const,
  publishedAt: null,
  changedAt: null,
  title: 'Post',
  languages: [{ locale: 'en' as const, title: 'Post', slug: 'post' }],
  placements: [
    {
      entryId: 'e1',
      root: 'nav:main',
      rootLabels: { en: 'Header' },
      path: [{ id: 'e1', labels: { en: 'Post' } }],
      urls: { en: 'post' },
    },
  ],
  appearsIn: [],
  mismatches: [],
  routesRevision: 'r',
};
const showInBlog = jest.fn(() => of({}));
const content = {
  get: jest.fn(() => of<ContentDetail>(item)),
  unplace: jest.fn(),
  place: jest.fn(),
  list: jest.fn(),
};
const structure = {
  get: jest.fn(() =>
    of({ revision: 4, routesRevision: 'r', items: [], categories: [], preview: [] }),
  ),
  roots: jest.fn(() => of({ revision: 0, items: [] })),
  previewPage: jest.fn(() => of({ slugs: {}, paths: { en: '/en/custom-address' } })),
};

beforeAll(polyfillDialog);

async function open(): Promise<{
  root: HTMLElement;
  fixture: ReturnType<typeof TestBed.createComponent<ContentPlacements>>;
}> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: PAGES_EDITOR, useValue: true },
      { provide: AdminContentApi, useValue: content },
      { provide: AdminNavigationApi, useValue: structure },
      {
        provide: AdminSession,
        useValue: { can: () => true, me: () => ({ id: 'u', permissions: [] }) },
      },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).follow('en');
  const fixture = TestBed.createComponent(ContentPlacements);
  fixture.componentRef.setInput('contentId', 'c1');
  fixture.componentRef.setInput('placePost', showInBlog);
  await settle(fixture);
  return { fixture, root: fixture.nativeElement as HTMLElement };
}
const context = (call: number): unknown =>
  (content.unplace.mock.calls as unknown as unknown[][])[call]?.[3];
const click = (root: ParentNode, name: string): void => {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
    button => button.textContent?.trim() === name,
  );
  if (!found) throw new Error('Missing button ' + name);
  found.click();
};

it('asks before the last placement of a Page that sits in listing selections goes, and sends the confirmation only then', async () => {
  content.unplace
    .mockReturnValueOnce(
      throwError(() => new ApiError(422, { pageRoute: 'membership_confirmation' })),
    )
    .mockReturnValueOnce(of(undefined));
  const { root, fixture } = await open();
  root.querySelector<HTMLButtonElement>('.remove')?.click();
  await settle(fixture);
  const removal = root.querySelector('dialog[open]');
  if (!removal) throw new Error('Missing removal dialog');
  click(removal, 'Confirm');
  await settle(fixture);
  expect(context(0)).toMatchObject({ confirmMembershipRemoval: false });
  const ask = Array.from(root.querySelectorAll('dialog[open]')).at(-1);
  expect(ask?.textContent).toContain('permanently loses its saved page selection');
  expect(content.unplace).toHaveBeenCalledTimes(1);
  click(ask as ParentNode, 'Confirm');
  await settle(fixture);
  expect(content.unplace).toHaveBeenCalledTimes(2);
  expect(context(1)).toMatchObject({ confirmMembershipRemoval: true });
});

it('keeps the placement when the membership warning is declined', async () => {
  content.unplace.mockReset();
  content.unplace.mockReturnValueOnce(
    throwError(() => new ApiError(422, { pageRoute: 'membership_confirmation' })),
  );
  const { root, fixture } = await open();
  root.querySelector<HTMLButtonElement>('.remove')?.click();
  await settle(fixture);
  click(root.querySelector('dialog[open]') as ParentNode, 'Confirm');
  await settle(fixture);
  click(Array.from(root.querySelectorAll('dialog[open]')).at(-1) as ParentNode, 'Cancel');
  await settle(fixture);
  expect(content.unplace).toHaveBeenCalledTimes(1);
});

it('uses each saved slug in the placement preview even when it differs from the title', async () => {
  content.get.mockReturnValueOnce(
    of({
      ...item,
      languages: [{ locale: 'en', title: 'A different title', slug: 'custom-address' }],
    }),
  );
  const { root, fixture } = await open();
  click(root, '+ Place in structure…');
  await settle(fixture);
  expect(structure.previewPage).toHaveBeenLastCalledWith(
    { en: 'A different title' },
    { en: { slug: 'custom-address', automatic: false } },
    null,
    undefined,
  );
  expect(root.querySelector('.address code')?.textContent).toBe('/en/custom-address');
});

it('defaults to the first listing and places an old post in the chosen closed listing', async () => {
  content.get.mockReturnValueOnce(
    of<ContentDetail>({
      ...item,
      kind: 'post',
      placements: [],
      blogListings: [
        { id: 'a', labels: { en: 'Blog' }, published: true, selected: false },
        { id: 'b', labels: { en: 'Stories' }, published: false, selected: false },
      ],
    }),
  );
  const { root, fixture } = await open();
  expect(fixture.componentInstance.listingId()).toBe('a');
  const select = root.querySelector('select');
  if (!select) throw new Error('Missing listing selection');
  select.value = 'b';
  select.dispatchEvent(new Event('change'));
  await settle(fixture);
  expect(root.textContent).toContain('until the listing is published');
  click(root, 'Show in the blog');
  await settle(fixture);
  expect(showInBlog).toHaveBeenCalledWith('c1', 'b');
});

it('keeps the assigned listing until the editor changes a waiting post', async () => {
  content.get.mockReturnValueOnce(
    of<ContentDetail>({
      ...item,
      kind: 'post',
      placements: [{ hidden: true, root: 'nav:main' }],
      blogListings: [
        { id: 'open', labels: { en: 'News' }, published: true, selected: false },
        { id: 'closed', labels: { en: 'Stories' }, published: false, selected: true },
      ],
    }),
  );
  const { root, fixture } = await open();
  expect(fixture.componentInstance.listingId()).toBe('closed');
  expect(root.textContent).not.toContain('Placed in a hidden menu entry');
  expect(root.textContent).toContain('Stories');
  const select = root.querySelector('select');
  if (!select) throw new Error('Missing listing selection');
  select.value = 'open';
  select.dispatchEvent(new Event('change'));
  await settle(fixture);
  expect(root.textContent).not.toContain('until the listing is published');
  click(root, 'Show in the blog');
  await settle(fixture);
  expect(showInBlog).toHaveBeenCalledWith('c1', 'open');
});
