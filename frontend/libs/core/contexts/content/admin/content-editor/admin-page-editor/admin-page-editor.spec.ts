import { Component, forwardRef, input, model, output, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import {
  type AdminLanguageState,
  ApiError,
  type BlockTypeSchema,
  BlockTypesApi,
  ContentAdministrationApi,
  ContentLanguagesApi,
  ContentPublicationApi,
  type EditorContent,
  type EditorContentSummary,
  type EditorPage,
  type EditorPageChange,
  type EditorPageContent,
  EditorPagesApi,
  type EditorPageTranslation,
  MediaAdminApi,
  ModuleState,
  PageAdministrationApi,
  type PageBlock,
  PagePublicationApi,
  SiteApi,
  type SitePublic,
} from '@basic/api';
import { RefusalNotice, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type AdminBlogTerm, BlogTaxonomyApi } from '@basic/contexts/blog/api';
import { BlockEditor, type BlockErrors, type PageChoice } from '@basic/contexts/content/blocks';
import {
  BlogCategoryChoices,
  BlogTagInput,
  type LanguagePublishResult,
  LanguageStrip,
} from '@basic/contexts/content/publication';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { type Observable, of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../../testing/dialog';
import {
  expectLocalSubmit,
  find,
  frame,
  plainText,
  settleAlerts,
} from '../../../../../testing/dom';
import { settle } from '../../../../../testing/settle';
import { languageTabs, onGermanSite } from '../../../../../testing/site-languages';
import { useLanguage } from '../../../../../testing/texts';
import { ContentBody } from '../content-body/content-body';
import { ContentPicker } from '../content-picker/content-picker';
import { PageContentSection } from '../page-content-section/page-content-section';

import { AdminPageEditor } from './admin-page-editor';

/** Keep the real parent and section; block-field and picker internals have their own focused flow tests. */
@Component({ selector: 'bx-block-editor', template: '<p>{{ text() }}</p>' })
class DraftBlocks {
  public readonly blocks = model<readonly PageBlock[]>([]);
  public readonly types = input<readonly BlockTypeSchema[]>([]);
  public readonly locale = input<Locale>('en');
  public readonly pages = input<readonly PageChoice[]>([]);
  public readonly disabled = input(false);
  public readonly errors = input<BlockErrors>({});
  public readonly permissions = input<readonly string[]>([]);
  public readonly userId = input('');
  public readonly showHint = input(true);
  public readonly showPreview = input(true);
  public readonly headingLevel = input<3 | 4>(3);
  public readonly contentMode = input(false);
  protected text(): string {
    const value = this.blocks()[0]?.translations[this.locale()]?.['body'];
    return typeof value === 'string' ? value : '';
  }
}

@Component({ selector: 'bx-content-picker', template: '' })
class Picker {
  public readonly open = model(false);
  public readonly mode = input<'existing' | 'copy'>('existing');
  public readonly locale = input<Locale>('en');
  public readonly selectedIds = input<readonly string[]>([]);
  public readonly chosen = output<EditorContentSummary>();
}

const publishPending = jest.fn<
  Promise<LanguagePublishResult>,
  Parameters<LanguageStrip['publishPending']>
>();
@Component({
  selector: 'bx-language-strip',
  template: '',
  providers: [{ provide: LanguageStrip, useExisting: forwardRef(() => PublicationStrip) }],
})
class PublicationStrip {
  public readonly contentId = input('');
  public readonly entity = input<'content' | 'page'>('content');
  public readonly pageTitle = input('');
  public readonly pageVersion = input<number | null>(null);
  public readonly pageContents = input<
    readonly { readonly contentId: string; readonly version: number }[]
  >([]);
  public readonly stateKey = input<unknown>(null);
  public readonly initialStates = input<readonly AdminLanguageState[]>([]);
  public readonly disabled = input(false);
  public readonly readonly = input(false);
  public readonly states = output<readonly AdminLanguageState[]>();
  public readonly changed = output<void>();
  public readonly published = output<readonly Locale[]>();
  public readonly withdrawn = output<readonly Locale[]>();
  public readonly stale = output<void>();
  public readonly publishPending = publishPending;
}

function language(
  locale: Locale,
  state: AdminLanguageState['state'] = 'draft',
  unpublishedChanges = false,
): AdminLanguageState {
  return {
    locale,
    state,
    unpublishedChanges,
    version: 3,
    hasTranslation: true,
    publishAt: null,
    publishedAt: state === 'published' ? '2026-11-20T12:00:00Z' : null,
    transitions: ['draft', 'published', 'scheduled'],
  };
}

const PAGE_ID = '019b204b-5d45-7430-8288-41ae6e3b1651';
const SHARED_ID = '019b204b-5d45-7430-8288-41ae6e3b1652';
const SECOND_ID = '019b204b-5d45-7430-8288-41ae6e3b1653';
const AVAILABLE_ID = '019b204b-5d45-7430-8288-41ae6e3b1654';
const TYPES: readonly BlockTypeSchema[] = [
  {
    name: 'text',
    version: 1,
    project: false,
    fields: [{ name: 'body', kind: 'markdown', translated: true, required: true }],
  },
];
const SITE: SitePublic = {
  contentModel: 'v4',
  siteName: 'Example',
  blog: { view: 'grid', origin: 'https://example.invalid' },
  defaultLocale: 'en',
  locales: ['en', 'de'],
  theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null },
  legal: { templateNotice: false },
};
const block = (body: string): PageBlock => ({
  id: 'original-block',
  type: 'text',
  version: 1,
  shared: {},
  translations: { en: { body } },
  omittedIn: [],
});
const SHARED: EditorContent = {
  id: SHARED_ID,
  name: 'Shared introduction',
  type: 'section',
  version: 3,
  blocks: [block('Original shared text')],
  blockTypes: ['text'],
  trashed: false,
  languages: [{ locale: 'en', state: 'draft', unpublishedChanges: false }],
  usedOnCount: 2,
  usedOn: [
    { pageId: PAGE_ID, title: 'Home', type: 'page', path: '/en/home', publishedLanguages: [] },
    {
      pageId: 'references',
      title: 'References',
      type: 'page',
      path: '/en/references',
      publishedLanguages: ['en'],
    },
  ],
};
const SECOND: EditorContent = {
  ...SHARED,
  id: SECOND_ID,
  name: 'Second section',
  blocks: [block('Original second text')],
  usedOnCount: 1,
  usedOn: SHARED.usedOn.slice(0, 1),
};
const AVAILABLE: EditorContent = {
  ...SECOND,
  id: AVAILABLE_ID,
  name: 'Reusable section',
  usedOnCount: 0,
  usedOn: [],
};
function summary(content: EditorContent, position: number): EditorPageContent {
  return {
    contentId: content.id,
    position,
    name: content.name,
    type: content.type,
    version: content.version,
    blockTypes: content.blockTypes,
    trashed: content.trashed,
    languages: content.languages,
    usedOnCount: content.usedOnCount,
    usedOn: content.usedOn,
  };
}
function translation(locale: Locale, title: string, slug: string): EditorPageTranslation {
  return {
    locale,
    title,
    slug,
    slugAutomatic: true,
    parentPath: `/${locale}/`,
    excerpt: '',
    seoTitle: '',
    metaDescription: '',
    noindex: false,
    nofollow: false,
  };
}
const PAGE: EditorPage = {
  publicationRevision: 'initial',
  id: PAGE_ID,
  version: 2,
  type: 'page',
  entryId: 'entry',
  root: 'nav:main',
  home: false,
  trashed: false,
  translations: [translation('en', 'Home', 'home'), translation('de', 'Start', 'start')],
  languages: [language('en'), language('de')],
  contents: [summary(SHARED, 0), summary(SECOND, 1)],
  teaserMediaId: null,
  visibleFrom: null,
  visibleUntil: null,
  publishedAt: null,
  categoryIds: [],
  tagIds: [],
};
let categoryItems: readonly AdminBlogTerm[] = [];
const taxonomies = jest.fn((kind: string) =>
  of({ items: kind === 'categories' ? categoryItems : [] }),
);

const allowed = signal<readonly string[]>([
  'page.read',
  'page.write',
  'content.read',
  'content.write',
]);
const api = {
  choices: jest.fn(() => of({ items: [], total: 0, page: 1, pages: 1, commentsDefaultOpen: true })),
  get: jest.fn((_id: string) => of(PAGE)),
  content: jest.fn((id: string) =>
    of(id === SHARED_ID ? SHARED : id === SECOND_ID ? SECOND : AVAILABLE),
  ),
  structure: jest.fn((_root: string) =>
    of({
      revision: 1,
      items: [
        {
          id: 'parent',
          parentId: null,
          address: { enabled: true, paths: { en: '/en/services', de: '/de/leistungen' } },
        },
      ],
      pages: [],
      categories: [],
      preview: [],
    }),
  ),
  save: jest.fn((_id: string | null, _change: EditorPageChange) => of(PAGE)),
  preview: jest.fn(() => of({ contents: [] })),
};

const listPosts = jest.fn();
const readImage = jest.fn();

beforeAll(polyfillDialog);
it.each(['blog', 'news'] as const)(
  'creates an empty %s listing and saves without post-only taxonomy fields',
  async listingType => {
    api.save.mockReturnValue(of({ ...PAGE, type: 'listing', listingType, contents: [] }));
    const fixture = await render(null, { type: 'listing', listingType });
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('bx-blog-tag-input')).toBeNull();
    expect(root.querySelector('[data-publication-time]')).toBeNull();
    await type(fixture, '[data-title] input', 'News');
    await click(fixture, 'Save');
    expect(api.save).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ type: 'listing', listingType, contents: [] }),
      'en',
    );
    const body = api.save.mock.calls[0]?.[1];
    expect(body).not.toHaveProperty('categoryIds');
    expect(body).not.toHaveProperty('tagIds');
    expect(body).not.toHaveProperty('newTags');
    const values = [...root.querySelectorAll<HTMLInputElement>('aside bx-input input')].map(
      input => input.value,
    );
    expect(values).toEqual(
      expect.arrayContaining(['Listing', listingType === 'news' ? 'News' : 'Blog']),
    );
    expect(
      [...root.querySelectorAll<HTMLInputElement>('aside bx-input input')].every(
        input => input.readOnly,
      ),
    ).toBe(true);
  },
);

describe('on a German site that offers English, in an English administration (issue 3053)', () => {
  const tabs = (fixture: ComponentFixture<AdminPageEditor>) =>
    languageTabs(fixture.nativeElement as HTMLElement);
  const chooseTab = async (fixture: ComponentFixture<AdminPageEditor>, name: string) => {
    const root = fixture.nativeElement as HTMLElement;
    [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      .find(tab => tab.textContent?.trim() === name)
      ?.click();
    await settle(fixture);
  };

  it('lists the languages in the order of the site and opens the first one', () =>
    // the settings still store the languages in the order of the starter: en, de
    onGermanSite(async () => {
      const fixture = await render();
      const root = fixture.nativeElement as HTMLElement;

      expect(tabs(fixture)).toEqual({ names: ['Deutsch', 'English'], open: 'Deutsch' });
      expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe('Start');
    }));

  it('opens the language its address names', () =>
    onGermanSite(async () => {
      expect(tabs(await render(PAGE_ID, { contentLocale: 'en' })).open).toBe('English');
    }));

  it('keeps a language chosen by hand when it loads again', () =>
    onGermanSite(async () => {
      const fixture = await render(PAGE_ID, { contentLocale: 'de' });
      await chooseTab(fixture, 'English');
      await (fixture.componentInstance as unknown as { load(): Promise<void> }).load();
      await settle(fixture);
      expect(tabs(fixture).open).toBe('English');
    }));

  it('hands a language chosen by hand to the address of the page it creates', () =>
    onGermanSite(async () => {
      api.save.mockReturnValue(of(PAGE));
      const fixture = await render(null, { type: 'listing', listingType: 'blog' });
      await chooseTab(fixture, 'English');
      await type(fixture, '[data-title] input', 'News');
      await click(fixture, 'Save');
      expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/content/pages', PAGE_ID], {
        replaceUrl: true,
        queryParams: { type: 'listing', listingType: 'blog', contentLocale: 'en' },
      });
    }));
});

it('keeps rows and checkbox focus stable while editing a paged selection', async () => {
  const listing: EditorPage = {
    ...PAGE,
    type: 'listing',
    listingType: 'news',
    members: ['missing', 'one'],
    contents: [],
    languages: [],
  };
  api.get.mockReturnValue(of(listing));
  api.save.mockReturnValue(of({ ...listing, members: ['one', 'two'] }));
  listPosts
    .mockReturnValueOnce(of({ pages: 2, items: [{ id: 'one', title: 'One', type: 'post' }] }))
    .mockReturnValueOnce(
      of({
        pages: 2,
        items: [
          { id: 'two', title: 'Two', type: 'post' },
          { id: 'trash', title: 'Hidden', type: 'post', trashed: true },
        ],
      }),
    );
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  expect(listPosts).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ type: 'post', page: 2 }),
    'en',
  );
  const boxes = () => root.querySelectorAll<HTMLInputElement>('.listing-members input');
  expect(boxes()).toHaveLength(3);
  expect(root.textContent).toContain('The website shows the posts newest first.');
  expect(root.querySelector('.member-row button')).toBeNull();
  const first = boxes()[0];
  const last = boxes()[2];
  for (const box of [last, last, last, first]) {
    box?.focus();
    box?.click();
    await settle(fixture);
    expect(document.activeElement).toBe(box);
    expect(boxes()[0]).toBe(first);
    expect(boxes()[2]).toBe(last);
  }
  await click(fixture, 'Save');
  expect(api.save).toHaveBeenCalledWith(
    PAGE_ID,
    expect.objectContaining({ members: ['one', 'two'] }),
    'en',
  );
});

it('omits unchanged includeSubListings and names trashed posts before saving changed members', async () => {
  allowed.update(rows => [...rows, 'page.delete']);
  const listing: EditorPage = {
    ...PAGE,
    type: 'listing',
    listingType: 'blog',
    members: ['old'],
    contents: [],
  };
  api.get.mockReturnValue(of(listing));
  api.save.mockReturnValue(of({ ...listing, members: ['new'] }));
  listPosts.mockImplementation(({ status }) =>
    of({
      pages: 1,
      items:
        status === 'trash'
          ? [{ id: 'old', title: 'Rye', type: 'post', trashed: true }]
          : [{ id: 'new', title: 'New', type: 'post' }],
    }),
  );
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  expect(listPosts).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'trash' }), 'en');
  expect(root.querySelector('.member-row')?.textContent?.trim()).toMatch(/Rye\s*\(in the trash\)/);
  const boxes = root.querySelectorAll<HTMLInputElement>('.listing-members input');
  boxes[1]?.click();
  await settle(fixture);
  await click(fixture, 'Save');
  expect(api.save).not.toHaveBeenCalled();
  expect(root.textContent).toContain('In the trash: Rye. Untick or restore');
  expect(document.activeElement).toBe(root.querySelector('.listing-members bx-alert'));
  boxes[0]?.click();
  await settle(fixture);
  await click(fixture, 'Save');
  expect(api.save.mock.calls[0]?.[1]).toMatchObject({ members: ['new'] });
  expect(api.save.mock.calls[0]?.[1]).not.toHaveProperty('includeSubListings');
});

it.each(['restored', 'newly trashed', 'no delete permission'])(
  'refreshes listing picks on save (%s)',
  async scenario => {
    if (scenario !== 'no delete permission') allowed.update(rows => [...rows, 'page.delete']);
    const listing: EditorPage = {
      ...PAGE,
      type: 'listing',
      listingType: 'blog',
      members: ['old'],
      contents: [],
    };
    api.get.mockReturnValue(of(listing));
    api.save.mockReturnValue(of({ ...listing, members: ['old', 'new'] }));
    const old = { id: 'old', title: 'Rye', type: 'post' };
    const next = { id: 'new', title: 'New', type: 'post' };
    let active = scenario === 'newly trashed';
    listPosts.mockImplementation(({ status }) =>
      of({
        pages: 1,
        items: status === 'trash' ? [{ ...old, trashed: true }] : active ? [old, next] : [next],
      }),
    );
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelectorAll<HTMLInputElement>('.listing-members input')[1]?.click();
    await settle(fixture);
    active = scenario === 'restored';
    if (scenario === 'newly trashed')
      api.save.mockReturnValueOnce(
        throwError(
          () =>
            new ApiError(422, {
              violations: [{ field: 'members', code: 'unavailable' }],
            }),
        ),
      );
    await click(fixture, 'Save');
    if (scenario === 'restored') {
      expect(api.save.mock.calls[0]?.[1]).toMatchObject({ members: ['old', 'new'] });
      expect(root.textContent).not.toContain('(in the trash)');
    } else if (scenario === 'newly trashed') {
      expect(root.textContent).toContain('In the trash: Rye. Untick or restore');
      expect(document.activeElement).toBe(root.querySelector('.listing-members bx-alert'));
    } else {
      expect(root.querySelector('.member-row')?.textContent?.trim()).toBe('(in the trash)');
      expect(root.textContent).toContain('Untick or restore the posts in the trash before saving.');
      expect(listPosts).not.toHaveBeenCalledWith(
        expect.objectContaining({ status: 'trash' }),
        'en',
      );
      expect(api.save).not.toHaveBeenCalled();
      root.querySelector<HTMLInputElement>('.listing-members input')?.click();
      await settle(fixture);
      await click(fixture, 'Save');
      expect(api.save.mock.calls[0]?.[1]).toMatchObject({ members: ['new'] });
    }
  },
);

it('hides the membership section and skips post requests without page.read', async () => {
  allowed.update(rows => rows.filter(row => row !== 'page.read'));
  api.get.mockReturnValue(of({ ...PAGE, type: 'listing', listingType: 'blog', contents: [] }));
  const fixture = await render();
  expect(
    (fixture.nativeElement as HTMLElement).querySelector('#listing-members-heading'),
  ).toBeNull();
  expect(listPosts).not.toHaveBeenCalled();
});

it.each([false, true])(
  'omits unchanged members when saving other listing settings (posts failed: %s)',
  async failed => {
    const listing: EditorPage = {
      ...PAGE,
      type: 'listing',
      listingType: 'blog',
      members: ['missing'],
      contents: [],
    };
    api.get.mockReturnValue(of(listing));
    api.save.mockReturnValue(of({ ...listing, includeSubListings: false }));
    if (failed) listPosts.mockReturnValueOnce(throwError(() => new Error('unavailable')));
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    const section = root.querySelector<HTMLElement>('#listing-members-heading')?.parentElement;
    if (!section) throw new Error('Missing listing settings');
    expect(Boolean(section.querySelector('bx-error-state'))).toBe(failed);
    root
      .querySelector<HTMLInputElement>(
        'section[aria-labelledby="listing-members-heading"] > bx-checkbox input',
      )
      ?.click();
    await settle(fixture);
    await click(fixture, 'Save');
    expect(api.save.mock.calls[0]?.[1]).toMatchObject({ includeSubListings: false });
    expect(api.save.mock.calls[0]?.[1]).not.toHaveProperty('members');
    if (failed) {
      expect(section.textContent).toContain('The posts could not be loaded.');
      button(section, 'Try again').focus();
      await click(fixture, 'Try again', section);
      await frame();
      expect(document.activeElement).toBe(section.querySelector('#listing-members-heading'));
      expect(section.querySelector('bx-error-state')).toBeNull();
      expect(section.querySelector<HTMLInputElement>('.listing-members input')?.checked).toBe(true);
      expect(api.get).toHaveBeenCalledTimes(1);
    }
  },
);

it('keeps published selections read only without publish permission', async () => {
  api.get.mockReturnValue(
    of({
      ...PAGE,
      type: 'listing',
      listingType: 'blog',
      languages: [language('en', 'published')],
      members: ['one'],
      contents: [],
    }),
  );
  listPosts.mockReturnValue(of({ pages: 1, items: [{ id: 'one', title: 'One', type: 'post' }] }));
  const fixture = await render();
  expect(
    (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.listing-members input')
      ?.disabled,
  ).toBe(true);
});

it('does not request protected image details without media access', async () => {
  api.get.mockReturnValue(of({ ...PAGE, teaserMediaId: 'image' }));
  const fixture = await render();
  expect(readImage).not.toHaveBeenCalled();
  expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(
    'Images could not be loaded.',
  );
});

it.each(['page', 'post'] as const)(
  'shows saved visibility and a trash warning for a %s picture',
  async type => {
    allowed.update(rows => [...rows, 'media.read']);
    readImage.mockReturnValue(of({ trashed: true, variants: [] }));
    api.get.mockReturnValue(
      of({ ...PAGE, type, teaserMediaId: 'image', visibleFrom: '2099-01-01T10:00:00Z' }),
    );
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    expect(
      root.querySelector('section[aria-labelledby="page-period-heading"] [role=status]')
        ?.textContent,
    ).toContain('Visible from');
    expect(root.textContent).toContain('This file is in the trash.');
    expect(readImage).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.page-image')).toBeNull();
  },
);

// every field of a translation alone, in a language that the post does not have yet
it.each([
  ['slug', '[data-slug] input'],
  ['excerpt', '.translation .section bx-textarea textarea'],
  ['title for search engines', '.seo-fields bx-input input'],
  ['description for search engines', '.seo-fields bx-textarea textarea'],
  ['noindex', '.seo-fields bx-checkbox input'],
  ['nofollow', '.seo-fields bx-checkbox ~ bx-checkbox input'],
] as const)(
  'asks for the title instead of dropping a new language with only its %s',
  async (name, selector) => {
    api.get.mockReturnValue(
      of({ ...PAGE, type: 'post', translations: PAGE.translations.slice(0, 1) }),
    );
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    await click(fixture, 'Deutsch');
    if (name.startsWith('no')) {
      root.querySelector<HTMLInputElement>(selector)?.click();
      await settle(fixture);
    } else await type(fixture, selector, 'hochbeete');
    await click(fixture, 'English');
    await click(fixture, 'Save');
    expect(api.save).not.toHaveBeenCalled();
    expect(root.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim()).toBe(
      'Deutsch',
    );
    expect(root.querySelector('[data-title]')?.textContent).toContain('Enter a title.');
  },
);

it.each([
  ['page', false],
  ['post', true],
] as const)(
  'says of a %s whether the site name is added to its title for search engines',
  async (type, added) => {
    api.get.mockReturnValue(of({ ...PAGE, type }));
    const fixture = await render();
    const seo = (fixture.nativeElement as HTMLElement).querySelector('.seo-fields');
    expect(seo?.textContent).toContain('Empty: the title is used.');
    expect(seo?.textContent?.includes('The site name is added by itself.')).toBe(added);
  },
);

it.each([
  ['public', 'Released'],
  ['protected', 'Not released'],
  ['error', 'Images could not be loaded.'],
] as const)('reports %s teaser state', async (releaseState, label) => {
  allowed.update(rows => [...rows, 'media.read']);
  readImage.mockReturnValue(
    releaseState === 'error'
      ? throwError(() => new Error('missing'))
      : of({
          releaseState,
          status: 'ready',
          variants: [{ url: '/image', width: 500, height: 300 }],
        }),
  );
  api.get.mockReturnValue(of({ ...PAGE, type: 'post', teaserMediaId: 'image' }));
  const fixture = await render();
  expect(
    (fixture.nativeElement as HTMLElement).querySelector(
      'section[aria-labelledby="page-image-heading"]',
    )?.textContent,
  ).toContain(label);
  if (releaseState === 'public') {
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector('.page-image')?.dispatchEvent(new Event('error'));
    await settle(fixture);
    expect(root.textContent).toContain('Images could not be loaded.');
    expect(readImage).toHaveBeenCalledTimes(1);
  }
});

const pickedImage = {
  id: 'image',
  kind: 'image',
  status: 'ready',
  releaseState: 'public',
  variants: [{ url: '/picked', width: 500, height: 300 }],
};

it('ignores a late response for the same image after a picker selection', async () => {
  allowed.update(rows => [...rows, 'media.read']);
  const pending = new Subject<unknown>();
  readImage.mockReturnValue(pending);
  api.get.mockReturnValue(of({ ...PAGE, teaserMediaId: 'image' }));
  const fixture = await render();
  expectLocalSubmit(find(fixture.nativeElement as HTMLElement, 'bx-media-picker'));
  fixture.debugElement
    .query(By.css('bx-media-picker'))
    .triggerEventHandler('selected', pickedImage);
  pending.next({ ...pickedImage, variants: [] });
  await settle(fixture);
  expect(
    (fixture.nativeElement as HTMLElement).querySelector('.page-image')?.getAttribute('src'),
  ).toBe('/picked');
});

it('clears a failed preview when picking a replacement', async () => {
  allowed.update(rows => [...rows, 'media.read']);
  readImage.mockReturnValue(of({ ...pickedImage, id: 'old' }));
  api.get.mockReturnValue(of({ ...PAGE, teaserMediaId: 'old' }));
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  root.querySelector('.page-image')?.dispatchEvent(new Event('error'));
  await settle(fixture);
  expect(root.textContent).toContain('Images could not be loaded.');
  fixture.debugElement
    .query(By.css('bx-media-picker'))
    .triggerEventHandler('selected', pickedImage);
  await settle(fixture);
  expect(root.querySelector('.page-image')?.getAttribute('src')).toBe('/picked');
});

it('shows post date, teaser, tag and category Save violations at their fields and opens categories', async () => {
  api.get.mockReturnValue(of({ ...PAGE, type: 'post', contents: [summary(SHARED, 0)] }));
  api.save.mockReturnValue(
    throwError(
      () =>
        new ApiError(422, {
          violations: [
            { field: 'publishedAt', code: 'invalid' },
            { field: 'teaserMediaId', code: 'unavailable' },
            { field: 'tagIds.0', code: 'invalid' },
            { field: 'newTags.0', code: 'invalid' },
            { field: 'categoryIds.0', code: 'invalid' },
          ],
        }),
    ),
  );
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'Changed post title');
  await click(fixture, 'Save');
  for (const selector of [
    '[data-publication-time]',
    '[aria-labelledby="page-image-heading"]',
    '[aria-labelledby="page-tags-heading"]',
    'aside bx-accordion-item',
  ]) {
    expect(root.querySelector(selector)?.textContent).toContain('This value is not valid.');
  }
  expect(root.querySelector('bx-blog-category-choices')).not.toBeNull();
  expect(root.querySelector('[data-publication-time] input')?.getAttribute('aria-invalid')).toBe(
    'true',
  );
});
beforeEach(() => {
  allowed.set(['page.read', 'page.write', 'content.read', 'content.write']);
  TestBed.configureTestingModule({
    providers: [{ provide: PageAdministrationApi, useValue: { list: listPosts } }],
  });
  listPosts.mockReset().mockReturnValue(of({ items: [], pages: 1 }));
  readImage.mockReset();
  categoryItems = [];
  publishPending
    .mockReset()
    .mockImplementation(states => Promise.resolve({ published: [], failed: [], states }));
  taxonomies.mockClear();
  api.get.mockReset().mockReturnValue(of(PAGE));
  api.content
    .mockReset()
    .mockImplementation(id =>
      of(id === SHARED_ID ? SHARED : id === SECOND_ID ? SECOND : AVAILABLE),
    );
  api.structure.mockClear();
  api.save.mockReset().mockReturnValue(of(PAGE));
  api.preview.mockClear();
});
afterEach(() => {
  document.body.replaceChildren();
  jest.restoreAllMocks();
});

async function render(
  id: string | null = PAGE_ID,
  query: Record<string, string> = {},
  realStrip = false,
): Promise<ComponentFixture<AdminPageEditor>> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            paramMap: convertToParamMap(id === null ? {} : { id }),
            queryParamMap: convertToParamMap(query),
            queryParams: query,
          },
        },
      },
      { provide: EditorPagesApi, useValue: api },
      {
        provide: ContentAdministrationApi,
        useValue: {
          change: jest.fn().mockReturnValue(of({ id: SHARED_ID, changed: true, reason: null })),
        },
      },
      { provide: SiteApi, useValue: { get: () => of(SITE) } },
      { provide: BlockTypesApi, useValue: { get: () => of({ types: TYPES, pages: [] }) } },
      { provide: BlogTaxonomyApi, useValue: { list: taxonomies } },
      { provide: MediaAdminApi, useValue: { get: readImage } },
      { provide: AdminLanguage, useValue: { locale: signal<Locale>('en') } },
      {
        provide: AdminSession,
        useValue: {
          can: (permission: string) => allowed().includes(permission),
          permissions: () => new Set(allowed()),
          me: () => ({ id: 'editor', permissions: allowed(), contentModel: 'v4' }),
          generation: signal(1),
        },
      },
      provideTransloco({
        config: {
          availableLangs: [...SUPPORTED_LOCALES],
          defaultLang: 'en',
          reRenderOnLangChange: true,
        },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  TestBed.overrideComponent(AdminPageEditor, {
    remove: { imports: [ContentPicker, ...(realStrip ? [] : [LanguageStrip])] },
    add: { imports: [Picker, ...(realStrip ? [] : [PublicationStrip])] },
  });
  TestBed.overrideComponent(ContentBody, {
    remove: { imports: [BlockEditor] },
    add: { imports: [DraftBlocks] },
  });
  await useLanguage('en');
  jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(AdminPageEditor);
  document.body.append(fixture.nativeElement as HTMLElement);
  await settle(fixture);
  return fixture;
}

it('mounts post settings before the publication period only while Comments is active', async () => {
  api.get.mockReturnValue(of({ ...PAGE, type: 'post', commentsOpen: false }));
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  const modules = TestBed.inject(ModuleState);
  expect(root.querySelector('bx-post-comment-settings')).toBeNull();
  modules.adopt(['comments']);
  await settle(fixture);
  const panel = root.querySelector('bx-post-comment-settings');
  expect(panel?.nextElementSibling?.querySelector('#page-period-heading')?.id).toBe(
    'page-period-heading',
  );
  const toggle = panel?.querySelector<HTMLInputElement>('input');
  expect(toggle?.checked).toBe(false);
  toggle?.click();
  await settle(fixture);
  modules.adopt([]);
  await settle(fixture);
  expect(root.querySelector('bx-post-comment-settings')).toBeNull();
  modules.adopt(['comments']);
  await settle(fixture);
  expect(root.querySelector<HTMLInputElement>('bx-post-comment-settings input')?.checked).toBe(
    true,
  );
});

function button(root: ParentNode, label: string): HTMLButtonElement {
  const result = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    node => node.textContent?.trim() === label,
  );
  if (!result) throw new Error(`Missing button ${label}`);
  return result;
}
function section(root: ParentNode, name: string): HTMLElement {
  const result = [...root.querySelectorAll<HTMLElement>('bx-page-content-section')].find(
    node => node.querySelector('h3')?.textContent?.trim() === name,
  );
  if (!result) throw new Error(`Missing section ${name}`);
  return result;
}
async function type(
  fixture: ComponentFixture<AdminPageEditor>,
  selector: string,
  value: string,
  root = fixture.nativeElement as HTMLElement,
): Promise<void> {
  const field = root.querySelector<HTMLInputElement>(selector);
  if (!field) throw new Error(`Missing field ${selector}`);
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(fixture);
}
async function click(
  fixture: ComponentFixture<AdminPageEditor>,
  label: string,
  root: ParentNode = fixture.nativeElement as HTMLElement,
): Promise<void> {
  button(root, label).click();
  await settle(fixture);
}
async function choose(
  fixture: ComponentFixture<AdminPageEditor>,
  mode: 'existing' | 'copy',
  content = AVAILABLE,
): Promise<void> {
  await click(fixture, mode === 'existing' ? 'Existing content' : 'Copy of a content');
  const picker = fixture.debugElement.query(By.directive(Picker)).componentInstance as Picker;
  expect([picker.open(), picker.mode()]).toEqual([true, mode]);
  picker.chosen.emit(content);
  await settle(fixture);
}
function draft(fixture: ComponentFixture<AdminPageEditor>, name: string): DraftBlocks {
  const host = fixture.debugElement
    .queryAll(By.directive(PageContentSection))
    .find(node => (node.componentInstance as PageContentSection).row().name === name);
  if (!host) throw new Error(`Missing editor ${name}`);
  return host.query(By.directive(DraftBlocks)).componentInstance as DraftBlocks;
}
async function editBlock(
  fixture: ComponentFixture<AdminPageEditor>,
  name: string,
  body: string,
): Promise<void> {
  await click(fixture, 'Edit', section(fixture.nativeElement as HTMLElement, name));
  draft(fixture, name).blocks.set([block(body)]);
  await settle(fixture);
}

it('links a rejected caption to the field in its language', async () => {
  api.get.mockReturnValue(of({ ...PAGE, type: 'post', contents: [summary(SHARED, 0)] }));
  api.save.mockReturnValue(
    throwError(
      () =>
        new ApiError(422, {
          violations: [{ field: 'translations.en.teaserCaption', code: 'invalid' }],
        }),
    ),
  );
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  const selector = '[aria-labelledby="page-image-heading"] input';
  await type(fixture, selector, 'Check this');
  await click(fixture, 'Save');
  const field = root.querySelector<HTMLInputElement>(selector);
  expect(field?.getAttribute('aria-invalid')).toBe('true');
  expect(field?.closest('bx-form-field')?.textContent).toContain('This value is not valid.');
  expect(field?.value).toBe('Check this');
});

it('keeps post text readable without granting library access or editing rights', async () => {
  allowed.set(['page.read', 'content.read']);
  api.get.mockReturnValue(
    of({
      ...PAGE,
      type: 'post',
      teaserMediaId: 'image',
      translations: [{ ...translation('en', 'Coast', 'coast'), teaserCaption: 'At sea' }],
    }),
  );
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  const field = root.querySelector<HTMLInputElement>(
    '[aria-labelledby="page-image-heading"] input',
  );
  expect(field?.value).toBe('At sea');
  expect(field?.disabled).toBe(true);
  expect(readImage).not.toHaveBeenCalled();
  expect(root.textContent).not.toContain('Copy library caption');
});

it('copies a post caption into one language and explicitly clears the other', async () => {
  allowed.update(rows => [...rows, 'media.read']);
  readImage.mockReturnValue(of({ ...pickedImage, caption: { de: 'Küste', en: 'Private note' } }));
  const post: EditorPage = {
    ...PAGE,
    type: 'post',
    teaserMediaId: 'image',
    contents: [summary(SHARED, 0)],
    translations: [
      translation('de', 'Küste', 'kueste'),
      { ...translation('en', 'Coast', 'coast'), teaserCaption: 'At sea' },
    ],
  };
  api.get.mockReturnValue(of(post));
  api.save.mockImplementation((_id, change) => of({ ...post, translations: change.translations }));
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  const selector = '[aria-labelledby="page-image-heading"] input';
  expect(root.querySelector<HTMLInputElement>(selector)?.value).toBe('At sea');
  await type(fixture, selector, '');
  await click(fixture, 'Deutsch');
  expect(root.querySelector<HTMLInputElement>(selector)?.value).toBe('');
  await click(fixture, 'Copy library caption');
  expect(root.querySelector<HTMLInputElement>(selector)?.value).toBe('Küste');
  await click(fixture, 'Save');
  expect(api.save.mock.calls[0]?.[1].translations).toEqual([
    expect.objectContaining({ locale: 'en', teaserCaption: '' }),
    expect.objectContaining({ locale: 'de', teaserCaption: 'Küste' }),
  ]);
});

it('keeps both localized lead captions when only the English post title changes', async () => {
  const post: EditorPage = {
    ...PAGE,
    type: 'post',
    teaserMediaId: 'image',
    contents: [summary(SHARED, 0)],
    translations: [
      { ...translation('de', 'Küste', 'kueste'), teaserCaption: 'Auf See' },
      { ...translation('en', 'Coast', 'coast'), teaserCaption: 'At sea' },
    ],
  };
  api.get.mockReturnValue(of(post));
  api.save.mockImplementation((_id, change) => of({ ...post, translations: change.translations }));
  const fixture = await render();
  await type(fixture, '[data-title] input', 'New coast');
  await click(fixture, 'Save');
  expect(api.save.mock.calls[0]?.[1].translations).toEqual([
    expect.objectContaining({ locale: 'en', title: 'New coast', teaserCaption: 'At sea' }),
    expect.objectContaining({ locale: 'de', title: 'Küste', teaserCaption: 'Auf See' }),
  ]);
});

it('keeps language drafts and automatic/manual address behavior through a successful new-page save', async () => {
  api.save.mockImplementation((_id, change) =>
    of({ ...PAGE, translations: change.translations, contents: [] }),
  );
  const fixture = await render(null);
  jest.mocked(TestBed.inject(Router).navigate).mockImplementation(() => {
    expect(fixture.componentInstance.canLeave()).toBe(true);
    return Promise.resolve(true);
  });
  const root = fixture.nativeElement as HTMLElement;
  expect(api.structure).not.toHaveBeenCalled();
  await type(fixture, '[data-title] input', 'Welcome');
  expect(root.querySelector<HTMLInputElement>('[data-slug] input')?.value).toBe('welcome');
  expect(root.querySelector('.address')?.textContent).toContain('example.invalid/en/welcome');
  await click(fixture, 'Deutsch');
  await type(fixture, '[data-title] input', 'Willkommen');
  await type(fixture, '[data-slug] input', 'sonder-adresse');
  await type(fixture, '[data-title] input', 'Geänderte Überschrift');
  expect(root.querySelector<HTMLInputElement>('[data-slug] input')?.value).toBe('sonder-adresse');
  expect(api.save).not.toHaveBeenCalled();
  await click(fixture, 'Save');
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(api.save.mock.calls[0]?.[1].translations).toEqual([
    expect.objectContaining({
      locale: 'en',
      title: 'Welcome',
      slug: 'welcome',
      slugAutomatic: true,
    }),
    expect.objectContaining({
      locale: 'de',
      title: 'Geänderte Überschrift',
      slug: 'sonder-adresse',
      slugAutomatic: false,
    }),
  ]);
  expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/content/pages', PAGE_ID], {
    replaceUrl: true,
    // the German tab stays open in the editor of the saved page (issue 3053)
    queryParams: { contentLocale: 'de' },
  });
  expect(root.querySelector('.save-status')?.textContent).toContain('No unsaved changes');
  expect(fixture.componentInstance.canLeave()).toBe(true);
  await click(fixture, 'English');
  await type(fixture, '[data-title] input', 'Updated English');
  expect(root.querySelector<HTMLInputElement>('[data-slug] input')?.value).toBe('updated-english');
  await click(fixture, 'Deutsch');
  await type(fixture, '[data-title] input', 'Neue Überschrift');
  expect(root.querySelector<HTMLInputElement>('[data-slug] input')?.value).toBe('sonder-adresse');
});

const BACKUP = 'media.error.storageBusy';
const LIMITED = 'Please try again in 2 minutes, 5 seconds.';
const messages = async (fixture: ComponentFixture<AdminPageEditor>): Promise<string[]> => {
  await settleAlerts(fixture);
  return Array.from(
    (fixture.nativeElement as HTMLElement).querySelectorAll('bx-alert .text'),
    plainText,
  );
};

it.each([
  [
    'a running backup, which the notice of the page names',
    new ApiError(503, { code: 'storage_busy', retryAfter: 60, explanation: BACKUP }),
    [],
  ],
  [
    'a failure without a known cause',
    new ApiError(503, { code: 'storage_busy', retryAfter: 60 }),
    ['The change could not be saved. Please try again.'],
  ],
  ['a rate limit', new ApiError(429, { retryAfter: 125 }), [LIMITED]],
])('keeps the draft and says one thing after %s', async (_, failure, expected) => {
  api.save.mockReturnValueOnce(throwError(() => failure));
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'Draft kept');
  await click(fixture, 'Save');
  expect(await messages(fixture)).toEqual(expected);
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe('Draft kept');
  expect(button(root, 'Save').disabled).toBe(false);
});

it('leaves nothing of a rate limit beside the backup that refuses the next save', async () => {
  api.save
    .mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })))
    .mockImplementationOnce(() => {
      // The interceptor of the administration does this for the real request.
      TestBed.inject(RefusalNotice).show(BACKUP, '/api/admin/pages/' + PAGE_ID);
      return throwError(() => new ApiError(503, { code: 'storage_busy', explanation: BACKUP }));
    });
  const fixture = await render();
  await type(fixture, '[data-title] input', 'Draft kept');
  await click(fixture, 'Save');
  expect(await messages(fixture)).toEqual([LIMITED]);
  await click(fixture, 'Save');
  expect(await messages(fixture)).toEqual([]);
  expect(TestBed.inject(ToastService).toasts()).toHaveLength(1);
  expect(TestBed.inject(ToastService).toasts()[0]?.message).toContain('being backed up');
});

it('retains a pending Save draft after its deadline, releases controls and offers explicit retry and reload', async () => {
  const pending = new Subject<EditorPage>();
  const retry = new Subject<EditorPage>();
  api.save.mockReturnValueOnce(pending).mockReturnValueOnce(retry);
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'Draft title retained after timeout');
  await editBlock(fixture, SHARED.name, 'Draft body retained after timeout');
  const reads = api.content.mock.calls.length;
  const saveButton = button(root, 'Save');

  await click(fixture, 'Save');
  expect(saveButton.disabled).toBe(true);
  expect(api.save).toHaveBeenCalledTimes(1);
  pending.error(new ApiError(0, { code: 'mutation_timeout' }));
  await settle(fixture);

  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    'Draft title retained after timeout',
  );
  expect(section(root, SHARED.name).textContent).toContain('Draft body retained after timeout');
  expect(root.querySelector('.save-status')?.textContent).toContain('Unsaved changes');
  expect(root.querySelector('[data-editor-error]')).toBeNull();
  expect(root.querySelector('bx-admin-save-recovery')?.textContent).toContain(
    'The save outcome is unknown.',
  );
  expect(button(root, 'Save').disabled).toBe(false);
  expect(button(root, 'Retry save').disabled).toBe(false);
  expect(button(root, 'Reload saved details').disabled).toBe(false);
  expect(api.content).toHaveBeenCalledTimes(reads);
  expect(api.save).toHaveBeenCalledTimes(1);

  await click(fixture, 'Retry save');
  expect(api.save).toHaveBeenCalledTimes(2);
  expect(api.save.mock.calls[1]).toEqual(api.save.mock.calls[0]);
  retry.error(new ApiError(0, { code: 'mutation_timeout' }));
  await settle(fixture);
  await click(fixture, 'Reload saved details');
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    PAGE.translations[0]?.title,
  );
  expect(root.querySelector('.save-status')?.textContent).toContain('No unsaved changes');
  expect(root.querySelector('bx-admin-save-recovery')?.textContent?.trim()).toBe('');
  expect(api.save).toHaveBeenCalledTimes(2);
});

it('returns to the Pages view and keeps a trashed editor read-only with folded former addresses', async () => {
  allowed.update(permissions => [...permissions, 'page.delete']);
  api.get.mockReturnValue(
    of({
      ...PAGE,
      trashed: true,
      translations: PAGE.translations.map(row => ({
        ...row,
        formerPaths: row.locale === 'en' ? ['/en/old-services'] : [],
      })),
    }),
  );
  const fixture = await render(PAGE_ID, { from: 'pages', list: 'status=trash&type=page&size=50' });
  await frame();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('.back')?.textContent).toContain('Back to Pages');
  expect(root.querySelector('.back')?.getAttribute('href')).toContain('status=trash');
  expect(root.textContent).toContain('This page is in the trash and cannot be edited.');
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.disabled).toBe(true);
  expect(button(root, 'Restore').disabled).toBe(false);
  expect(button(root, 'Delete permanently').disabled).toBe(false);
  expect(
    [...root.querySelectorAll('.lifecycle-actions bx-button .text')].map(node =>
      node.textContent?.trim(),
    ),
  ).toEqual(['Restore', 'Delete permanently']);
  const history = [...root.querySelectorAll('bx-accordion-item')].find(item =>
    item.textContent?.includes('Former addresses (1)'),
  );
  expect(history?.querySelector<HTMLDetailsElement>('details')?.open).toBe(false);
  expect(history?.textContent).toContain('/en/old-services');
});

it.each([
  ['Move to trash', 'The post “Home” goes offline immediately'],
  ['Delete permanently', 'The post “Home” is permanently deleted'],
] as const)('names the open post in the %s dialog', async (action, message) => {
  allowed.update(permissions => [...permissions, 'page.delete']);
  api.get.mockReturnValue(of({ ...PAGE, type: 'post', trashed: action === 'Delete permanently' }));
  const fixture = await render(PAGE_ID, { from: 'posts' });
  await click(fixture, action);
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('dialog[open]')?.textContent).toContain(message);
});

it.each([
  ['en', 'was restored'],
  ['de', 'wurde in allen Sprachen als Entwurf wiederhergestellt'],
  ['es', 'se ha restaurado'],
  ['fr', 'a été restauré'],
  ['it', 'è stato ripristinato'],
  ['nl', 'is in alle talen als concept hersteld'],
  ['pl', 'został przywrócony'],
] as const)('reports a completed post restore in the editor in %s', async (locale, result) => {
  allowed.update(permissions => [...permissions, 'page.delete']);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: PageAdministrationApi,
        useValue: {
          change: () => of({ id: PAGE_ID, changed: true, reason: null }),
        },
      },
    ],
  });
  api.get
    .mockReturnValueOnce(of({ ...PAGE, type: 'post', trashed: true }))
    .mockReturnValue(of({ ...PAGE, type: 'post' }));
  const fixture = await render(PAGE_ID, { from: 'posts' });
  await useLanguage(locale);
  await settle(fixture);
  await click(fixture, TestBed.inject(TranslocoService).translate('admin.blog.trash.restore'));
  const message = TestBed.inject(ToastService).toasts().at(-1)?.message;
  expect(message).toContain('Home');
  expect(message).toContain(result);
});

it('restores a trashed editor and reloads its draft before editing', async () => {
  allowed.update(permissions => [...permissions, 'page.delete']);
  const change = jest.fn(() => {
    api.get.mockReturnValue(of({ ...PAGE, version: 3 }));
    return of({ id: PAGE_ID, changed: true, reason: null });
  });
  TestBed.configureTestingModule({
    providers: [{ provide: PageAdministrationApi, useValue: { change } }],
  });
  api.get.mockReturnValue(of({ ...PAGE, trashed: true }));
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await click(fixture, 'Restore');
  expect(change).toHaveBeenCalledWith(
    {
      id: PAGE_ID,
      version: PAGE.version,
      publicationRevision: PAGE.publicationRevision,
      title: PAGE.translations[0]?.title,
      home: false,
      hasDescendants: undefined,
    },
    'restore',
    false,
  );
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.disabled).toBe(false);
  expect(root.textContent).not.toContain('This page is in the trash and cannot be edited.');
});

it('loads a requested parent address and stages new, existing and copied contents without a write', async () => {
  const fixture = await render(null, { root: 'nav:main', parentId: 'parent' });
  const root = fixture.nativeElement as HTMLElement;
  expect(api.structure).toHaveBeenCalledWith('nav:main');
  await type(fixture, '[data-title] input', 'Child');
  expect(root.querySelector('.address')?.textContent).toContain('/en/services/child');
  await click(fixture, 'New content');
  const added = section(root, 'Unnamed content');
  expect(document.activeElement).toBe(added.querySelector('bx-input input'));
  await type(fixture, 'bx-input input', 'Local new content', added);
  await choose(fixture, 'existing', SHARED);
  await choose(fixture, 'copy', AVAILABLE);
  expect(root.querySelectorAll('bx-page-content-section')).toHaveLength(3);
  expect(root.querySelector('.save-status')?.textContent).toContain('Unsaved changes');
  expect(api.content.mock.calls.map(([id]) => id)).toEqual([SHARED_ID, AVAILABLE_ID]);
  expect(api.save).not.toHaveBeenCalled();
  expect(api.preview).not.toHaveBeenCalled();
});

it('warns about a shared local edit before submitting the page once with its whole working copy', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await editBlock(fixture, SHARED.name, 'Local shared edit');
  await frame();
  fixture.detectChanges();
  expect(root.querySelector('.save-status')?.textContent).toContain(
    'Saving also changes 1 other page: References.',
  );
  expect(section(root, SHARED.name).querySelector('bx-alert')?.textContent).toContain(
    'You changed this content.',
  );
  expect(api.save).not.toHaveBeenCalled();
  await click(fixture, 'Save');
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(api.save.mock.calls[0]?.[0]).toBe(PAGE_ID);
  expect(api.save.mock.calls[0]?.[1].contents).toEqual([
    expect.objectContaining({
      contentId: SHARED_ID,
      version: 3,
      blocks: [block('Local shared edit')],
    }),
    { contentId: SECOND_ID },
  ]);
});

it('copies a changed shared working copy and never submits a write to the original content', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await editBlock(fixture, SHARED.name, 'Unsaved before copy');
  const source = section(root, SHARED.name);
  await frame();
  fixture.detectChanges();
  await click(fixture, 'Make a copy for this page', source.querySelector('bx-alert') ?? source);
  expect(root.querySelector('.save-status')?.textContent).not.toContain('Saving also changes');
  expect(section(root, 'Shared introduction (copy)').textContent).toContain('Unsaved before copy');
  expect(api.save).not.toHaveBeenCalled();
  await click(fixture, 'Save');
  const payload = api.save.mock.calls[0]?.[1].contents[0];
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(payload).toMatchObject({
    copyOf: SHARED_ID,
    name: 'Shared introduction (copy)',
    blocks: [
      expect.objectContaining({
        id: 'original-block',
        translations: { en: { body: 'Unsaved before copy' } },
      }),
    ],
  });
  expect(payload).not.toHaveProperty('contentId');
  expect(SHARED.blocks[0]?.translations.en?.['body']).toBe('Original shared text');
});

it('keeps all local text after page/content conflicts and reloads only the part requested', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'Local page title');
  await editBlock(fixture, SHARED.name, 'First local text');
  await editBlock(fixture, SECOND.name, 'Second local text');
  api.save.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(409, {
          code: 'version_conflict',
          editor: {
            conflicts: [
              { scope: 'page', currentVersion: 3 },
              { scope: 'content', contentId: SHARED_ID, currentVersion: 4 },
            ],
          },
        }),
    ),
  );
  await click(fixture, 'Save');
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    'Local page title',
  );
  expect(section(root, SHARED.name).textContent).toContain('First local text');
  expect(section(root, SECOND.name).textContent).toContain('Second local text');
  expect(document.activeElement).toBe(root.querySelector('[data-editor-conflict]'));
  api.content.mockReturnValueOnce(
    of({ ...SHARED, version: 4, blocks: [block('Server shared text')] }),
  );
  await click(
    fixture,
    'Load current version',
    section(root, SHARED.name).querySelector('bx-error-state') ?? root,
  );
  expect(section(root, SHARED.name).textContent).toContain('Server shared text');
  expect(section(root, SECOND.name).textContent).toContain('Second local text');
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    'Local page title',
  );
  expect(api.get).toHaveBeenCalledTimes(1);
  api.get.mockReturnValueOnce(
    of({
      ...PAGE,
      version: 3,
      translations: [translation('en', 'Server page title', 'server-page')],
      contents: [summary({ ...SHARED, version: 4 }, 0), summary(SECOND, 1)],
    }),
  );
  await click(
    fixture,
    'Load current version',
    root.querySelector('[data-editor-conflict]') ?? root,
  );
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    'Server page title',
  );
  expect(section(root, SHARED.name).textContent).toContain('Server shared text');
  expect(section(root, SECOND.name).textContent).toContain('Second local text');
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(api.save).toHaveBeenCalledTimes(1);
  api.save.mockReturnValueOnce(
    of({
      ...PAGE,
      version: 4,
      translations: [translation('en', 'Server page title', 'server-page')],
      contents: [summary({ ...SHARED, version: 4 }, 0), summary({ ...SECOND, version: 4 }, 1)],
    }),
  );
  await click(fixture, 'Save');
  expect(api.save.mock.calls[1]?.[1]).toMatchObject({
    version: 3,
    contents: [
      { contentId: SHARED_ID },
      { contentId: SECOND_ID, version: SECOND.version, blocks: [block('Second local text')] },
    ],
  });
});

it('adopts the server content order without a discard prompt and flags a retained dirty content with a newer version', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'Local page title');
  await editBlock(fixture, SHARED.name, 'Retained local shared body');
  api.save.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(409, {
          code: 'version_conflict',
          editor: { conflicts: [{ scope: 'page', currentVersion: 3 }] },
        }),
    ),
  );
  await click(fixture, 'Save');
  api.get.mockReturnValueOnce(
    of({
      ...PAGE,
      version: 3,
      translations: [translation('en', 'Server ordered page', 'server-ordered')],
      contents: [summary(AVAILABLE, 0), summary({ ...SHARED, version: 4 }, 1)],
    }),
  );
  await click(
    fixture,
    'Load current version',
    root.querySelector('[data-editor-conflict]') ?? root,
  );
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(root.querySelector('[data-editor-conflict]')).toBeNull();
  expect(
    [...root.querySelectorAll('bx-page-content-section h3')].map(node => node.textContent?.trim()),
  ).toEqual([AVAILABLE.name, SHARED.name]);
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    'Server ordered page',
  );
  const retained = section(root, SHARED.name);
  expect(retained.textContent).toContain('Retained local shared body');
  expect(retained.querySelector('.conflict')?.textContent).toContain('Nothing was saved.');
  expect(
    retained.querySelector('bx-error-state [role=heading][aria-level="4"]')?.textContent,
  ).toContain('Someone else changed');
  expect(section(root, AVAILABLE.name).querySelector('bx-block-editor')).toBeNull();
  expect(root.querySelector('.save-status')?.textContent).toContain('Unsaved changes');
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(api.save).toHaveBeenCalledTimes(1);
});

it('confirms before dropping local new content on page reload, preserves everything on cancel and retains compatible block drafts on confirm', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'Local title retained on cancel');
  await editBlock(fixture, SHARED.name, 'Retained compatible shared body');
  await click(fixture, 'New content');
  await type(fixture, 'bx-input input', 'Local new content', section(root, 'Unnamed content'));
  draft(fixture, 'Local new content').blocks.set([block('Local new body')]);
  await settle(fixture);
  api.save.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(409, {
          code: 'version_conflict',
          editor: { conflicts: [{ scope: 'page', currentVersion: 3 }] },
        }),
    ),
  );
  await click(fixture, 'Save');
  const current: EditorPage = {
    ...PAGE,
    version: 3,
    translations: [translation('en', 'Server list page', 'server-list')],
    contents: [summary(AVAILABLE, 0), summary(SHARED, 1)],
  };
  api.get.mockReturnValue(of(current));
  await click(
    fixture,
    'Load current version',
    root.querySelector('[data-editor-conflict]') ?? root,
  );
  const confirmation = root.querySelector('dialog[open]');
  expect(confirmation?.textContent).toContain('Discard unsaved changes?');
  expect(root.querySelector('.save-bar button')?.getAttribute('aria-busy')).toBe('true');
  root.querySelector<HTMLButtonElement>('.save-bar button')?.click();
  await settle(fixture);
  expect(api.save).toHaveBeenCalledTimes(1);
  await click(fixture, 'Cancel', confirmation ?? root);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    'Local title retained on cancel',
  );
  expect(
    [...root.querySelectorAll('bx-page-content-section h3')].map(node => node.textContent?.trim()),
  ).toEqual([SHARED.name, SECOND.name, 'Local new content']);
  expect(section(root, SHARED.name).textContent).toContain('Retained compatible shared body');
  expect(section(root, 'Local new content').textContent).toContain('Local new body');
  expect(root.querySelector('[data-editor-conflict]')?.textContent).toContain('Nothing was saved.');
  expect(root.querySelector('.save-bar button')?.getAttribute('aria-busy')).toBeNull();
  expect(api.save).toHaveBeenCalledTimes(1);
  await click(
    fixture,
    'Load current version',
    root.querySelector('[data-editor-conflict]') ?? root,
  );
  await click(fixture, 'Discard changes', root.querySelector('dialog[open]') ?? root);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(root.querySelector('[data-editor-conflict]')).toBeNull();
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    'Server list page',
  );
  expect(
    [...root.querySelectorAll('bx-page-content-section h3')].map(node => node.textContent?.trim()),
  ).toEqual([AVAILABLE.name, SHARED.name]);
  expect(section(root, SHARED.name).textContent).toContain('Retained compatible shared body');
  expect(section(root, SHARED.name).querySelector('.conflict')).toBeNull();
  expect(root.querySelector('.save-status')?.textContent).toContain('Unsaved changes');
  expect(api.get).toHaveBeenCalledTimes(3);
  expect(api.save).toHaveBeenCalledTimes(1);
  api.save.mockReturnValueOnce(
    of({
      ...current,
      version: 4,
      contents: [summary(AVAILABLE, 0), summary({ ...SHARED, version: 4 }, 1)],
    }),
  );
  await click(fixture, 'Save');
  expect(api.save.mock.calls[1]?.[1]).toMatchObject({
    version: 3,
    contents: [
      { contentId: AVAILABLE_ID },
      {
        contentId: SHARED_ID,
        version: SHARED.version,
        blocks: [block('Retained compatible shared body')],
      },
    ],
  });
});

it('opens and focuses an unnamed closed section during local save validation without calling the API', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await click(fixture, 'New content');
  await click(fixture, 'Close', section(root, 'Unnamed content'));
  expect(section(root, 'Unnamed content').querySelector('bx-input')).toBeNull();
  await click(fixture, 'Save');
  const added = section(root, 'Unnamed content');
  expect(added.textContent).toContain('Give the content a name.');
  expect(document.activeElement).toBe(added.querySelector('bx-input input'));
  expect(api.save).not.toHaveBeenCalled();
});

it.each(['published', 'scheduled'] as const)(
  'focuses an empty %s title on another tab without saving',
  async state => {
    api.get.mockReturnValueOnce(
      of({
        ...PAGE,
        translations: [
          translation('en', 'References', 'references'),
          translation('de', 'Referenzen', 'referenzen'),
        ],
        languages: [language('en'), language('de', state)],
      }),
    );
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    await click(fixture, 'Deutsch');
    await type(fixture, '[data-title] input', '');
    expect(root.textContent).not.toContain('Deutsch is not started');
    await click(fixture, 'English');
    await click(fixture, state === 'published' ? 'Save as draft' : 'Save');
    expect(api.save).not.toHaveBeenCalled();
    expect(root.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim()).toBe(
      'Deutsch',
    );
    expect(root.querySelector('[data-title]')?.textContent).toContain(
      'Deutsch is published or scheduled. Enter a title.',
    );
    expect(document.activeElement).toBe(root.querySelector('[data-title] input'));
  },
);

it('explains how to remove a published or scheduled language and preserves edits', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'Keep my changes');
  api.save.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(422, {
          violations: [{ field: 'translations', code: 'language_in_use' }],
        }),
    ),
  );
  await click(fixture, 'Save');
  expect(root.querySelector('[data-editor-error]')?.textContent).toContain(
    'To remove a published or scheduled language, save first, then choose “Unpublish” or “Cancel schedule” under Language status.',
  );
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe('Keep my changes');
  expect(root.querySelector('.save-status')?.textContent).toContain('Unsaved changes');
});

it('names the missing parent language and keeps the unsaved page when saving is refused', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'English retained draft');
  api.save.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(422, {
          violations: [{ field: 'translations.de.slug', code: 'parent_language' }],
        }),
    ),
  );
  await click(fixture, 'Save');
  expect(root.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim()).toBe('Deutsch');
  expect(root.querySelector('[data-slug]')?.textContent).toContain(
    'The parent group needs an address in Deutsch before this page can use that language.',
  );
  expect(document.activeElement).toBe(root.querySelector('[data-slug] input'));
  await click(fixture, 'English');
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    'English retained draft',
  );
  expect(root.querySelector('.save-status')?.textContent).toContain('Unsaved changes');
  expect(api.save).toHaveBeenCalledTimes(1);
});

it('returns focus to Preview page after an asynchronous preview closes', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  const response = new Subject<{ contents: never[] }>();
  api.preview.mockReturnValueOnce(response);
  const opener = button(root, 'Preview page');
  opener.focus();
  opener.click();
  await settle(fixture);
  expect(opener.disabled).toBe(true);
  // Native browsers blur a disabled asynchronous opener before showModal captures the active element.
  document.body.setAttribute('tabindex', '-1');
  document.body.focus();
  response.next({ contents: [] });
  response.complete();
  await settle(fixture);
  expect(opener.disabled).toBe(false);
  const dialog = root.querySelector<HTMLDialogElement>('dialog[open]');
  if (!dialog) throw new Error('Missing page preview');
  dialog.close();
  await settle(fixture);
  expect(document.activeElement).toBe(opener);
  document.body.removeAttribute('tabindex');
});

it('surfaces invalid language fields and content references while retaining local drafts', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'English local draft');
  api.save.mockReturnValueOnce(
    throwError(
      () => new ApiError(422, { violations: [{ field: 'translations.de.slug', code: 'invalid' }] }),
    ),
  );
  await click(fixture, 'Save');
  expect(root.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim()).toBe('Deutsch');
  expect(root.querySelector('[data-slug]')?.textContent).toContain(
    'Use lowercase letters, digits and single hyphens.',
  );
  expect(document.activeElement).toBe(root.querySelector('[data-slug] input'));
  await click(fixture, 'English');
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    'English local draft',
  );
  await editBlock(fixture, SHARED.name, 'Local content draft before rejected reference');
  await click(fixture, 'Close', section(root, SHARED.name));
  expect(section(root, SHARED.name).querySelector('bx-input')).toBeNull();
  api.save.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(422, { violations: [{ field: 'contents.0.contentId', code: 'unavailable' }] }),
    ),
  );
  await click(fixture, 'Save');
  const rejected = section(root, SHARED.name);
  expect(rejected.querySelector('bx-input input')).not.toBeNull();
  expect(rejected.querySelector('bx-form-field .error')?.textContent?.trim()).toBe(
    'This value is not valid.',
  );
  expect(root.querySelector('[data-editor-error] .text')?.textContent?.trim()).toBe(
    'This value is not valid.',
  );
  expect(rejected.textContent).toContain('Local content draft before rejected reference');
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    'English local draft',
  );
  expect(root.querySelector('.save-status')?.textContent).toContain('Unsaved changes');
  expect(api.save).toHaveBeenCalledTimes(2);
  api.save.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(422, {
          violations: [{ field: 'translations.de.metaDescription', code: 'too_long' }],
        }),
    ),
  );
  await click(fixture, 'Save');
  expect(root.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim()).toBe('Deutsch');
  const seo = root.querySelector<HTMLDetailsElement>('bx-accordion-item details');
  expect(seo?.open).toBe(true);
  expect(root.querySelector('.seo-fields')?.textContent).toContain('This value is not valid.');
  expect(document.activeElement).toBe(root.querySelector('.seo-fields textarea'));
  expect(api.save).toHaveBeenCalledTimes(3);
});

it('uses the shared published-address confirmation, retains local drafts on cancel and retries one captured save on confirm', async () => {
  const published: EditorPage = {
    ...PAGE,
    translations: [
      translation('en', 'References', 'references'),
      translation('de', 'Referenzen', 'referenzen'),
    ],
    languages: [language('en', 'published'), language('de', 'draft')],
  };
  api.get.mockReturnValueOnce(of(published));
  api.save.mockImplementation((_id, change) =>
    change.confirmPaths === true
      ? of({
          ...published,
          version: 3,
          translations: change.translations,
          contents: [summary({ ...SHARED, version: 4 }, 0), summary(SECOND, 1)],
        })
      : throwError(
          () =>
            new ApiError(409, {
              code: 'paths_change',
              editor: {
                conflicts: [],
                paths: [
                  { locale: 'en', from: '/en/references', to: '/en/renamed-references' },
                  { locale: 'de', from: '/de/referenzen', to: null },
                ],
              },
            }),
        ),
  );
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'Renamed references');
  await editBlock(fixture, SHARED.name, 'Local body while confirming addresses');
  await click(fixture, 'Deutsch');
  await type(fixture, '[data-title] input', '');
  await click(fixture, 'English');
  await click(fixture, 'Save as draft');
  let dialog = root.querySelector('bx-page-path-confirmation dialog[open]');
  expect(dialog?.textContent).toContain('Change published URLs?');
  expect([...(dialog?.querySelectorAll('code') ?? [])].map(node => node.textContent)).toEqual([
    '/en/references',
    '/en/renamed-references',
    '/de/referenzen',
  ]);
  expect(dialog?.textContent).toContain('No longer available');
  expect(root.querySelectorAll('dialog[open]')).toHaveLength(1);
  expect(api.save).toHaveBeenCalledTimes(1);
  const refused = api.save.mock.calls[0]?.[1];
  expect(refused).toMatchObject({
    version: published.version,
    confirmPaths: false,
    translations: [{ locale: 'en', title: 'Renamed references', slug: 'renamed-references' }],
  });
  expect(refused).not.toHaveProperty('categoryIds');
  expect(refused).not.toHaveProperty('tagIds');
  expect(refused).not.toHaveProperty('newTags');
  await click(fixture, 'Cancel', dialog ?? root);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(root.querySelector('[data-editor-error]')).toBeNull();
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
    'Renamed references',
  );
  expect(section(root, SHARED.name).textContent).toContain('Local body while confirming addresses');
  expect(root.querySelector('.save-status')?.textContent).toContain('Unsaved changes');
  await click(fixture, 'Save as draft');
  dialog = root.querySelector('bx-page-path-confirmation dialog[open]');
  expect(dialog?.textContent).toContain('/de/referenzen');
  expect(api.save).toHaveBeenCalledTimes(2);
  expect(api.save.mock.calls[1]?.[1]).toEqual(refused);
  await click(fixture, 'Confirm', dialog ?? root);
  expect(api.save).toHaveBeenCalledTimes(3);
  expect(api.save.mock.calls[2]).toEqual([PAGE_ID, { ...refused, confirmPaths: true }, 'en']);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(root.querySelector('.save-status')?.textContent).toContain('No unsaved changes');
  expect(api.save.mock.calls[2]?.[1].contents[0]).toMatchObject({
    contentId: SHARED_ID,
    blocks: [block('Local body while confirming addresses')],
  });
});

it('prevents writes while page-read-only and permits only reference attachment without content.write', async () => {
  allowed.set(['page.read', 'content.read']);
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.disabled).toBe(true);
  expect(root.querySelector('.save-bar bx-button')).toBeNull();
  expect(root.querySelector('.add-content')).toBeNull();
  const picker = fixture.debugElement.query(By.directive(Picker)).componentInstance as Picker;
  picker.chosen.emit(AVAILABLE);
  await settle(fixture);
  expect(api.content).not.toHaveBeenCalled();
  expect(api.save).not.toHaveBeenCalled();
  allowed.set(['page.read', 'page.write', 'content.read']);
  await settle(fixture);
  expect(
    [...root.querySelectorAll('button')].some(node => node.textContent?.trim() === 'New content'),
  ).toBe(false);
  expect(
    [...root.querySelectorAll('button')].some(
      node => node.textContent?.trim() === 'Copy of a content',
    ),
  ).toBe(false);
  await choose(fixture, 'existing');
  expect(
    section(root, AVAILABLE.name).querySelector<HTMLInputElement>('bx-input input')?.disabled,
  ).toBe(true);
  await click(fixture, 'Save');
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(api.save.mock.calls[0]?.[1].contents).toEqual([
    { contentId: SHARED_ID },
    { contentId: SECOND_ID },
    { contentId: AVAILABLE_ID },
  ]);
});

it('starts a post with one open text section, validates its visible name and preserves a deselected default category', async () => {
  const category: AdminBlogTerm = {
    id: 'default-category',
    kind: 'category',
    parentId: null,
    sortOrder: 0,
    depth: 0,
    translations: [{ locale: 'en', name: 'General', slug: 'general' }],
    postCount: 0,
    childCount: 0,
    isDefault: true,
    paths: { en: '/en/categories/general' },
    missingAncestors: {},
  };
  categoryItems = [category];
  api.save.mockImplementation((_id, change) => {
    const content = change.contents[0];
    if (!content || !('new' in content)) throw new Error('Expected the new post content');
    const savedContent = { ...AVAILABLE, name: content.new.name, blocks: content.new.blocks };
    api.content.mockReturnValueOnce(of(savedContent));
    return of({
      ...PAGE,
      type: 'post',
      translations: change.translations,
      contents: [summary(savedContent, 0)],
      categoryIds: change.categoryIds ?? [],
      tagIds: change.tagIds ?? [],
    });
  });
  const fixture = await render(null, { type: 'post' });
  const root = fixture.nativeElement as HTMLElement;
  const post = section(root, 'Unnamed content');
  const editor = fixture.debugElement.query(By.directive(DraftBlocks))
    .componentInstance as DraftBlocks;
  expect(root.querySelectorAll('bx-page-content-section')).toHaveLength(1);
  expect(post.querySelector('.controls')).toBeNull();
  expect(root.querySelector('.add-content')).toBeNull();
  expect(editor.blocks().map(block => block.type)).toEqual(['text']);
  expect(post.querySelector('bx-input input')).not.toBeNull();
  const categories = fixture.debugElement.query(By.directive(BlogCategoryChoices))
    .componentInstance as BlogCategoryChoices;
  expect(categories.selected()).toEqual([category.id]);
  await type(fixture, '[data-title] input', 'New post');
  const initial = editor.blocks()[0];
  if (!initial) throw new Error('Missing initial text block');
  editor.blocks.set([
    { ...initial, translations: { en: { body: 'Post body staged before save' } } },
  ]);
  categories.changed.emit({ id: category.id, checked: false });
  await settle(fixture);
  expect(post.textContent).toContain('Post body staged before save');
  expect(api.save).not.toHaveBeenCalled();
  await click(fixture, 'Save');
  expect(api.save).not.toHaveBeenCalled();
  expect(post.textContent).toContain('Give the content a name.');
  expect(document.activeElement).toBe(post.querySelector('bx-input input'));
  await type(fixture, 'bx-input input', 'Post draft content', post);
  await click(fixture, 'Save');
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(api.save.mock.calls[0]?.[1]).toMatchObject({
    type: 'post',
    categoryIds: [],
    contents: [
      {
        new: {
          name: 'Post draft content',
          blocks: [
            expect.objectContaining({
              type: 'text',
              translations: { en: { body: 'Post body staged before save' } },
            }),
          ],
        },
      },
    ],
  });
  expect(root.textContent).toContain('Post body staged before save');
  const tags = fixture.debugElement.query(By.directive(BlogTagInput))
    .componentInstance as BlogTagInput;
  tags.retry.emit();
  await settle(fixture);
  expect(categories.selected()).toEqual([]);
  expect(taxonomies.mock.calls.map(([kind]) => kind)).toEqual([
    'categories',
    'tags',
    'categories',
    'tags',
  ]);
});

it.each(['cancelled', 'partly published'] as const)(
  'saves once before publication and retains the saved draft when publication is %s',
  async outcome => {
    const published = {
      ...PAGE,
      languages: [language('en', 'published'), language('de', 'published')],
    };
    api.get.mockReturnValueOnce(of(published));
    const response = new Subject<EditorPage>();
    api.save.mockReturnValueOnce(response);
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    const strip = fixture.debugElement.query(By.directive(PublicationStrip))
      .componentInstance as PublicationStrip;
    await type(fixture, '[data-title] input', 'Saved before publishing');
    const action = button(root, 'Save and publish');
    // The public action is guarded even if a synthetic click bypasses the native disabled button.
    expect(action.disabled).toBe(true);
    action.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle(fixture);
    expect(api.save).not.toHaveBeenCalled();
    expect(publishPending).not.toHaveBeenCalled();
    allowed.update(permissions => [...permissions, 'page.publish']);
    await settle(fixture);
    expect(action.disabled).toBe(false);
    const saved: EditorPage = {
      ...published,
      version: 9,
      translations: [
        translation('en', 'Saved before publishing', 'saved-before-publishing'),
        published.translations[1] ?? translation('de', 'Start', 'start'),
      ],
      contents: [summary({ ...SHARED, version: 4 }, 0), summary(SECOND, 1)],
      languages: [language('en', 'published', true), language('de', 'published', true)],
    };
    const states =
      outcome === 'cancelled'
        ? saved.languages
        : [language('en', 'published'), language('de', 'published', true)];
    publishPending.mockImplementation(received => {
      expect(received).toEqual(saved.languages);
      expect(strip.pageVersion()).toBe(9);
      expect(strip.pageContents()).toEqual(saved.contents);
      expect(strip.initialStates()).toEqual(saved.languages);
      return Promise.resolve({
        published: outcome === 'cancelled' ? [] : ['en'],
        failed: outcome === 'cancelled' ? [] : [{ locale: 'de', reason: 'failed' }],
        states,
      });
    });
    action.focus();
    action.click();
    fixture.detectChanges();
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(publishPending).not.toHaveBeenCalled();
    expect(strip.pageVersion()).toBe(published.version);
    response.next(saved);
    response.complete();
    // The parent's afterNextRender handoff must see the child's current saved inputs.
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    fixture.detectChanges();
    await settle(fixture);
    expect(publishPending).toHaveBeenCalledTimes(1);
    expect(publishPending).toHaveBeenCalledWith(saved.languages, action);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe(
      'Saved before publishing',
    );
    expect(root.querySelector('.save-status')?.textContent).toContain('No unsaved changes');
    expect(fixture.componentInstance.canLeave()).toBe(true);
    if (outcome === 'cancelled') {
      expect(root.querySelector('[data-publication-error]')).toBeNull();
      expect(
        TestBed.inject(ToastService)
          .toasts()
          .map(toast => toast.message),
      ).toContain('Saved as draft. The website still shows the published version.');
    } else {
      expect(root.querySelector('[data-publication-error]')?.textContent).toContain(
        'Saved as draft, but not published: Deutsch.',
      );
      expect(
        TestBed.inject(ToastService)
          .toasts()
          .map(toast => toast.message),
      ).toContain('Saved and published: English. The website shows the new version.');
    }
  },
);

describe('with the real language strip', () => {
  const states = [language('en', 'published', true), language('de', 'published', true)];
  const check = {
    references: [],
    releasableBy: [],
    limit: 200,
    truncated: false,
    pageVersion: PAGE.version,
    contentVersions: PAGE.contents.map(({ contentId, version }) => ({ contentId, version })),
    checkRevisions: { en: 'a'.repeat(64), de: 'b'.repeat(64) },
  };
  const publication = { list: jest.fn(), publicationCheck: jest.fn(), change: jest.fn() };
  const said = async (fixture: ComponentFixture<AdminPageEditor>): Promise<string[]> => [
    ...(await messages(fixture)),
    ...Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.strip > .note[role]'),
      plainText,
    ),
    ...TestBed.inject(ToastService)
      .toasts()
      .map(toast => toast.message),
  ];
  const limited = (): Observable<never> => throwError(() => new ApiError(429, { retryAfter: 125 }));
  const backup = (): Observable<never> =>
    throwError(() => new ApiError(503, { code: 'storage_busy' }));
  /** What the interceptor of the administration does with the answer to a change. */
  const noticed = (): Observable<never> => {
    TestBed.inject(RefusalNotice).show(BACKUP, '/api/admin/pages/' + PAGE_ID + '/languages/en');
    return throwError(() => new ApiError(503, { code: 'storage_busy', explanation: BACKUP }));
  };
  const WAIT = 'Too many requests. Please try again in 2 minutes, 5 seconds.';
  const BUSY =
    'The site is being backed up, so nothing can be saved right now. Your input stays here; try again in a few minutes.';

  beforeEach(() => {
    allowed.update(permissions => [...permissions, 'page.publish']);
    publication.publicationCheck.mockReset().mockReturnValue(of(check));
    publication.change.mockReset().mockReturnValue(of({ languages: states }));
    TestBed.configureTestingModule({
      providers: [
        { provide: PagePublicationApi, useValue: publication },
        { provide: ContentPublicationApi, useValue: {} },
        { provide: ContentLanguagesApi, useValue: {} },
      ],
    });
  });

  it.each(
    (['page', 'post'] as const).flatMap(kind => [
      [kind, 'a limited check', 'publicationCheck', limited, WAIT] as const,
      [kind, 'a limited publication', 'change', limited, WAIT] as const,
      [kind, 'a backup at the check', 'publicationCheck', backup, BUSY] as const,
      [kind, 'a backup at the publication', 'change', noticed, BUSY] as const,
    ]),
  )('says once why a saved %s was not published: %s', async (kind, _, step, refused, reason) => {
    const page: EditorPage = { ...PAGE, type: kind, languages: states };
    api.get.mockReturnValue(of(page));
    api.save.mockReturnValue(of(page));
    publication[step].mockImplementation(refused);
    const fixture = await render(PAGE_ID, {}, true);
    await type(fixture, '[data-title] input', 'Saved before publishing');
    const before = await said(fixture);
    await click(fixture, 'Save and publish');
    await settle(fixture);
    expect((await said(fixture)).filter(text => !before.includes(text))).toEqual([
      'Saved as draft, but not published: English, Deutsch. The website still shows the previous version. ' +
        reason,
    ]);
  });

  it('takes a failed publication away before the next save, also when a backup refuses that one', async () => {
    const page: EditorPage = { ...PAGE, languages: states };
    api.get.mockReturnValue(of(page));
    api.save.mockReturnValueOnce(of(page)).mockImplementationOnce(noticed);
    publication.publicationCheck.mockImplementation(limited);
    const fixture = await render(PAGE_ID, {}, true);
    await type(fixture, '[data-title] input', 'Saved before publishing');
    const before = await said(fixture);
    await click(fixture, 'Save and publish');
    await settle(fixture);
    expect((await said(fixture)).filter(text => !before.includes(text))).toHaveLength(1);
    await click(fixture, 'Save and publish');
    await settle(fixture);
    expect(api.save).toHaveBeenCalledTimes(2);
    expect((await said(fixture)).filter(text => !before.includes(text))).toEqual([BUSY]);
  });

  it('takes the notice of a backup away when the check of the form stops the next save', async () => {
    const page: EditorPage = { ...PAGE, languages: states };
    api.get.mockReturnValue(of(page));
    api.save.mockImplementationOnce(noticed);
    const fixture = await render(PAGE_ID, {}, true);
    await type(fixture, '[data-title] input', 'Draft kept');
    await click(fixture, 'Save as draft');
    expect(TestBed.inject(ToastService).toasts()).toHaveLength(1);
    await type(fixture, '[data-title] input', '');
    await click(fixture, 'Save as draft');
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
    expect(
      find(fixture.nativeElement as HTMLElement, '[data-title] input').getAttribute('aria-invalid'),
    ).toBe('true');
  });

  it('leaves a limit to the open confirmation and says it on the page once that is closed', async () => {
    const page: EditorPage = { ...PAGE, languages: states };
    api.get.mockReturnValue(of(page));
    api.save.mockReturnValue(of(page));
    publication.publicationCheck.mockReturnValue(
      of({ ...check, sharedContents: [{ contentId: SHARED_ID, name: SHARED.name, pages: [] }] }),
    );
    publication.change.mockImplementation(limited);
    const fixture = await render(PAGE_ID, {}, true);
    const root = fixture.nativeElement as HTMLElement;
    await type(fixture, '[data-title] input', 'Saved before publishing');
    await click(fixture, 'Save and publish');
    await settle(fixture);
    const dialog = find(root, 'bx-publish-dialog dialog[open]');
    const before = await said(fixture);
    await click(fixture, 'Publish', dialog);
    expect((await said(fixture)).filter(text => !before.includes(text))).toEqual([LIMITED]);
    await click(fixture, 'Cancel', dialog);
    await settle(fixture);
    expect(
      (await said(fixture)).filter(text => !before.includes(text) && text !== LIMITED),
    ).toEqual([
      'Saved as draft, but not published: English, Deutsch. The website still shows the previous version. ' +
        WAIT,
    ]);
    expect(root.querySelector('dialog[open] bx-rate-limit-notice')).toBeNull();
  });

  it('says a limit in the strip alone when one language is published', async () => {
    const page: EditorPage = { ...PAGE, languages: states };
    api.get.mockReturnValue(of(page));
    publication.publicationCheck.mockImplementation(limited);
    const fixture = await render(PAGE_ID, {}, true);
    const root = fixture.nativeElement as HTMLElement;
    root.querySelectorAll<HTMLButtonElement>('bx-language-strip .actions button')[1]?.click();
    await settle(fixture);
    expect(publication.publicationCheck).toHaveBeenCalledTimes(1);
    expect(await said(fixture)).toEqual([WAIT]);
  });
});

it('names direct publication and withdrawal without claiming that a draft was saved', async () => {
  const fixture = await render();
  const strip = fixture.debugElement.query(By.directive(PublicationStrip))
    .componentInstance as PublicationStrip;
  strip.published.emit(['en']);
  strip.withdrawn.emit(['de']);
  expect(
    TestBed.inject(ToastService)
      .toasts()
      .map(toast => toast.message),
  ).toEqual(['Published: English.', 'Unpublished: Deutsch.']);
  expect(api.save).not.toHaveBeenCalled();
});

it.each([
  [null, '2031-03-04T10:00:00+00:00'],
  ['2031-03-10T10:00:00+00:00', '2031-03-04T10:00:00+00:00'],
  ['2031-03-10T10:00:00+00:00', null],
])(
  'adopts a server date change from %s to %s without sending it back',
  async (before, publishedAt) => {
    const post: EditorPage = { ...PAGE, type: 'post', contents: [summary(SHARED, 0)] };
    api.get.mockReturnValueOnce(of({ ...post, publishedAt: before }));
    const fixture = await render();
    api.get.mockReturnValueOnce(
      of({ ...post, publishedAt, languages: [language('en', 'published')] }),
    );
    const strip = fixture.debugElement.query(By.directive(PublicationStrip))
      .componentInstance as PublicationStrip;
    strip.changed.emit();
    await settle(fixture);
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('.save-status')?.textContent,
    ).toContain('No unsaved changes');
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      '[data-publication-time] input',
    );
    expect(input?.value ? new Date(input.value).toISOString() : input?.value).toBe(
      publishedAt ? new Date(publishedAt).toISOString() : '',
    );
    await type(fixture, '[data-title] input', 'Updated post');
    await click(fixture, 'Save as draft');
    expect(api.save.mock.calls[0]?.[1]).not.toHaveProperty('publishedAt');
  },
);

it.each(['', '2031-03-07T12:23', '2031-03-07T12:23:45'])(
  'preserves a local date edit %s across publication',
  async value => {
    allowed.update(actions => [...actions, 'page.publish']);
    const post: EditorPage = {
      ...PAGE,
      type: 'post',
      publishedAt: '2031-03-10T10:00:00Z',
      contents: [summary(SHARED, 0)],
    };
    api.get.mockReturnValueOnce(of(post));
    const fixture = await render();
    await type(fixture, '[data-publication-time] input', value);
    api.get.mockReturnValueOnce(
      of({
        ...post,
        publishedAt: '2031-03-04T10:00:00Z',
        languages: [language('en', 'published')],
      }),
    );
    const strip = fixture.debugElement.query(By.directive(PublicationStrip))
      .componentInstance as PublicationStrip;
    strip.changed.emit();
    await settle(fixture);
    await click(fixture, 'Save as draft');
    expect(api.save.mock.calls[0]?.[1]).toHaveProperty(
      'publishedAt',
      value ? new Date(value).toISOString().replace('.000Z', 'Z') : null,
    );
  },
);

it('refreshes publication metadata without replacing a local draft typed while the read is pending', async () => {
  const published = {
    ...PAGE,
    languages: [language('en', 'published'), language('de', 'published')],
  };
  api.get.mockReturnValueOnce(of(published));
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('[data-website-status]')?.textContent).toContain('Website up to date');
  await editBlock(fixture, SHARED.name, 'New local block draft');
  expect(root.querySelector('[data-website-status]')?.textContent).toContain('Unsaved changes');
  const refresh = new Subject<EditorPage>();
  api.get.mockReturnValueOnce(refresh);
  const strip = fixture.debugElement.query(By.directive(PublicationStrip))
    .componentInstance as PublicationStrip;
  strip.changed.emit();
  const title = root.querySelector<HTMLInputElement>('[data-title] input');
  if (!title) throw new Error('Missing title');
  title.value = 'Typed during publication refresh';
  title.dispatchEvent(new Event('input', { bubbles: true }));
  fixture.detectChanges();
  refresh.next({
    ...published,
    version: 99,
    translations: [translation('en', 'Server title must not replace the draft', 'server-title')],
    languages: [language('en', 'published', true), language('de', 'published')],
    contents: [
      summary(
        {
          ...SHARED,
          name: 'Server name',
          version: 40,
          languages: [{ locale: 'en', state: 'published', unpublishedChanges: true }],
        },
        0,
      ),
    ],
  });
  refresh.complete();
  await settle(fixture);
  expect(title.value).toBe('Typed during publication refresh');
  expect(draft(fixture, SHARED.name).blocks()).toEqual([block('New local block draft')]);
  expect(root.querySelectorAll('bx-page-content-section')).toHaveLength(2);
  expect(section(root, SHARED.name).textContent).toContain('Unpublished changes');
  expect(strip.pageVersion()).toBe(published.version);
  expect(strip.pageContents()).toEqual(published.contents);
  expect(strip.initialStates()).toEqual([
    language('en', 'published', true),
    language('de', 'published'),
  ]);
  expect(root.querySelector('.save-status')?.textContent).toContain('Unsaved changes');
  expect(api.save).not.toHaveBeenCalled();
  expect(button(root, 'Save as draft').disabled).toBe(false);
});

it('says one thing about a limited restore and nothing more once it has worked', async () => {
  allowed.update(actions => [...actions, 'content.delete']);
  api.get.mockReturnValue(of({ ...PAGE, contents: [{ ...summary(SHARED, 0), trashed: true }] }));
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  const before = await messages(fixture);
  jest
    .mocked(TestBed.inject(ContentAdministrationApi).change)
    .mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));
  await click(fixture, 'Restore content', section(root, SHARED.name));
  expect((await messages(fixture)).filter(message => !before.includes(message))).toEqual([LIMITED]);
  await click(fixture, 'Restore content', section(root, SHARED.name));
  expect(await messages(fixture)).not.toContain(LIMITED);
});

it('restores a closed trashed content independently and retains the page title and another content draft', async () => {
  allowed.update(actions => [...actions, 'content.delete']);
  api.get.mockReturnValue(
    of({ ...PAGE, contents: [{ ...summary(SHARED, 0), trashed: true }, summary(SECOND, 1)] }),
  );
  api.content.mockImplementation(id => of(id === SHARED_ID ? { ...SHARED, version: 4 } : SECOND));
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  const trashed = section(root, SHARED.name);
  expect(trashed.querySelector('bx-content-body')).toBeNull();
  expect(trashed.textContent).toContain('This content is in the trash');
  await type(fixture, '[data-title] input', 'Local title');
  await editBlock(fixture, SECOND.name, 'Retained draft');
  await click(fixture, 'Restore content', trashed);
  expect(TestBed.inject(ContentAdministrationApi).change).toHaveBeenCalledWith(
    { id: SHARED_ID, version: 3 },
    'restore',
  );
  expect(section(root, SHARED.name).textContent).not.toContain('This content is in the trash');
  expect(document.activeElement).toBe(
    section(root, SHARED.name).querySelector('[data-focus="heading"]'),
  );
  expect(section(root, SECOND.name).textContent).toContain('Retained draft');
  await click(fixture, 'Save');
  expect(api.save.mock.calls[0]?.[1].translations[0]?.title).toBe('Local title');
  expect(api.save.mock.calls[0]?.[1].contents).toEqual([
    { contentId: SHARED_ID },
    {
      contentId: SECOND_ID,
      version: SECOND.version,
      name: SECOND.name,
      blocks: [block('Retained draft')],
    },
  ]);
});

it('opens a saved post whose body was purged with the same empty text section as a new post', async () => {
  api.get.mockReturnValue(of({ ...PAGE, type: 'post', contents: [] }));
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelectorAll('bx-page-content-section')).toHaveLength(1);
  const editor = fixture.debugElement.query(By.directive(DraftBlocks))
    .componentInstance as DraftBlocks;
  expect(editor.blocks().map(block => block.type)).toEqual(['text']);
  expect(editor.blocks()[0]?.translations).toEqual({});
  expect(root.querySelector('.add-content')).toBeNull();
  expect(root.textContent).not.toContain('Unsaved changes');
  expect(await fixture.componentInstance.canLeave()).toBe(true);
  expect(root.querySelector('.visually-hidden[role="status"]')?.textContent?.trim()).toBe('');
  expect(root.contains(document.activeElement)).toBe(false);
  await type(fixture, '[data-title] input', 'Repair title');
  await type(fixture, 'bx-input input', 'Replacement body', section(root, 'Unnamed content'));
  await click(fixture, 'Save');
  expect(api.save.mock.calls[0]?.[1]).toMatchObject({
    translations: [expect.objectContaining({ title: 'Repair title' }), expect.anything()],
    contents: [
      {
        new: {
          name: 'Replacement body',
          type: 'section',
          blocks: [expect.objectContaining({ type: 'text' })],
        },
      },
    ],
  });
});

it('opens and names a trashed content reference violation at its section', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'Local title');
  api.save.mockReturnValueOnce(
    throwError(
      () => new ApiError(422, { violations: [{ field: 'contents.0.contentId', code: 'trashed' }] }),
    ),
  );
  await click(fixture, 'Save');
  const rejected = section(root, SHARED.name);
  expect(rejected.querySelector('bx-input input')).not.toBeNull();
  expect(rejected.textContent).toContain(
    'This content is in the trash. Restore it before editing it.',
  );
  expect(root.querySelector<HTMLInputElement>('[data-title] input')?.value).toBe('Local title');
});

it('quietly supplies a missing post body again when loading the current page after a conflict', async () => {
  api.get.mockReturnValue(of({ ...PAGE, type: 'post', contents: [summary(SHARED, 0)] }));
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'Local title');
  api.save.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(409, {
          code: 'version_conflict',
          editor: { conflicts: [{ scope: 'page', currentVersion: 3 }] },
        }),
    ),
  );
  await click(fixture, 'Save');
  api.get.mockReturnValueOnce(of({ ...PAGE, type: 'post', version: 3, contents: [] }));
  await click(
    fixture,
    'Load current version',
    root.querySelector('[data-editor-conflict]') ?? root,
  );
  expect(root.querySelectorAll('bx-page-content-section')).toHaveLength(1);
  const editor = fixture.debugElement.query(By.directive(DraftBlocks))
    .componentInstance as DraftBlocks;
  expect(editor.blocks().map(block => block.type)).toEqual(['text']);
  expect(root.textContent).not.toContain('Unsaved changes');
  expect(await fixture.componentInstance.canLeave()).toBe(true);
  expect(root.querySelector('.visually-hidden[role="status"]')?.textContent?.trim()).toBe('');
  expect(root.querySelector('dialog[open]')).toBeNull();
});

it('keeps a page-level trashed refusal out of the section-specific error text', async () => {
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  await type(fixture, '[data-title] input', 'Changed title');
  api.save.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(422, {
          violations: [{ field: 'page', code: 'trashed' }],
        }),
    ),
  );
  await click(fixture, 'Save');
  expect(root.textContent).not.toContain(
    'This content is in the trash. Restore it before editing it.',
  );
});
