import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  BlockTypesApi,
  ContentAdministrationApi,
  type EditorContent,
  type EditorPage,
  EditorPagesApi,
  MediaAdminApi,
  PageAdministrationApi,
  PagePublicationApi,
  SiteApi,
} from '@basic/api';
import { BlockRegistry, type PublicBlock, provideBlockComponents } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { BlogTaxonomyApi } from '@basic/contexts/blog/api';
import {
  AdminContentDetail,
  AdminPageEditorRoute,
} from '@basic/contexts/content/admin/content-editor';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { provideTransloco } from '@jsverse/transloco';
import { of } from 'rxjs';

import { polyfillDialog } from '../../../../libs/core/testing/dialog';
import { settle } from '../../../../libs/core/testing/settle';
import { useLanguage } from '../../../../libs/core/testing/texts';

import { routes } from './app.routes';

@Component({
  selector: 'bx-test-project-block',
  template: `<h2>{{ block().fields['heading'] }}</h2>`,
})
class TestProjectBlock {
  public readonly block = input.required<PublicBlock>();
}

jest.mock('@project/blocks', () => ({
  projectBlockProviders: [provideBlockComponents({ 'x-preview': TestProjectBlock })],
}));

const PAGE: EditorPage = {
  publicationRevision: 'initial',
  id: 'page',
  version: 1,
  type: 'page',
  entryId: 'entry',
  root: 'nav:main',
  home: false,
  trashed: false,
  translations: [
    {
      locale: 'en',
      title: 'Saved page',
      slug: 'saved-page',
      slugAutomatic: true,
      parentPath: '/en/',
      excerpt: '',
      seoTitle: '',
      metaDescription: '',
      noindex: false,
      nofollow: false,
    },
  ],
  languages: [],
  contents: [],
  teaserMediaId: null,
  visibleFrom: null,
  visibleUntil: null,
  publishedAt: null,
  categoryIds: [],
  tagIds: [],
};
const CONTENT: EditorContent = {
  id: 'content',
  version: 1,
  name: 'Saved content',
  type: 'section',
  trashed: false,
  blocks: [],
  blockTypes: [],
  languages: [],
  usedOnCount: 0,
  usedOn: [],
};
let permissions: string[];

beforeEach(() => {
  permissions = ['page.read', 'page.write', 'content.read', 'content.write'];
  polyfillDialog();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      // Exercise the real lazy routes without the frame's authentication and model-selection guards.
      provideRouter(
        (routes[0]?.children ?? [])
          .filter(route => route.path?.match(/^content\/(pages|blocks)\/(new|:id)$/))
          .map(route => ({ ...route, canMatch: [] })),
      ),
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
      { provide: AdminLanguage, useValue: { locale: signal('en') } },
      {
        provide: AdminSession,
        useValue: {
          can: (permission: string) => permissions.includes(permission),
          permissions: () => new Set(permissions),
          me: () => ({ id: 'editor', contentModel: 'v4' }),
          generation: signal(1),
        },
      },
      { provide: SiteApi, useValue: { get: () => of({ locales: ['en'] }) } },
      { provide: BlockTypesApi, useValue: { get: () => of({ types: [] }) } },
      { provide: BlogTaxonomyApi, useValue: { list: () => of({ items: [] }) } },
      { provide: MediaAdminApi, useValue: {} },
      { provide: ContentAdministrationApi, useValue: {} },
      // A listing offers the posts of the website; this one has none.
      {
        provide: PageAdministrationApi,
        useValue: { list: () => of({ items: [], total: 0, page: 1, pages: 1 }) },
      },
      { provide: PagePublicationApi, useValue: { list: () => of({ languages: [] }) } },
      {
        provide: EditorPagesApi,
        useValue: {
          get: () => of(PAGE),
          content: () => of(CONTENT),
          preview: () =>
            of({
              contents: [
                {
                  blocks: [
                    { id: 'core', type: 'text', fields: { body: { html: '<p>Core text</p>' } } },
                    {
                      id: 'project',
                      type: 'x-preview',
                      fields: { heading: 'Project heading' },
                    },
                  ],
                },
              ],
            }),
        },
      },
    ],
  });
});

it('guards a dirty listing and opens a clean post when the page id changes', async () => {
  await useLanguage();
  const get = jest.spyOn(TestBed.inject(EditorPagesApi), 'get').mockImplementation(id =>
    of<EditorPage>({
      ...PAGE,
      id,
      type: id === 'post' ? 'post' : 'listing',
      translations: PAGE.translations.map(row => ({
        ...row,
        title: id === 'post' ? 'Story' : 'Journal',
      })),
    }),
  );
  const harness = await RouterTestingHarness.create();
  const route = await harness.navigateByUrl('/content/pages/listing', AdminPageEditorRoute);
  await settle(harness.fixture);
  const title = (): HTMLInputElement => {
    const input = harness.routeNativeElement?.querySelector<HTMLInputElement>('[data-title] input');
    if (!input) throw new Error('Missing page title');
    return input;
  };
  expect(title().value).toBe('Journal');
  title().value = 'Draft';
  title().dispatchEvent(new Event('input'));
  await settle(harness.fixture);

  const router = TestBed.inject(Router);
  for (const action of ['Cancel', 'Discard changes']) {
    const navigation = router.navigateByUrl('/content/pages/post');
    await new Promise(resolve => setTimeout(resolve));
    harness.detectChanges();
    const dialog = harness.routeNativeElement?.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('Discard unsaved changes?');
    const button = [...(dialog?.querySelectorAll('button') ?? [])].find(
      item => item.textContent?.trim() === action,
    );
    if (!button) throw new Error('Missing ' + action);
    button.click();
    expect(await navigation).toBe(action === 'Discard changes');
    await settle(harness.fixture);
    if (action === 'Cancel') {
      expect(title().value).toBe('Draft');
      expect(get).toHaveBeenCalledTimes(1);
    }
  }
  expect(title().value).toBe('Story');
  expect(harness.routeNativeElement?.querySelectorAll('bx-page-content-section')).toHaveLength(1);
  expect(harness.routeNativeElement?.querySelector('[data-publication-time]')).not.toBeNull();
  expect(route.canLeave()).toBe(true);
  await harness.navigateByUrl('/content/pages/listing');
  await settle(harness.fixture);
  expect(title().value).toBe('Journal');
  expect(harness.routeNativeElement?.querySelectorAll('bx-page-content-section')).toHaveLength(0);
  expect(harness.routeNativeElement?.querySelector('[data-publication-time]')).toBeNull();
});

it.each(['new', 'page'])(
  'renders project and core blocks in the v4 page preview at %s',
  async id => {
    await useLanguage();
    // A registry already created at root must not hide the project's route registrations.
    expect(TestBed.inject(BlockRegistry).has('x-preview')).toBe(false);
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/content/pages/' + id, AdminPageEditorRoute);
    await settle(harness.fixture);
    const root = harness.routeNativeElement;
    const add = [...(root?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
      button => button.textContent?.trim() === 'New content',
    );
    if (!add) throw new Error('Missing new content button');
    add.click();
    await settle(harness.fixture);
    permissions = ['page.read', 'page.write', 'content.read'];
    harness.detectChanges();
    const opener = root?.querySelector<HTMLButtonElement>('[data-page-preview] button');
    if (!opener) throw new Error('Missing page preview button');
    expect(opener.disabled).toBe(false);
    opener.click();
    await settle(harness.fixture);

    expect(root?.querySelector('dialog[open] bx-text-block')?.textContent).toContain('Core text');
    expect(root?.querySelector('dialog[open] bx-test-project-block h2')?.textContent?.trim()).toBe(
      'Project heading',
    );
    expect(root?.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
      id === 'new' ? '' : 'Saved page',
    );
    const leave = jest.spyOn(page, 'canLeave').mockReturnValue(false);
    await harness.navigateByUrl('/content/blocks/new');
    expect(leave).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(Router).url).toBe('/content/pages/' + id);
  },
);

it.each(['new', 'content'])(
  'previews v4 content with content.write alone and a local project registry at %s',
  async id => {
    permissions = ['content.read', 'content.write'];
    await useLanguage();
    const harness = await RouterTestingHarness.create();
    const content = await harness.navigateByUrl('/content/blocks/' + id, AdminContentDetail);
    await settle(harness.fixture);
    const registry = harness.routeDebugElement?.injector.get(BlockRegistry);

    expect(registry).not.toBe(TestBed.inject(BlockRegistry));
    expect(await registry?.resolve('x-preview')).toBe(TestProjectBlock);
    const root = harness.routeNativeElement;
    const opener = root?.querySelector<HTMLButtonElement>('[data-page-preview] button');
    if (!opener) throw new Error('Missing content preview button');
    expect(opener.disabled).toBe(false);
    opener.click();
    await settle(harness.fixture);
    expect(root?.querySelector('dialog[open] bx-test-project-block h2')?.textContent?.trim()).toBe(
      'Project heading',
    );
    expect(
      harness.routeNativeElement?.querySelector<HTMLInputElement>('bx-content-body input')?.value,
    ).toBe(id === 'new' ? '' : 'Saved content');
    const leave = jest.spyOn(content, 'canLeave').mockReturnValue(false);
    await harness.navigateByUrl('/content/pages/new');
    expect(leave).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(Router).url).toBe('/content/blocks/' + id);
  },
);

it.each([{ allowed: ['content.read'] }, { allowed: ['content.read', 'page.write'] }])(
  'withholds the Contents preview without content.write ($allowed)',
  async ({ allowed }) => {
    permissions = allowed;
    await useLanguage();
    const preview = jest.spyOn(TestBed.inject(EditorPagesApi), 'preview');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/content/blocks/content', AdminContentDetail);
    await settle(harness.fixture);
    expect(harness.routeNativeElement?.querySelector('bx-content-preview')).toBeNull();
    expect(harness.routeNativeElement?.querySelector('dialog[open]')).toBeNull();
    expect(preview).not.toHaveBeenCalled();
  },
);
