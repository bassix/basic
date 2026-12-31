import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import {
  AdminContentApi,
  type AdminLanguageState,
  type AdminLanguageStates,
  AdminNavigationApi,
  ApiError,
  BlockTypesApi,
  ContentLanguagesApi,
  ContentPreviewApi,
  ContentPublicationApi,
  type LanguageStateChange,
  MediaAdminApi,
  type MediaAsset,
  ModuleState,
  type PublicationCheck,
} from '@basic/api';
import { FAKE_ADMIN, FAKE_EDITORIAL, FAKE_MEDIA } from '@basic/api/fake';
import { RefusalNotice, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type AdminBlogPost,
  type AdminBlogTerm,
  BlogAdminApi,
  type BlogPostChange,
  BlogTaxonomyApi,
} from '@basic/contexts/blog/api';
import { BlockEditor, BlogBodyEditor, blockPayload } from '@basic/contexts/content/blocks';
import { blogSlug, LanguageStrip } from '@basic/contexts/content/publication';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { AdminPageLabel } from '@basic/features/admin-layout';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { BehaviorSubject, delay, type Observable, of, Subject, throwError } from 'rxjs';

import english from '../../../../i18n/en/admin.json';
import { polyfillDialog } from '../../../../testing/dialog';
import { expectLocalSubmit, find, frame, plainText, settleAlerts } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { languageTabs, onGermanSite } from '../../../../testing/site-languages';

import { AdminBlogEditor } from './admin-blog-editor';
import { blogChange, blogError, blogModel, validTranslation } from './blog-data';

const translation = {
  ...blogModel(null).translations.en,
  title: 'English title',
  slug: 'english',
  bodyMarkdown: '**Body**',
  seoTitle: 'Keep SEO',
  metaDescription: null,
};
const post: AdminBlogPost = {
  version: 1,
  id: 'p',
  kind: 'post',
  status: 'draft',
  publishedAt: null,
  teaserMediaId: null,
  categoryIds: ['c'],
  translations: [
    translation,
    { ...translation, locale: 'de', title: 'German title', slug: 'german' },
  ],
};
const api = {
  get: jest.fn(() => of(post)),
  showInBlog: jest.fn(() => of(post)),
  categories: jest.fn(() => of({ items: [] })),
  save: jest.fn((_id: string | null, change: BlogPostChange) =>
    of({ ...post, ...change, categoryIds: change.categoryIds ?? ['c'] }),
  ),
  publicationCheck: jest.fn(
    (_id: string, _locale?: string): Observable<PublicationCheck> =>
      of({
        references: [],
        releasableBy: ['ROLE_ADMIN', 'ROLE_EDITORIAL'],
        limit: 200,
        truncated: false,
      }),
  ),
  publish: jest.fn((_id: string, published: boolean) =>
    of({ ...post, status: published ? ('published' as const) : ('draft' as const) }),
  ),
  trash: jest.fn(
    (_id: string, _version: number): Observable<AdminBlogPost> =>
      of({ ...post, version: 2, trashed: true }),
  ),
  restore: jest.fn(
    (_id: string, _version: number): Observable<AdminBlogPost> =>
      of({ ...post, version: 3, trashed: false }),
  ),
  remove: jest.fn((): Observable<void> => of(undefined)),
};
let allowed = [...FAKE_EDITORIAL.permissions];
let managedRows: readonly AdminLanguageState[] | null = null;
const languageApi = {
  change: jest.fn(
    (
      _id: string,
      locale: Locale,
      _change: LanguageStateChange,
    ): Observable<AdminLanguageStates> => {
      managedRows = (managedRows ?? []).map(row =>
        row.locale === locale
          ? { ...row, version: row.version + 1, unpublishedChanges: false }
          : row,
      );
      return of({ languages: managedRows });
    },
  ),
};
let taxonomyCategories: readonly AdminBlogTerm[] = [];
let taxonomyTags: readonly AdminBlogTerm[] = [];
/** Tag reads that answer late, as a network does. */
let slowTags = false;
let tagResponse: Observable<{ readonly items: readonly AdminBlogTerm[] }> | null = null;
const mediaApi = {
  get: jest.fn(
    (_id: string): Observable<MediaAsset> => throwError(() => new Error('No media fixture')),
  ),
};

async function open(
  id: string | null = 'p',
  states: number | null = null,
  kind: string | null = 'post',
  previous?: string,
  retained?: string,
  publishFailure: string | null = null,
  firstPaint?: (root: HTMLElement) => void,
): Promise<{
  root: HTMLElement;
  fixture: ReturnType<typeof TestBed.createComponent<AdminBlogEditor>>;
}> {
  TestBed.configureTestingModule({
    imports: [AdminBlogEditor],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            data: { pageContent: true, kind: kind === 'page' ? 'page' : 'post' },
            queryParamMap: convertToParamMap(kind === null ? {} : { kind }),
          },
          paramMap: of(convertToParamMap(id === null ? {} : { id })),
        },
      },
      { provide: BlogAdminApi, useValue: api },
      { provide: ContentPublicationApi, useValue: api },
      {
        provide: AdminContentApi,
        useValue: {
          list: () => of({ items: [] }),
          get: () =>
            of({
              id: 'p',
              kind: kind ?? 'page',
              status: 'draft',
              publicationState: 'draft',
              publishedAt: null,
              changedAt: null,
              title: 'Page',
              languages: [],
              placements: [],
              appearsIn: [],
              mismatches: [],
              routesRevision: 'r',
            }),
        },
      },
      { provide: AdminNavigationApi, useValue: {} },
      {
        provide: BlockTypesApi,
        useValue: {
          get: () =>
            of({
              types: [
                {
                  name: 'text',
                  version: 1,
                  project: false,
                  fields: [
                    {
                      name: 'image',
                      kind: 'media',
                      translated: false,
                      required: false,
                    },
                    {
                      name: 'body',
                      kind: 'markdown',
                      translated: true,
                      required: true,
                      max: 20000,
                    },
                  ],
                },
              ],
            }),
        },
      },
      {
        provide: ContentLanguagesApi,
        useValue: {
          ...languageApi,
          list: jest.fn(() =>
            of({
              languages: managedRows ?? [
                {
                  locale: 'en',
                  state: 'draft',
                  version: states ?? 0,
                  hasTranslation: true,
                  publishAt: null,
                  publishedAt: null,
                  unpublishedChanges: false,
                  publishFailure,
                  transitions: ['published'],
                },
              ],
            }),
          ),
        },
      },
      { provide: ContentPreviewApi, useValue: { render: jest.fn(() => of({ bodyHtml: '' })) } },
      {
        provide: MediaAdminApi,
        useValue: mediaApi,
      },
      {
        provide: BlogTaxonomyApi,
        useValue: {
          list: (kind: string, _root?: string, trash = false) => {
            if (kind === 'tags' && tagResponse !== null) return tagResponse;
            const page = of({
              items: (kind === 'categories' ? taxonomyCategories : taxonomyTags).filter(
                term => (term.trashed === true) === trash,
              ),
            });
            return kind === 'tags' && slowTags ? page.pipe(delay(30)) : page;
          },
        },
      },
      {
        provide: AdminSession,
        useValue: {
          can: (action: string) => allowed.includes(action),
          me: () => ({ ...FAKE_EDITORIAL, permissions: allowed }),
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
  await TestBed.inject(AdminLanguage).follow('en');
  if (previous !== undefined || retained !== undefined) {
    const router = TestBed.inject(Router);
    const previousUrl = router.parseUrl(previous ?? '/settings');
    const currentUrl = router.parseUrl(router.url);
    jest.spyOn(router, 'currentNavigation').mockReturnValue({
      id: 2,
      initialUrl: currentUrl,
      extractedUrl: currentUrl,
      trigger: 'imperative',
      extras: { state: { contentList: retained } },
      previousNavigation: {
        id: 1,
        initialUrl: previousUrl,
        extractedUrl: previousUrl,
        finalUrl: previousUrl,
        trigger: 'imperative',
        extras: {},
        previousNavigation: null,
        abort: (): void => undefined,
      },
      abort: (): void => undefined,
    });
  }
  TestBed.inject(ModuleState).adopt(['blog']);
  const fixture = TestBed.createComponent(AdminBlogEditor);
  if (firstPaint !== undefined) {
    fixture.detectChanges();
    fixture.detectChanges();
    firstPaint(fixture.nativeElement as HTMLElement);
  }
  await settle(fixture);
  return { fixture, root: fixture.nativeElement as HTMLElement };
}
function button(root: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(
    root.querySelectorAll<HTMLButtonElement>(
      root.querySelector('dialog[open]') ? 'dialog[open] button' : 'button',
    ),
  ).find(item => item.textContent?.trim() === label && item.closest('dialog:not([open])') === null);
  if (found === undefined) throw new Error(`Missing button: ${label}`);
  return found;
}
function edit(root: HTMLElement, value: string): void {
  const input = root.querySelector<HTMLInputElement>('bx-tab:not([hidden]) input');
  if (input === null) throw new Error('Missing title');
  input.value = value;
  input.dispatchEvent(new Event('input'));
}
beforeAll(polyfillDialog);
beforeEach(() => {
  jest.clearAllMocks();
  api.get.mockReset().mockReturnValue(of(post));
  api.save.mockReset().mockImplementation((_id: string | null, change: BlogPostChange) =>
    of({
      ...post,
      ...change,
      version: (change.version ?? 0) + 1,
      categoryIds: change.categoryIds ?? ['c'],
    }),
  );
  api.publicationCheck.mockReset().mockReturnValue(
    of({
      references: [],
      releasableBy: ['ROLE_ADMIN', 'ROLE_EDITORIAL'],
      limit: 200,
      truncated: false,
    }),
  );
  api.publish.mockReset().mockImplementation((_id: string, published: boolean) =>
    of({
      ...post,
      version: 2,
      status: published ? ('published' as const) : ('draft' as const),
      publishedAt: published ? '2026-01-02T10:00:00+00:00' : null,
    }),
  );
  api.trash.mockReset().mockReturnValue(of({ ...post, version: 2, trashed: true }));
  api.restore.mockReset().mockReturnValue(of({ ...post, version: 3, trashed: false }));
  api.remove.mockReset().mockReturnValue(of(undefined));
  allowed = [...FAKE_EDITORIAL.permissions];
  managedRows = null;
  taxonomyCategories = [];
  taxonomyTags = [];
  slowTags = false;
  tagResponse = null;
  mediaApi.get
    .mockReset()
    .mockImplementation(() => throwError(() => new Error('No media fixture')));
});
afterEach(() => jest.restoreAllMocks());

describe('managed content toolbar', () => {
  function managedRow(
    locale: Locale,
    state: AdminLanguageState['state'] = 'published',
    pending = true,
  ): AdminLanguageState {
    return {
      locale,
      state,
      version: 2,
      hasTranslation: true,
      publishAt: null,
      publishedAt: '2026-01-02T10:00:00Z',
      unpublishedChanges: pending,
      transitions: ['published', 'draft'],
    };
  }
  function live(rows: readonly AdminLanguageState[]): void {
    managedRows = rows;
    api.get.mockImplementation(() =>
      of({
        ...post,
        status: 'published',
        publishedAt: '2026-01-02T10:00:00Z',
        languageStates: managedRows ?? [],
      }),
    );
    api.save.mockImplementation((_id, change) =>
      of({ ...post, ...change, categoryIds: ['c'], version: 3, languageStates: managedRows ?? [] }),
    );
  }
  function toolbar(root: HTMLElement): string[] {
    return Array.from(root.querySelectorAll('.editor-toolbar button')).map(
      item => item.textContent?.trim() ?? '',
    );
  }
  it.each([true, false])(
    'uses the delivered states before the strip responds (publish right: %s)',
    async publish => {
      live([managedRow('de')]);
      if (!publish) allowed = allowed.filter(right => right !== 'content.publish');
      const expected = publish
        ? ['Save and publish', 'Save as draft', 'Move to trash']
        : ['Save as draft', 'Move to trash'];
      const { root, fixture } = await open('p', null, 'post', undefined, undefined, null, root => {
        expect(toolbar(root)).toEqual(expected);
        expect(root.querySelector('.pending-languages')?.textContent?.trim()).toBe('Deutsch');
      });
      expect(TestBed.inject(ContentLanguagesApi).list).not.toHaveBeenCalled();
      expect(toolbar(root)).toEqual(
        publish
          ? ['Save and publish', 'Save as draft', 'Move to trash']
          : ['Save as draft', 'Move to trash'],
      );
      expect(root.querySelector('.website-status')?.textContent).toContain('Unpublished changes');
      expect(root.querySelector('.pending-languages')?.textContent?.trim()).toBe('Deutsch');
      expect(root.textContent).not.toContain('Publication covers all completed translations');
      expect(root.textContent).not.toContain('Saving changes updates the website immediately.');
      expect(root.textContent).not.toContain(
        'Publication applies to the whole post and all completed translations.',
      );
      expect(root.textContent).not.toContain('All changes saved');
      expect(root.querySelector('#blog-publication')?.parentElement?.textContent).toContain(
        'keeps the changes private',
      );
      await fixture.componentInstance.save();
      await settle(fixture);
      expect(languageApi.change).not.toHaveBeenCalled();
      expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
        kind: 'info',
        message: 'Saved as draft. The website still shows the published version.',
      });
      expect(root.querySelector('.website-status')?.textContent).not.toContain('Content saved.');
    },
  );
  it('publishes exactly pending published languages in tab order and reports T2', async () => {
    live([
      managedRow('fr', 'draft'),
      managedRow('de'),
      managedRow('en'),
      managedRow('it', 'scheduled'),
      managedRow('nl', 'not_planned'),
      managedRow('pl', 'absent'),
      managedRow('es', 'published', false),
    ]);
    const { root, fixture } = await open();
    button(root, 'Save and publish').click();
    await settle(fixture);
    expect(languageApi.change.mock.calls.map(call => call.slice(0, 3))).toEqual([
      ['p', 'en', { to: 'published', version: 2 }],
      ['p', 'de', { to: 'published', version: 2 }],
    ]);
    expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
      kind: 'success',
      message: 'Saved and published: English, Deutsch. The website shows the new version.',
    });
    expect(root.querySelector('.website-status')?.textContent?.trim()).toBe('Website up to date');
    expect(root.querySelectorAll('.editor-toolbar [role="status"]')).toHaveLength(0);
  });
  it('uses pending languages and versions returned by the save, including newly changed text', async () => {
    live([managedRow('en', 'draft', false), managedRow('de', 'published', false)]);
    const { root, fixture } = await open();
    edit(root, 'An English draft edited alongside the published German text');
    await settle(fixture);
    expect(root.querySelector('.website-status bx-badge')).toBeNull();
    expect(root.querySelector('.website-status [role="status"]')?.textContent?.trim()).toBe(
      'Unsaved changes',
    );
    api.save.mockImplementationOnce((_id, change) => {
      managedRows = (managedRows ?? []).map(row => ({
        ...row,
        version: 3,
        unpublishedChanges: true,
      }));
      return of({
        ...post,
        ...change,
        categoryIds: ['c'],
        version: 3,
        languageStates: managedRows,
      });
    });
    button(root, 'Save and publish').click();
    await settle(fixture);
    expect(languageApi.change.mock.calls).toEqual([['p', 'de', { to: 'published', version: 3 }]]);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
      'Saved and published: Deutsch. The website shows the new version.',
    );
    expect(
      fixture.componentInstance.currentPost()?.languageStates?.find(row => row.locale === 'en')
        ?.state,
    ).toBe('draft');
  });
  it.each([true, false])(
    'reports T3 when only private languages have changes (publish: %s)',
    async publish => {
      live([managedRow('en', 'published', false), managedRow('fr', 'draft')]);
      const { root, fixture } = await open();
      button(root, publish ? 'Save and publish' : 'Save as draft').click();
      await settle(fixture);
      expect(languageApi.change).not.toHaveBeenCalled();
      expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
        kind: 'success',
        message: 'Saved. The website is up to date.',
      });
    },
  );
  it('keeps draft submission on Enter separate from the explicit publish action', async () => {
    live([managedRow('en')]);
    const { root, fixture } = await open();
    expect(button(root, 'Save and publish').type).toBe('button');
    expect(button(root, 'Save as draft').type).toBe('submit');
    edit(root, 'An Enter draft');
    root
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle(fixture);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(languageApi.change).not.toHaveBeenCalled();
  });
  it('retains failed languages in E1 and the pending badge, then retries them', async () => {
    live([managedRow('en'), managedRow('de')]);
    languageApi.change.mockReturnValueOnce(throwError(() => new ApiError(409)));
    const { root, fixture } = await open();
    button(root, 'Save and publish').click();
    await settle(fixture);
    const alert = root.querySelector('.editor-toolbar + bx-alert');
    expect(alert?.textContent).toContain('Saved as draft, but not published: English.');
    expect(alert?.textContent).toContain('Someone changed this language meanwhile');
    expect(root.querySelector('.pending-languages')?.textContent?.trim()).toBe('English');
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toContain(
      'Saved and published: Deutsch.',
    );
    languageApi.change.mockClear();
    button(root, 'Save and publish').click();
    await settle(fixture);
    expect(languageApi.change).toHaveBeenCalledTimes(1);
    expect(languageApi.change.mock.calls[0]?.[1]).toBe('en');
    expect(root.querySelector('.editor-toolbar + bx-alert')).toBeNull();
    expect(root.querySelector('.website-status')?.textContent?.trim()).toBe('Website up to date');
  });
  it('leaves all failed languages pending and clears E1 on the next edit', async () => {
    live([managedRow('en')]);
    languageApi.change.mockReturnValueOnce(throwError(() => new ApiError(403)));
    const { root, fixture } = await open();
    button(root, 'Save and publish').click();
    await settle(fixture);
    expect(root.querySelector('.editor-toolbar + bx-alert')?.textContent).toContain(
      'not published: English.',
    );
    // The message on the page says already that the text is saved as a draft.
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
    edit(root, 'Next edit');
    await settle(fixture);
    expect(root.querySelector('.editor-toolbar + bx-alert')).toBeNull();
  });
  it.each([
    [
      new ApiError(429, { retryAfter: 125 }),
      'Too many requests. Please try again in 2 minutes, 5 seconds.',
    ],
    [
      new ApiError(503, { code: 'storage_busy' }),
      'The site is being backed up, so nothing can be saved right now. Your input stays here; try again in a few minutes.',
    ],
    [new ApiError(500), ''],
  ])('says once why no language of a saved text was published (%s)', async (refusal, reason) => {
    live([managedRow('en'), managedRow('de')]);
    languageApi.change
      .mockReturnValueOnce(throwError(() => refusal))
      .mockReturnValueOnce(throwError(() => refusal));
    const { root, fixture } = await open();
    const said = async (): Promise<string[]> => {
      await settleAlerts(fixture);
      return [
        ...Array.from(root.querySelectorAll('bx-alert .text, .strip > .note[role]'), plainText),
        ...TestBed.inject(ToastService)
          .toasts()
          .map(toast => toast.message),
      ];
    };
    const before = await said();
    button(root, 'Save and publish').click();
    await settle(fixture);
    expect((await said()).filter(text => !before.includes(text))).toEqual([
      (
        'Saved as draft, but not published: English, Deutsch. The website still shows the previous version. ' +
        reason
      ).trim(),
    ]);
  });
  it('takes a failed publication away before the next save, also when a backup refuses that one', async () => {
    live([managedRow('en')]);
    languageApi.change.mockReturnValueOnce(throwError(() => new ApiError(500)));
    const { root, fixture } = await open();
    button(root, 'Save and publish').click();
    await settle(fixture);
    expect(root.textContent).toContain('Saved as draft, but not published: English.');
    const cause = 'media.error.storageBusy';
    api.save.mockImplementationOnce(() => {
      TestBed.inject(RefusalNotice).show(cause, '/api/admin/blog/p');
      return throwError(() => new ApiError(503, { code: 'storage_busy', explanation: cause }));
    });
    button(root, 'Save and publish').click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(root.textContent).not.toContain('not published');
    expect(root.querySelector('bx-alert[tone=error]')).toBeNull();
    expect(TestBed.inject(ToastService).toasts()).toHaveLength(1);
  });
  it('says only how long to wait in the open publication dialog', async () => {
    api.publish.mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));
    const { root, fixture } = await open();
    const said = async (): Promise<string[]> => {
      await settleAlerts(fixture);
      return Array.from(root.querySelectorAll('bx-alert .text'), plainText);
    };
    const before = await said();
    button(root, 'Publish').click();
    await settle(fixture);
    const dialog = find(root, 'bx-publish-dialog dialog[open]');
    button(dialog, 'Publish').click();
    await settle(fixture);
    expect(api.publish).toHaveBeenCalledTimes(1);
    expect((await said()).filter(text => !before.includes(text))).toEqual([
      'Please try again in 2 minutes, 5 seconds.',
    ]);
    button(dialog, 'Cancel').click();
    await settle(fixture);
    expect(await said()).toEqual(before);
  });
  it('shows Save without the misleading notes for managed content with no published language', async () => {
    live([managedRow('en', 'draft')]);
    const { root } = await open();
    expect(toolbar(root)).toEqual(['Save', 'Move to trash']);
    const publication = root.querySelector('#blog-publication')?.parentElement?.textContent;
    expect(publication).not.toContain('Publication covers');
    expect(publication).not.toContain('Saving immediately');
    expect(publication).not.toContain('keeps the changes private');
  });
  it('offers no save action without write permission', async () => {
    live([managedRow('en')]);
    allowed = allowed.filter(right => right !== 'blog.write');
    const { root } = await open();
    expect(toolbar(root)).not.toContain('Save and publish');
    expect(toolbar(root)).not.toContain('Save as draft');
  });
  it.each(['Save and publish', 'Save as draft'])(
    'keeps focus and locks other actions while %s saves',
    async action => {
      live([managedRow('en')]);
      const pending = new Subject<AdminBlogPost>();
      api.save.mockReturnValueOnce(pending);
      const { root, fixture } = await open();
      const pressed = button(root, action);
      pressed.focus();
      pressed.click();
      await settle(fixture);
      expect(pressed.getAttribute('aria-busy')).toBe('true');
      expect(root.ownerDocument.activeElement).toBe(pressed);
      expect(
        button(root, action === 'Save as draft' ? 'Save and publish' : 'Save as draft').disabled,
      ).toBe(true);
      expect(button(root, 'Move to trash').disabled).toBe(true);
      expect(
        Array.from(root.querySelectorAll<HTMLButtonElement>('bx-language-strip ul button')).every(
          item => item.disabled,
        ),
      ).toBe(true);
      pending.error(new ApiError(409));
      await settle(fixture);
      expect(languageApi.change).not.toHaveBeenCalled();
      expect(root.ownerDocument.activeElement).toBe(pressed);
      expect(TestBed.inject(ToastService).toasts()).toEqual([]);
    },
  );
});

describe('blog replacement logic', () => {
  it.each([
    ['Grüße aus Köln', 'grusse-aus-koln'],
    ['Hello, world!', 'hello-world'],
    ['L’été à cœur', 'l-ete-a-coeur'],
    ['¡Año de acción!', 'ano-de-accion'],
    ['Novità in città', 'novita-in-citta'],
    ['Een officiële titel', 'een-officiele-titel'],
    ['Zażółć gęślą jaźń', 'zazolc-gesla-jazn'],
    [' --- ', ''],
    ['a'.repeat(159) + ' b', 'a'.repeat(159)],
    ['a'.repeat(161), 'a'.repeat(160)],
  ])('suggests a bounded ASCII slug for %s', (title, expected) => {
    expect(blogSlug(title)).toBe(expected);
  });

  it('prefills the publication date with now for an unpublished post, and stores it only once changed', () => {
    const now = new Date('2026-11-11T08:30:15Z');
    const fresh = blogModel(null, now);
    expect(fresh.publishedAtLocal).toMatch(/^2026-11-11T\d{2}:\d{2}:15$/);
    expect(blogModel({ ...post, status: 'draft', publishedAt: null }, now).publishedAtLocal).toBe(
      fresh.publishedAtLocal,
    );
    expect(
      blogModel({ ...post, status: 'published', publishedAt: null }, now).publishedAtLocal,
    ).toBe('');
    expect(blogChange(fresh, null, 'post', fresh.publishedAtLocal).publishedAt).toBeNull();
    const changed = { ...fresh, publishedAtLocal: '2031-01-01T10:00:00' };
    expect(blogChange(changed, null, 'post', fresh.publishedAtLocal).publishedAt).toMatch(/^2031-/);
  });

  it('preserves translations, SEO and publication fields while explicitly clearing memberships', () => {
    const live = {
      ...post,
      status: 'published' as const,
      publishedAt: '2026-11-06T10:00:00+00:00',
    };
    const model = blogModel(live);
    const changed = blogChange(
      {
        ...model,
        categoryIds: [],
        translations: {
          ...model.translations,
          en: { ...model.translations.en, title: 'Edited' },
        },
      },
      live,
    );
    const { id: _id, categoryIds: _categories, ...expected } = live;
    expect(changed).toEqual({
      ...expected,
      visibleFrom: null,
      visibleUntil: null,
      categoryIds: [],
      tagIds: [],
      translations: [{ ...translation, title: 'Edited' }, post.translations[1]],
    });
    expect(Object.hasOwn(changed, 'categoryIds')).toBe(true);
  });
  it('keeps a stored nofollow with its translation, but not the translation for its sake', () => {
    const german = { ...translation, locale: 'de' as const, title: 'German title', slug: 'german' };
    const saved = { ...post, translations: [translation, { ...german, nofollow: true }] };
    const model = blogModel(saved);
    expect(blogChange(model, saved).translations[1]).toMatchObject({
      locale: 'de',
      nofollow: true,
    });

    const empty = { title: '', slug: '', excerpt: '', bodyMarkdown: '', seoTitle: '' };
    const cleared = {
      ...model,
      translations: { ...model.translations, de: { ...model.translations.de, ...empty } },
    };
    expect(cleared.translations.de.nofollow).toBe(true);
    expect(blogChange(cleared, saved).translations.map(row => row.locale)).toEqual(['en']);
  });
  it('bounds translated fields and Markdown bytes before submission', () => {
    expect(validTranslation(translation)).toBe(true);
    for (const row of [
      { ...translation, slug: '../escape' },
      { ...translation, title: ' ' },
      { ...translation, excerpt: 'x'.repeat(301) },
      { ...translation, bodyMarkdown: 'ä'.repeat(131073) },
    ]) {
      expect(validTranslation(row)).toBe(false);
    }
    expect(blogError(new ApiError(422, { code: '<script>canary</script>' }))).toBe(
      'admin.blog.invalid',
    );
  });
});

describe('content editor kinds', () => {
  it.each([
    ['new post', null, 'post', false],
    ['saved post', 'p', 'post', false],
    ['new page', null, 'page', true],
    ['saved Markdown page', 'p', 'page', false],
    ['saved block page', 'p', 'page', true],
  ] as const)(
    '%s: block examples sit outside the form and never mutate or dirty the draft',
    async (_name, id, kind, blocks) => {
      const saved = {
        ...post,
        kind,
        translations: blocks
          ? post.translations.map(row => ({ ...row, bodyMarkdown: '' }))
          : post.translations,
      };
      api.get.mockReturnValue(of(saved));
      const { root, fixture } = await open(id, 1, kind);
      const original = JSON.stringify(fixture.componentInstance.currentPost());
      const help = root.querySelector('bx-block-examples');
      if (help === null) throw new Error('Missing block examples');
      expect(help.closest('form')).toBeNull();
      expect(root.querySelector('form + bx-block-examples')).toBe(help);
      expect(fixture.componentInstance.hasChanges()).toBe(false);
      const toggle = help.querySelector<HTMLButtonElement>('.toggle');
      if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click();
      await settle(fixture);
      const select = help.querySelector<HTMLSelectElement>('select');
      if (select === null) throw new Error('Missing example selector');
      select.value = 'quote';
      select.dispatchEvent(new Event('change'));
      await settle(fixture);
      expect(help.textContent).toContain('Alex Morgan');
      expect(JSON.stringify(fixture.componentInstance.currentPost())).toBe(original);
      expect(fixture.componentInstance.hasChanges()).toBe(false);
      expect(api.save).not.toHaveBeenCalled();
      expect(api.publish).not.toHaveBeenCalled();
      expect(mediaApi.get).not.toHaveBeenCalled();
      help.querySelector<HTMLButtonElement>('bx-admin-hint > .panel > bx-button button')?.click();
    },
  );

  const page: AdminBlogPost = {
    ...post,
    kind: 'page',
    categoryIds: ['primary-category', 'secondary-category'],
    tagIds: ['stored-tag'],
    translations: [{ ...translation, excerpt: 'Keep excerpt', bodyMarkdown: '' }],
    blocks: [
      {
        id: 'block',
        type: 'text',
        version: 1,
        shared: {},
        translations: { en: { body: 'Page body' } },
        omittedIn: [],
      },
    ],
  };

  it.each([
    ['page', null],
    ['post', null],
    ['page', 'p'],
    ['post', 'p'],
  ] as const)('follows titles until manual input in a %s editor with id %s', async (kind, id) => {
    api.get.mockReturnValue(of({ ...post, kind }));
    const { root, fixture } = await open(id, null, kind);
    // Editing an existing item: a new translation still starts with an automatic slug.
    if (id !== null) {
      button(root, 'Français').click();
      await settle(fixture);
    }
    const slug = root.querySelectorAll<HTMLInputElement>(
      'bx-tab:not([hidden]) .translation input',
    )[1];
    if (slug === undefined) throw new Error('Missing slug');
    edit(root, 'Café title');
    await settle(fixture);
    expect(slug.value).toBe('cafe-title');
    edit(root, 'Revised title');
    await settle(fixture);
    expect(slug.value).toBe('revised-title');

    // Even a manual value equal to the suggestion stops following the title.
    slug.dispatchEvent(new Event('input', { bubbles: true }));
    edit(root, 'Another title');
    await settle(fixture);
    expect(slug.value).toBe('revised-title');
    slug.value = 'custom-address';
    slug.dispatchEvent(new Event('input', { bubbles: true }));
    edit(root, 'Yet another title');
    await settle(fixture);
    expect(slug.value).toBe('custom-address');

    button(root, 'Deutsch').click();
    await settle(fixture);
    edit(root, 'Neuer Titel');
    await settle(fixture);
    expect(
      root.querySelectorAll<HTMLInputElement>('bx-tab:not([hidden]) .translation input')[1]?.value,
    ).toBe(id === null ? 'neuer-titel' : 'german');
    button(root, id === null ? 'English' : 'Français').click();
    await settle(fixture);
    expect(
      root.querySelectorAll<HTMLInputElement>('bx-tab:not([hidden]) .translation input')[1]?.value,
    ).toBe('custom-address');
  });

  it.each(['page', 'post'] as const)(
    'keeps a saved published %s slug on title edits',
    async kind => {
      api.get.mockReturnValue(
        of({
          ...post,
          kind,
          status: 'published',
          publishedAt: '2026-11-06T10:00:00Z',
          translations: [{ ...translation, title: 'English title', slug: 'english-title' }],
        }),
      );
      const { root, fixture } = await open('p', 1, kind);
      edit(root, 'Renamed published content');
      await settle(fixture);
      expect(root.querySelectorAll<HTMLInputElement>('.translation input')[1]?.value).toBe(
        'english-title',
      );
      button(root, 'Save').click();
      await settle(fixture);
      expect(api.save).toHaveBeenCalledWith(
        'p',
        expect.objectContaining({
          status: 'published',
          translations: [
            expect.objectContaining({ title: 'Renamed published content', slug: 'english-title' }),
          ],
        }),
      );
    },
  );

  it.each(['bx-blog-body-editor bx-media-picker', ':scope > bx-media-picker'])(
    'keeps post picker submits inside %s',
    async selector => {
      allowed.push('media.read');
      const { root } = await open();
      expectLocalSubmit(find(root, selector));
    },
  );

  it('copies a library caption only on request and only for the current language', async () => {
    allowed.push('media.read');
    const image = FAKE_MEDIA[0];
    if (!image) throw new Error('Missing media fixture');
    api.get.mockReturnValue(of({ ...post, teaserMediaId: image.id }));
    mediaApi.get.mockReturnValueOnce(of({ ...image, caption: { en: 'Private note' } }));
    const { root, fixture } = await open();
    const field = find<HTMLInputElement>(root, '.teaser input');
    expect(field.value).toBe('');
    expect(field.maxLength).toBe(2000);
    button(root, 'Copy library caption').click();
    await settle(fixture);
    expect(field.value).toBe('Private note');
    field.value = 'Edited for visitors';
    field.dispatchEvent(new Event('input'));
    await settle(fixture);
    button(root, 'Deutsch').click();
    await settle(fixture);
    expect(find<HTMLInputElement>(root, '.teaser input').value).toBe('');
    expect(root.textContent).not.toContain('Copy library caption');
    button(root, 'Save').click();
    await settle(fixture);
    const rows = api.save.mock.calls[0]?.[1].translations;
    expect(rows?.find(row => row.locale === 'en')?.teaserCaption).toBe('Edited for visitors');
    expect(JSON.stringify(rows)).not.toContain('Private note');
  });

  it('keeps each lead caption when only the English title changes', async () => {
    api.get.mockReturnValue(
      of({
        ...post,
        teaserMediaId: 'picture',
        translations: [
          { ...translation, teaserCaption: 'The harbour' },
          { ...translation, locale: 'de', slug: 'hafen', teaserCaption: 'Der Hafen' },
          { ...translation, locale: 'fr', slug: 'port' },
        ],
      }),
    );
    const { root, fixture } = await open('p');
    edit(root, 'Edited title');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);

    const rows = api.save.mock.calls[0]?.[1].translations;
    expect(rows?.find(row => row.locale === 'en')).toMatchObject({
      title: 'Edited title',
      teaserCaption: 'The harbour',
    });
    expect(rows?.find(row => row.locale === 'de')?.teaserCaption).toBe('Der Hafen');
    expect(rows?.find(row => row.locale === 'fr')).not.toHaveProperty('teaserCaption');
  });

  it.each(['page', 'post'] as const)(
    'takes saved %s capabilities over contradictory route data and query kind',
    async kind => {
      const saved = kind === 'page' ? page : post;
      api.get.mockReturnValue(of(saved));
      const { root, fixture } = await open('p', 1, kind === 'page' ? 'post' : 'page');
      expect(TestBed.inject(AdminPageLabel).value()).toBe(
        kind === 'page' ? 'Edit page' : 'Edit post',
      );
      expect(root.querySelector('.editor-title')).toBeNull();
      const type = root.querySelector<HTMLInputElement>('.content-type input');
      expect(type?.value).toBe(kind === 'page' ? 'Page' : 'Post');
      expect(type?.readOnly).toBe(true);
      expect(root.querySelector('.content-type .hint')?.textContent).toBe(
        'You cannot change the type after saving',
      );
      expect(root.querySelectorAll('bx-block-editor')).toHaveLength(kind === 'page' ? 1 : 0);
      expect(root.querySelectorAll('bx-blog-body-editor')).toHaveLength(kind === 'post' ? 1 : 0);
      // A post of the old model links a document like a text block does (issue 2598).
      if (kind === 'post') expect(root.textContent).toContain('Link document');
      expect(root.querySelectorAll('bx-blog-tag-input')).toHaveLength(kind === 'post' ? 1 : 0);
      expect(root.querySelectorAll('bx-blog-category-choices')).toHaveLength(
        kind === 'post' ? 1 : 0,
      );
      expect(root.querySelectorAll('bx-content-placements')).toHaveLength(1);
      if (kind === 'post')
        expect(root.textContent).toContain('Publishing or scheduling adds the post');
      expect(root.querySelector('bx-language-strip')).not.toBeNull();
      expect(root.querySelector('.teaser')).not.toBeNull();
      expect(
        [...root.querySelectorAll('.inspector > section')]
          .slice(0, 3)
          .map(section => section.getAttribute('aria-labelledby')),
      ).toEqual(['blog-publication', 'blog-image', 'language-strip-heading']);
      expect(root.querySelectorAll('.publication-time')).toHaveLength(kind === 'post' ? 1 : 0);
      expect(root.querySelectorAll<HTMLInputElement>('.translation input')[1]?.value).toBe(
        'english',
      );
      expect(root.textContent).toContain(
        kind === 'page'
          ? 'Identifies this translation. Public page addresses are managed in Structure'
          : 'Sets the address until this language first appears on the website.',
      );
      expect(root.querySelector<HTMLAnchorElement>('a')?.getAttribute('href')).toBe('/content');
      expect(root.querySelector('input[name="author"]')).toBeNull();
      edit(root, 'Edited title');
      await settle(fixture);
      button(root, 'Save').click();
      await settle(fixture);
      expect(api.save).toHaveBeenCalledWith(
        'p',
        expect.objectContaining({
          kind,
          categoryIds: saved.categoryIds,
          tagIds: saved.tagIds ?? [],
        }),
      );
      expect(api.save.mock.calls[0]?.[1].translations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            title: 'Edited title',
            slug: 'english',
            seoTitle: 'Keep SEO',
            excerpt: saved.translations[0]?.excerpt,
          }),
        ]),
      );
      expect(api.save.mock.calls[0]?.[1].blocks).toEqual(
        kind === 'page' ? blockPayload(page.blocks ?? []) : undefined,
      );
      const result = fixture.componentInstance.currentPost();
      if (result === null) throw new Error('Missing saved content');
      TestBed.resetTestingModule();
      api.get.mockReturnValue(of(result));
      const reopened = await open('p', 1, kind === 'page' ? 'post' : 'page');
      expect(reopened.fixture.componentInstance.currentPost()?.kind).toBe(kind);
      expect(reopened.root.querySelector<HTMLInputElement>('.translation input')?.value).toBe(
        'Edited title',
      );
      expect(reopened.fixture.componentInstance.currentPost()?.categoryIds).toEqual(
        saved.categoryIds,
      );
      expect(reopened.fixture.componentInstance.currentPost()?.tagIds).toEqual(saved.tagIds ?? []);
    },
  );

  describe('the section for search engines', () => {
    const section = (root: HTMLElement): HTMLElement =>
      find(root, 'bx-tab:not([hidden]) .search-engines');
    const fields = (
      root: HTMLElement,
    ): {
      title: HTMLInputElement;
      description: HTMLTextAreaElement;
      noindex: HTMLInputElement;
    } => ({
      title: find(section(root), 'bx-input input'),
      description: find(section(root), 'bx-textarea textarea'),
      noindex: find(section(root), 'bx-checkbox input'),
    });
    const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
      field.value = value;
      field.dispatchEvent(new Event('input'));
    };

    it('has the labels, limits and hints of the page editor and says that the site name is added', async () => {
      const { root } = await open();
      const { seo } = english.page.editor;
      const { title, description, noindex } = fields(root);

      expect(section(root).textContent).toContain('Search engines');
      expect(title.labels?.[0]?.textContent?.trim()).toBe(seo.title);
      expect(title.maxLength).toBe(200);
      expect(description.labels?.[0]?.textContent?.trim()).toBe(seo.description);
      expect(description.maxLength).toBe(160);
      expect(plainText(noindex.closest('label'))).toBe(seo.noindex);
      expect(section(root).textContent).toContain(
        seo.titleHint + ' The site name is added by itself.',
      );
      expect(section(root).textContent).toContain(seo.descriptionHint);
      expect(title.value).toBe('Keep SEO');
    });

    it('stores what was typed and "not set" for an empty field, so the title of the post is used', async () => {
      const { root, fixture } = await open();
      const { title, description, noindex } = fields(root);
      type(title, '  ');
      type(description, 'Three beds, one afternoon.');
      noindex.click();
      await settle(fixture);
      button(root, 'Save').click();
      await settle(fixture);
      expect(api.save.mock.calls[0]?.[1].translations?.[0]).toMatchObject({
        title: 'English title',
        seoTitle: null,
        metaDescription: 'Three beds, one afternoon.',
        noindex: true,
        nofollow: false,
      });
    });

    // every field of a translation alone, in a language that is otherwise empty
    it.each([
      ['title', '.translation bx-input input', 0],
      ['slug', '.translation bx-input input', 1],
      ['excerpt', '.translation bx-textarea textarea', 0],
      ['text', 'bx-blog-body-editor textarea', 0],
      ['title for search engines', '.search-engines bx-input input', 0],
      ['description for search engines', '.search-engines bx-textarea textarea', 0],
      ['noindex', '.search-engines bx-checkbox input', 0],
    ] as const)(
      'asks for what is missing instead of dropping a new language with only its %s',
      async (name, selector, index) => {
        const { root, fixture } = await open();
        const polish = button(root, 'Polski');
        polish.click();
        await settle(fixture);
        const field = root.querySelectorAll<HTMLInputElement>(`bx-tab:not([hidden]) ${selector}`)[
          index
        ];
        if (!field) throw new Error(`Missing field ${name}`);
        if (name === 'noindex') field.click();
        else type(field, 'grzadki');
        await settle(fixture);
        button(root, 'English').click();
        await settle(fixture);
        button(root, 'Save').click();
        await settle(fixture);
        expect(api.save).not.toHaveBeenCalled();
        expect(root.textContent).toContain('Check every translation: title');
        expect(polish.getAttribute('aria-selected')).toBe('true');
        expect(find<HTMLDetailsElement>(section(root), 'details').open).toBe(
          selector.startsWith('.search-engines'),
        );
      },
    );
  });

  it.each([
    ['Administration', FAKE_ADMIN, null, 1],
    ['Administration', FAKE_ADMIN, 'p', 1],
    ['Editorial', FAKE_EDITORIAL, null, 0],
    ['Editorial', FAKE_EDITORIAL, 'p', 0],
  ] as const)(
    'offers the profile %s the structure where it may change it (issue 3058)',
    async (_name, person, id, links) => {
      allowed = [...person.permissions];
      api.get.mockReturnValue(of(page));
      const { root } = await open(id, null, 'page');

      expect(root.querySelectorAll('a[href="/content/structure"]')).toHaveLength(links);
    },
  );

  it.each(['page', 'post'] as const)(
    'creates, saves and reopens a %s with its language slug and body capability',
    async kind => {
      const { root, fixture } = await open(
        null,
        null,
        kind,
        '/content?kind=post&status=draft&page=2',
      );
      const router = TestBed.inject(Router);
      const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
      expect(api.get).not.toHaveBeenCalled();
      expect(api.save).not.toHaveBeenCalled();
      expect(TestBed.inject(AdminPageLabel).value()).toBe(
        kind === 'page' ? 'New page' : 'New post',
      );
      expect(root.querySelector('bx-content-placements')).toBeNull();
      if (kind === 'page') {
        expect(root.textContent).toContain('Save this page before placing it in Structure');
        button(root, 'Add block').click();
        await settle(fixture);
      }
      edit(root, 'New translated title');
      const slug = root.querySelectorAll<HTMLInputElement>('.translation input')[1];
      const body = root.querySelector<HTMLTextAreaElement>(
        kind === 'page' ? 'bx-block-editor textarea' : 'bx-blog-body-editor textarea',
      );
      if (slug === undefined || body === null) throw new Error('Missing kind-specific fields');
      slug.value = 'translation-key';
      slug.dispatchEvent(new Event('input'));
      body.value = 'Saved body';
      body.dispatchEvent(new Event('input'));
      await settle(fixture);
      button(root, 'Save').click();
      await settle(fixture);
      const change = api.save.mock.calls[0]?.[1];
      expect(change).toEqual(
        expect.objectContaining({
          kind,
          status: 'draft',
          categoryIds: [],
          tagIds: [],
          translations: [
            expect.objectContaining({
              title: 'New translated title',
              slug: 'translation-key',
              bodyMarkdown: kind === 'page' ? '' : 'Saved body',
            }),
          ],
        }),
      );
      expect(change?.blocks).toEqual(
        kind === 'page'
          ? [
              expect.objectContaining({
                type: 'text',
                translations: { en: { body: 'Saved body' } },
              }),
            ]
          : undefined,
      );
      expect(navigate).toHaveBeenCalledWith(['/content', 'p'], {
        replaceUrl: true,
        queryParams: {},
        state: { contentList: '/content?kind=post&status=draft&page=2&size=25' },
      });
      const saved = fixture.componentInstance.currentPost();
      if (saved === null) throw new Error('Missing save result');
      TestBed.resetTestingModule();
      api.get.mockReturnValue(of(saved));
      const reopened = await open(
        'p',
        1,
        kind === 'page' ? 'post' : 'page',
        undefined,
        '/content?kind=post&status=draft&page=2',
      );
      expect(reopened.root.querySelector<HTMLAnchorElement>('a')?.getAttribute('href')).toBe(
        '/content?kind=post&status=draft&page=2&size=25',
      );
      expect(reopened.root.querySelector<HTMLInputElement>('.translation input')?.value).toBe(
        'New translated title',
      );
      expect(reopened.root.querySelectorAll<HTMLInputElement>('.translation input')[1]?.value).toBe(
        'translation-key',
      );
      expect(
        reopened.root.querySelector<HTMLTextAreaElement>(
          kind === 'page' ? 'bx-block-editor textarea' : 'bx-blog-body-editor textarea',
        )?.value,
      ).toBe('Saved body');
    },
  );

  it.each([null, '', 'PAGE', 'article'])(
    'asks for a type on invalid creation kind %s without creating on GET or dismissal',
    async kind => {
      const { root, fixture } = await open(null, null, kind);
      expect(root.querySelector('form')).toBeNull();
      expect(root.querySelector('.type-choice dialog[open]')).not.toBeNull();
      expect(root.ownerDocument.activeElement).toBe(button(root, 'Create page'));
      expect(root.textContent).toContain('Choose a page or a post to continue');
      expect(api.get).not.toHaveBeenCalled();
      expect(api.save).not.toHaveBeenCalled();
      const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      if (kind === '') {
        const dialog = root.querySelector<HTMLDialogElement>('.type-choice dialog');
        if (dialog === null) throw new Error('Missing type dialog');
        dialog.close();
      } else button(root, 'Cancel').click();
      await settle(fixture);
      expect(navigate).toHaveBeenCalledWith(['/content'], { queryParams: {}, replaceUrl: true });
      expect(api.save).not.toHaveBeenCalled();
    },
  );

  it.each(['page', 'post'] as const)(
    'opens a new %s after a type choice without saving it',
    async kind => {
      const { root, fixture } = await open(null, null, 'invalid');
      const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      button(root, kind === 'page' ? 'Create page' : 'Create post').click();
      await settle(fixture);
      expect(root.querySelector('.type-choice')).toBeNull();
      expect(TestBed.inject(AdminPageLabel).value()).toBe(
        kind === 'page' ? 'New page' : 'New post',
      );
      expect(root.querySelector('.editor-title')).toBeNull();
      const title = root.querySelector('.translation input');
      expect(title).not.toBeNull();
      expect(root.ownerDocument.activeElement).toBe(title);
      expect(navigate).toHaveBeenCalledWith(
        [],
        expect.objectContaining({ queryParams: { kind }, replaceUrl: true }),
      );
      expect(api.save).not.toHaveBeenCalled();
    },
  );

  it.each(['/content', '/content/posts'])(
    'returns to the retained validated %s list state',
    async path => {
      const { root } = await open(
        'p',
        1,
        'page',
        path + '?kind=post&q=Studio&language=de&sort=title&dir=asc&page=3&untrusted=canary',
      );
      expect(root.querySelector<HTMLAnchorElement>('a')?.getAttribute('href')).toBe(
        path + '?kind=post&q=Studio&language=de&sort=title&dir=asc&page=3&size=25',
      );
      expect(root.textContent).toContain('Back to Content');
    },
  );

  it.each(['changed', 'publication'] as const)(
    'preserves explicit %s sorting in a retained Posts return address',
    async sort => {
      const { root } = await open(
        'p',
        1,
        'post',
        undefined,
        `/content?kind=post&sort=${sort}&page=2`,
      );
      expect(root.querySelector<HTMLAnchorElement>('a')?.getAttribute('href')).toBe(
        `/content?kind=post&sort=${sort}&page=2&size=25`,
      );
    },
  );

  it('shows immutable kind rejection at the type field and retains all unsaved values', async () => {
    const { root, fixture } = await open();
    api.save.mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(422, {
            violations: [{ field: 'kind', code: 'immutable' }],
          }),
      ),
    );
    edit(root, 'Preserve draft');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    expect(root.querySelector('.content-type .error')?.textContent).toContain(
      'You cannot change the type of saved content',
    );
    expect(root.querySelector('.content-type input')?.getAttribute('aria-invalid')).toBe('true');
    expect(root.ownerDocument.activeElement).toBe(root.querySelector('.content-type input'));
    expect(root.querySelector<HTMLInputElement>('.translation input')?.value).toBe(
      'Preserve draft',
    );
    expect(fixture.componentInstance.currentPost()?.version).toBe(1);
    expect(fixture.componentInstance.hasChanges()).toBe(true);
  });

  it.each(['page', 'post'] as const)(
    'says one thing after a refused save of a %s, and general words only without a known cause',
    async kind => {
      api.get.mockReturnValueOnce(of({ ...post, kind }));
      const { root, fixture } = await open('p', null, kind);
      const save = async (explanation?: string): Promise<string> => {
        api.save.mockReturnValueOnce(
          throwError(() => new ApiError(503, { code: 'storage_busy', explanation })),
        );
        button(root, 'Save').click();
        await settle(fixture);
        return plainText(root.querySelector('.save-error') ?? document.createElement('i'));
      };
      edit(root, 'Draft kept');
      await settle(fixture);
      expect(await save('media.error.storageBusy')).toBe('');
      const general = await save();
      expect(general).toContain('The change could not be saved');
      expect(general).toContain('The request could not be completed.');
      expect(general).not.toContain('Not sent');
      expect(root.querySelector<HTMLInputElement>('.translation input')?.value).toBe('Draft kept');
    },
  );

  it('separates the unsaved changes from the sentence about live content', async () => {
    api.get.mockReturnValueOnce(of({ ...post, kind: 'page', status: 'published' }));
    const { root, fixture } = await open('p', null, 'page');
    edit(root, 'Changed');
    await settle(fixture);
    expect(plainText(find(root, '.editor-toolbar [role=status]'))).toBe(
      'Unsaved changes · Live content: saving immediately updates every Page using it.',
    );
  });

  it('retains the draft and shows the server retry timing on a rate limit', async () => {
    const { root, fixture } = await open();
    api.save.mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));
    edit(root, 'Retained after limit');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    await frame();
    await settle(fixture);
    expect(root.querySelector('bx-rate-limit-notice')?.textContent).toContain(
      '2 minutes, 5 seconds',
    );
    expect(root.querySelector<HTMLInputElement>('.translation input')?.value).toBe(
      'Retained after limit',
    );
    expect(api.save).toHaveBeenCalledTimes(1);
  });
});

describe('admin blog critical flows', () => {
  it('reloads a selected protected teaser through authorized generated bytes without releasing it', async () => {
    allowed.push('media.read');
    api.get.mockReturnValueOnce(of({ ...post, teaserMediaId: 'private-teaser' }));
    const asset: MediaAsset = {
      id: 'private-teaser',
      kind: 'image',
      key: null,
      status: 'ready',
      releaseState: 'protected',
      releaseRevision: 0,
      publicUrl: null,
      originalUrl: '/private-original-never-previewed',
      width: 1600,
      height: 1000,
      variants: [160, 480, 960].map(width => ({
        name: width + '.webp',
        mime: 'image/webp',
        width,
        height: (width * 5) / 8,
        bytes: width * 10,
        url: '/authorized-preview/' + width + '.webp',
      })),
      alt: { en: 'Private selected image' },
      title: {},
      version: 1,
    };
    mediaApi.get.mockReturnValueOnce(of(asset));
    const { root, fixture } = await open();
    await settle(fixture);
    const image = root.querySelector<HTMLImageElement>('.teaser-preview');
    expect(mediaApi.get).toHaveBeenCalledWith('private-teaser');
    expect(image?.getAttribute('src')).toBe('/authorized-preview/480.webp');
    expect(image?.alt).toBe('Private selected image');
    expect(root.innerHTML).not.toContain(asset.originalUrl);
    expect(api.save).not.toHaveBeenCalled();
    expect(api.publish).not.toHaveBeenCalled();
  });
  it('explains a trashed teaser without a protected preview badge or load failure', async () => {
    allowed.push('media.read');
    api.get.mockReturnValueOnce(of({ ...post, teaserMediaId: 'trashed-teaser' }));
    mediaApi.get.mockReturnValueOnce(
      of({
        id: 'trashed-teaser',
        kind: 'image',
        status: 'ready',
        trashed: true,
        title: {},
        alt: {},
        variants: [],
        releaseState: 'protected',
      } as unknown as MediaAsset),
    );
    const { root, fixture } = await open();
    await settle(fixture);
    const teaser = root.querySelector('.teaser');
    expect(teaser?.textContent).toContain('This file is in the trash.');
    expect(teaser?.textContent).toContain('The content cannot be saved');
    expect(teaser?.textContent).not.toContain('Protected preview');
    expect(teaser?.textContent).not.toContain('could not be loaded');
    expect(teaser?.querySelector('img')).toBeNull();
  });
  it('shows assigned trashed terms and keeps them until the operator deliberately removes them', async () => {
    const term: AdminBlogTerm = {
      id: 't',
      kind: 'tag',
      trashed: true,
      parentId: null,
      sortOrder: 0,
      depth: 0,
      translations: [{ locale: 'en', name: 'Archived tag', slug: 'archived-tag' }],
      postCount: 1,
      childCount: 0,
      paths: {},
      missingAncestors: {},
    };
    taxonomyTags = [term];
    taxonomyCategories = [
      {
        ...term,
        id: 'default',
        kind: 'category',
        trashed: false,
        isDefault: true,
        translations: [{ locale: 'en', name: 'Default', slug: 'default' }],
      },
      {
        ...term,
        id: 'c',
        kind: 'category',
        translations: [{ locale: 'en', name: 'Archived category', slug: 'archived-category' }],
      },
    ];
    api.get.mockReturnValueOnce(of({ ...post, tagIds: ['t'], categoryIds: ['c'] }));
    const { root, fixture } = await open();
    expect(root.textContent).toContain('Archived tag — In the trash');
    expect(root.textContent).toContain('Archived category — In the trash');
    expect(root.textContent).toContain('when it is restored');
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save).toHaveBeenLastCalledWith(
      'p',
      expect.objectContaining({ tagIds: ['t'], categoryIds: ['c'] }),
    );
    button(root, 'Remove assignment: Archived category').click();
    const remove = root.querySelector<HTMLButtonElement>('bx-blog-tag-input bx-chip button');
    if (remove === null) throw new Error('Missing deliberate tag removal');
    remove.click();
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save).toHaveBeenLastCalledWith(
      'p',
      expect.objectContaining({ tagIds: [], categoryIds: [] }),
    );
  });
  it('preserves membership through a failed read and retry without displaying IDs', async () => {
    taxonomyTags = [
      {
        id: 't',
        kind: 'tag',
        parentId: null,
        sortOrder: 0,
        depth: 0,
        translations: [{ locale: 'en', name: 'Studio', slug: 'studio' }],
        postCount: 1,
        childCount: 0,
        paths: { en: 'studio' },
        missingAncestors: {},
      },
    ];
    tagResponse = throwError(() => new ApiError(503));
    api.get.mockReturnValueOnce(of({ ...post, tagIds: ['t'] }));
    const { root, fixture } = await open();
    expect(root.querySelectorAll('bx-blog-tag-input bx-chip')).toHaveLength(0);
    expect(root.querySelector('bx-blog-tag-input [role="alert"]')?.textContent).toContain(
      'The tags could not be loaded.',
    );
    expect(root.querySelector<HTMLInputElement>('bx-blog-tag-input input')?.disabled).toBe(true);
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledWith('p', expect.objectContaining({ tagIds: ['t'] }));
    tagResponse = null;
    button(root, 'Try again').click();
    await settle(fixture);
    expect(
      [...root.querySelectorAll('section[aria-labelledby="blog-tags"] bx-chip')].map(chip =>
        chip.textContent?.trim(),
      ),
    ).toEqual(['Studio']);
  });

  it('waits for the fallback tag read before applying saved IDs and offers retry if both reads fail', async () => {
    const { root, fixture } = await open();
    const field = root.querySelector<HTMLInputElement>('bx-blog-tag-input input');
    if (field === null) throw new Error('Missing tag input');
    field.value = 'Fresh';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle(fixture);
    const pending = new Subject<{ readonly items: readonly AdminBlogTerm[] }>();
    const list = jest.spyOn(TestBed.inject(BlogTaxonomyApi), 'list');
    list.mockReturnValueOnce(throwError(() => new ApiError(503))).mockReturnValueOnce(pending);
    api.save.mockReturnValueOnce(of({ ...post, tagIds: ['new-private-id'] }));
    button(root, 'Save').click();
    await settle(fixture);
    expect(fixture.componentInstance.currentPost()?.tagIds).not.toEqual(['new-private-id']);
    expect(root.querySelector('bx-blog-tag-input bx-chip')?.textContent?.trim()).toBe(
      'Fresh (new)',
    );
    pending.error(new ApiError(503));
    await settle(fixture);
    expect(fixture.componentInstance.currentPost()?.tagIds).toEqual(['new-private-id']);
    expect(root.querySelectorAll('bx-blog-tag-input bx-chip')).toHaveLength(0);
    expect(root.querySelector('bx-blog-tag-input')?.textContent).not.toContain('new-private-id');
    list.mockReturnValueOnce(
      of({
        items: [
          {
            id: 'new-private-id',
            kind: 'tag',
            parentId: null,
            sortOrder: 0,
            depth: 0,
            translations: [{ locale: 'en', name: 'Fresh', slug: 'fresh' }],
            postCount: 1,
            childCount: 0,
            paths: {},
            missingAncestors: {},
          },
        ],
      }),
    );
    button(root, 'Try again').click();
    await settle(fixture);
    expect(root.querySelector('bx-blog-tag-input bx-chip')?.textContent?.trim()).toBe('Fresh');
  });

  it('sends typed tag names with the save and never creates a tag before it', async () => {
    taxonomyTags = [
      {
        id: 't',
        kind: 'tag',
        parentId: null,
        sortOrder: 0,
        depth: 0,
        translations: [{ locale: 'en', name: 'Studio', slug: 'studio' }],
        postCount: 1,
        childCount: 0,
        paths: { en: 'studio' },
        missingAncestors: {},
      },
    ];
    const { root, fixture } = await open();
    const field = root.querySelector<HTMLInputElement>('bx-blog-tag-input input');
    if (field === null) throw new Error('Missing tag field');
    for (const [typed, key] of [
      ['studio', 'Enter'],
      ['Fresh idea', ','],
      ['  fresh   IDEA ', 'Enter'],
    ] as const) {
      field.value = typed;
      field.dispatchEvent(new Event('input'));
      field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      await settle(fixture);
    }
    // the taxonomy API of this spec offers no write: nothing is created before the content save
    expect(api.save).not.toHaveBeenCalled();
    // the save creates the tag: the next tag list knows it, and the saved content refers to it by id
    const created = { ...taxonomyTags[0], id: 'created-tag-id' } as AdminBlogTerm;
    api.save.mockImplementationOnce(() => {
      slowTags = true;
      taxonomyTags = [
        ...taxonomyTags,
        { ...created, translations: [{ locale: 'en', name: 'Fresh idea', slug: 'fresh-idea' }] },
      ];
      return of({ ...post, tagIds: ['t', 'created-tag-id'] });
    });
    // every state of the chips from the click on: the id of the new tag must never show in one of them
    const seen: string[] = [];
    const watch = new MutationObserver(() =>
      seen.push(root.querySelector('bx-blog-tag-input .chips')?.textContent ?? ''),
    );
    watch.observe(root, { childList: true, subtree: true, characterData: true });
    button(root, 'Save').click();
    await settle(fixture);
    await new Promise(resolve => setTimeout(resolve, 80));
    await settle(fixture);
    watch.disconnect();
    expect(api.save).toHaveBeenCalledWith(
      'p',
      expect.objectContaining({ tagIds: ['t'], newTags: ['Fresh idea'] }),
    );
    // names throughout: the new chip shows its name at once, never its id (issue 1007)
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter(text => text.includes('created-tag-id'))).toEqual([]);
    const chips = [...root.querySelectorAll('bx-blog-tag-input bx-chip')].map(chip =>
      chip.textContent?.trim(),
    );
    expect(chips).toEqual(['Studio', 'Fresh idea']);
    expect(root.querySelector('bx-blog-tag-input')?.textContent).not.toContain('created-tag-id');
  });

  it('schedules with the saved date and current version, permits edits, and confirms cancellation', async () => {
    api.save.mockImplementation((_id: string | null, change: BlogPostChange) =>
      of({
        ...post,
        ...change,
        version: (change.version ?? 0) + 1,
        categoryIds: change.categoryIds ?? [],
        publicationState:
          change.status === 'published' ? ('scheduled' as const) : ('draft' as const),
      }),
    );
    const { root, fixture } = await open();
    const date = root.querySelector<HTMLInputElement>('.publication-time input');
    if (date === null) throw new Error('Missing publication field');
    date.value = '2099-03-04T10:30';
    date.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(button(root, 'Schedule').disabled).toBe(true);
    button(root, 'Save').click();
    await settle(fixture);
    const at = new Date(2099, 2, 4, 10, 30).toISOString().replace('.000Z', 'Z');
    expect(api.save).toHaveBeenLastCalledWith(
      'p',
      expect.objectContaining({ status: 'draft', publishedAt: at, version: 1 }),
    );
    button(root, 'Schedule').click();
    await settle(fixture);
    expect(root.textContent).toContain('It appears on the website on');
    expect(api.publish).not.toHaveBeenCalled();
    button(root, 'Schedule').click();
    await settle(fixture);
    expect(api.save).toHaveBeenLastCalledWith(
      'p',
      expect.objectContaining({
        status: 'published',
        publishedAt: at,
        version: 2,
        releaseMedia: [],
      }),
    );
    expect(root.textContent).toContain('Post scheduled.');
    edit(root, 'Edited scheduled post');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save).toHaveBeenLastCalledWith(
      'p',
      expect.objectContaining({ version: 3, publishedAt: at }),
    );
    button(root, 'Cancel schedule').click();
    await settle(fixture);
    expect(root.textContent).toContain('The post stays a draft and will not appear automatically.');
    button(root, 'Cancel').click();
    await settle(fixture);
    expect(api.publish).not.toHaveBeenCalled();
    button(root, 'Cancel schedule').click();
    await settle(fixture);
    button(root, 'Confirm').click();
    await settle(fixture);
    expect(api.publish).toHaveBeenCalledWith('p', false);
    expect(root.textContent).toContain('Scheduled publication canceled.');
  });

  it('retains publication and the returned version through publish followed by consecutive saves', async () => {
    const { root, fixture } = await open();
    button(root, 'Publish').click();
    await settle(fixture);
    button(root, 'Publish').click();
    await settle(fixture);
    for (const [title, version] of [
      ['First edit', 2],
      ['Second edit', 3],
    ] as const) {
      edit(root, title);
      await settle(fixture);
      button(root, 'Save and publish').click();
      await settle(fixture);
      expect(api.save).toHaveBeenLastCalledWith(
        'p',
        expect.objectContaining({ version, publishedAt: '2026-01-02T10:00:00+00:00' }),
      );
    }
  });

  it('keeps a live draft after clearing its required publication date, then recovers on correction', async () => {
    api.get.mockReturnValueOnce(
      of({ ...post, status: 'published' as const, publishedAt: '2026-01-02T10:00:00+00:00' }),
    );
    const { root, fixture } = await open();
    const date = root.querySelector<HTMLInputElement>('.publication-time input');
    if (date === null) throw new Error('Missing publication field');
    date.value = '';
    date.dispatchEvent(new Event('input'));
    await settle(fixture);
    button(root, 'Save and publish').click();
    await settle(fixture);
    expect(api.save).not.toHaveBeenCalled();
    expect(date.getAttribute('aria-invalid')).toBe('true');
    expect(root.textContent).toContain('A published post needs a publication date.');
    date.value = '2026-01-02T10:00';
    date.dispatchEvent(new Event('input'));
    await settle(fixture);
    button(root, 'Save and publish').click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(root.textContent).not.toContain('A published post needs a publication date.');
  });

  it('refuses an incomplete native date input instead of treating it as publish now', async () => {
    const { root, fixture } = await open();
    const date = root.querySelector<HTMLInputElement>('.publication-time input');
    if (date === null) throw new Error('Missing publication field');
    Object.defineProperty(date, 'validity', { value: { badInput: true } });
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save).not.toHaveBeenCalled();
    expect(root.textContent).toContain('Enter a valid date and time.');
  });

  it('offers no date or publication action without blog.publish and preserves the existing instant on save', async () => {
    allowed = ['blog.read', 'blog.write'];
    api.get.mockReturnValueOnce(
      of({ ...post, status: 'published' as const, publishedAt: '2026-01-02T10:00:00+00:00' }),
    );
    const { root, fixture } = await open();
    expect(root.querySelector('.publication-time')).toBeNull();
    expect(root.textContent).not.toContain('Cancel schedule');
    edit(root, 'An editorial change');
    await settle(fixture);
    button(root, 'Save and publish').click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledWith(
      'p',
      expect.objectContaining({ status: 'published', publishedAt: '2026-01-02T10:00:00+00:00' }),
    );
    expect(api.publish).not.toHaveBeenCalled();
  });

  it.each(['page', 'post'] as const)(
    'uses language workflow for a saved %s and retains the post date',
    async kind => {
      api.get.mockReturnValue(of({ ...post, kind }));
      const { root } = await open('p', 1);
      expect(root.querySelector('bx-language-strip')).not.toBeNull();
      expect(root.querySelectorAll('.publication-time')).toHaveLength(kind === 'post' ? 1 : 0);
      expect(
        Array.from(root.querySelectorAll('.editor-toolbar button')).map(item =>
          item.textContent?.trim(),
        ),
      ).toEqual(['Save', 'Move to trash']);
    },
  );

  it('uses the configured default when no category is selected', async () => {
    taxonomyCategories = [
      {
        id: 'default-from-server',
        kind: 'category',
        parentId: null,
        sortOrder: 0,
        depth: 0,
        translations: [{ locale: 'en', name: 'Renamed category', slug: 'renamed' }],
        postCount: 0,
        childCount: 0,
        isDefault: true,
        paths: {},
        missingAncestors: {},
      },
    ];
    const { root, fixture } = await open(null);
    jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const checkbox = root.querySelector<HTMLInputElement>(
      'section[aria-labelledby="blog-categories"] input[type="checkbox"]',
    );
    if (checkbox === null) throw new Error('Missing category choice');
    expect(checkbox.checked).toBe(true);
    checkbox.click();
    edit(root, 'New post');
    const slug = root.querySelectorAll<HTMLInputElement>('.translation input')[1];
    const body = root.querySelector<HTMLTextAreaElement>('bx-markdown-editor textarea');
    if (slug === undefined || body === null) throw new Error('Missing post fields');
    slug.value = 'new-post';
    slug.dispatchEvent(new Event('input'));
    body.value = 'New body';
    body.dispatchEvent(new Event('input'));
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ categoryIds: ['default-from-server'], tagIds: [] }),
    );
  });

  it.each([
    ['post', true],
    ['page', false],
  ] as const)(
    'handles a manually cleared slug for a new %s (refused: %s)',
    async (kind, refused) => {
      const { root, fixture } = await open(null, null, kind);
      jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      if (kind === 'page') {
        button(root, 'Add block').click();
        await settle(fixture);
      }
      edit(root, 'Title without slug');
      await settle(fixture);
      const slug = root.querySelectorAll<HTMLInputElement>('.translation input')[1];
      if (slug === undefined) throw new Error('Missing slug');
      slug.value = '';
      slug.dispatchEvent(new Event('input', { bubbles: true }));
      const body = root.querySelector<HTMLTextAreaElement>(
        kind === 'page' ? 'bx-block-editor textarea' : 'bx-blog-body-editor textarea',
      );
      if (body === null) throw new Error('Missing body field');
      body.value = 'Body';
      body.dispatchEvent(new Event('input'));
      await settle(fixture);
      button(root, 'Save').click();
      await settle(fixture);
      if (refused) {
        expect(api.save).not.toHaveBeenCalled();
        expect(root.querySelector('[role="alert"]')?.textContent).toContain(
          'Check every translation',
        );
      } else {
        expect(api.save.mock.calls[0]?.[1].translations[0]?.slug).toMatch(/^content-[0-9a-f-]+$/);
      }
    },
  );

  it('leaves new posts uncategorized when the former default is absent', async () => {
    taxonomyCategories = [
      {
        id: 'ordinary-category',
        kind: 'category',
        parentId: null,
        sortOrder: 0,
        depth: 0,
        translations: [{ locale: 'en', name: 'Default', slug: 'default' }],
        postCount: 0,
        childCount: 0,
        isDefault: false,
        paths: {},
        missingAncestors: {},
      },
    ];
    const { root } = await open(null);
    expect(
      root.querySelector<HTMLInputElement>(
        'section[aria-labelledby="blog-categories"] input[type="checkbox"]',
      )?.checked,
    ).toBe(false);
    expect(api.save).not.toHaveBeenCalled();
  });
  it('switches sidebar language without losing drafts or changing whole-post publication', async () => {
    const { root, fixture } = await open();
    edit(root, 'An English draft');
    await settle(fixture);
    const language = root.querySelector<HTMLSelectElement>('.translation-language select');
    if (language === null) throw new Error('Missing content-language selector');
    language.value = 'de';
    language.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(fixture);
    expect(button(root, 'Deutsch').getAttribute('aria-selected')).toBe('true');
    edit(root, 'Ein deutscher Entwurf');
    await settle(fixture);
    button(root, 'English').click();
    await settle(fixture);
    expect(language.value).toBe('en');
    expect(root.querySelector<HTMLInputElement>('bx-tab:not([hidden]) input')?.value).toBe(
      'An English draft',
    );
    expect(root.textContent).toContain('Publication applies to the whole post');
    expect(button(root, 'Publish').disabled).toBe(true);
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledWith(
      'p',
      expect.objectContaining({
        status: 'draft',
        translations: [
          expect.objectContaining({ title: 'An English draft', seoTitle: 'Keep SEO' }),
          expect.objectContaining({ locale: 'de', title: 'Ein deutscher Entwurf' }),
        ],
      }),
    );
    expect(api.publish).not.toHaveBeenCalled();
    expect(root.querySelector('[role="status"]')?.textContent?.trim()).toBe('Content saved.');
    edit(root, 'Changed after saving');
    await settle(fixture);
    expect(root.querySelector('[role="status"]')?.textContent?.trim()).toBe('Unsaved changes');
  });
  it('preserves both language tabs on save and publishes only the saved post after confirmation', async () => {
    const { root, fixture } = await open();
    edit(root, 'Edited English');
    button(root, 'Deutsch').click();
    await settle(fixture);
    edit(root, 'Edited German');
    await settle(fixture);
    expect(button(root, 'Publish').disabled).toBe(true);
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledWith(
      'p',
      expect.objectContaining({
        status: 'draft',
        translations: [
          expect.objectContaining({ title: 'Edited English', seoTitle: 'Keep SEO' }),
          expect.objectContaining({ locale: 'de', title: 'Edited German' }),
        ],
      }),
    );
    button(root, 'Publish').click();
    await settle(fixture);
    expect(api.publish).not.toHaveBeenCalled();
    button(root, 'Publish').click();
    await settle(fixture);
    expect(api.publish).toHaveBeenCalledWith('p', true, []);
    expect(root.querySelector('.editor-toolbar [role=status]')?.textContent?.trim()).toBe(
      'Post published. This post is published. Saving changes updates the website immediately.',
    );
    button(root, 'Unpublish').click();
    await settle(fixture);
    button(root, 'Confirm').click();
    await settle(fixture);
    expect(api.publish).toHaveBeenLastCalledWith('p', false);
  });
  it('blocks duplicate saves and retains edited text after a failed request without server text', async () => {
    const pending = new Subject<AdminBlogPost>();
    jest.spyOn(api, 'save').mockReturnValue(pending);
    const { root, fixture } = await open();
    edit(root, 'Keep this title');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    root.querySelector<HTMLButtonElement>('button[type=submit]')?.click();
    await settle(fixture);
    expect(api.save).toHaveBeenCalledTimes(1);
    pending.error(new Error('private-canary-server-text'));
    await settle(fixture);
    expect(root.querySelector<HTMLInputElement>('bx-tab:not([hidden]) input')?.value).toBe(
      'Keep this title',
    );
    expect(root.textContent).not.toContain('private-canary');
    expect(button(root, 'Publish').disabled).toBe(true);
  });
  it.each(['page', 'post'] as const)(
    'focuses the conflict notice and keeps a conflicting %s draft until confirmed reload',
    async kind => {
      jest.spyOn(api, 'get').mockReturnValue(of({ ...post, kind }));
      jest
        .spyOn(api, 'save')
        .mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'version_conflict' })));
      const { root, fixture } = await open('p', null, kind);
      edit(root, 'My local draft');
      await settle(fixture);
      button(root, 'Save').click();
      await settle(fixture);
      const input = (): HTMLInputElement | null =>
        root.querySelector<HTMLInputElement>('bx-tab:not([hidden]) input');
      expect(input()?.value).toBe('My local draft');
      expect(root.textContent).toContain('Someone else changed this text');
      const notice = root.querySelector<HTMLElement>('.save-error');
      expect(notice?.querySelector('[role="alert"]')?.textContent).toContain('Nothing was saved');
      expect(document.activeElement).toBe(notice);
      expect(root.querySelector('.editor-toolbar')?.nextElementSibling).toBe(notice);
      expect(api.save).toHaveBeenCalledWith('p', expect.objectContaining({ version: 1 }));
      button(root, 'Reload current text').click();
      await settle(fixture);
      expect(api.get).toHaveBeenCalledTimes(1);
      button(root, 'Keep editing').click();
      await settle(fixture);
      expect(input()?.value).toBe('My local draft');
      jest.spyOn(api, 'get').mockReturnValueOnce(
        of({
          ...post,
          version: 2,
          translations: [{ ...translation, title: 'Another editor saved' }],
        }),
      );
      button(root, 'Reload current text').click();
      await settle(fixture);
      button(root, 'Discard changes').click();
      await settle(fixture);
      expect(input()?.value).toBe('Another editor saved');
      expect(root.textContent).not.toContain('Someone else changed this text');
      edit(root, 'Reviewed and edited');
      await settle(fixture);
      button(root, 'Save').click();
      await settle(fixture);
      expect(api.save).toHaveBeenLastCalledWith('p', expect.objectContaining({ version: 2 }));
    },
  );
  it.each(['confirm', 'cancel', 'forbidden'] as const)(
    'routes a refused live save through image confirmation (%s) and preserves the submitted form',
    async action => {
      const image = FAKE_MEDIA[0];
      if (!image) throw new Error('Missing media fixture');
      const references = [
        {
          id: image.id,
          version: 7,
          state: 'releasable',
          usedIn: [{ place: 'teaser' }],
          asset: null,
        },
      ];
      allowed = allowed.filter(permission => permission !== 'media.publish');
      if (action !== 'forbidden') allowed.push('media.publish');
      api.get.mockReturnValueOnce(
        of({ ...post, status: 'published', publishedAt: '2026-01-02T10:00:00Z' }),
      );
      api.save.mockReturnValueOnce(throwError(() => new ApiError(422, { references })));
      const { root, fixture } = await open();
      edit(root, 'Keep my live correction');
      await settle(fixture);
      const values = (): string[] =>
        [
          ...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
            'form input, form textarea, form select',
          ),
        ].map(field => field.value);
      const formValues = values();
      button(root, 'Save and publish').click();
      await settle(fixture);
      const dialog = root.querySelector('bx-publish-dialog dialog[open]');
      expect(dialog).not.toBeNull();
      expect(dialog?.textContent).toContain('Release images and save?');
      expect(dialog?.textContent).toContain('Your changes use images that are not released yet.');
      expect(root.textContent).not.toContain('Check every translation');
      expect(api.save).toHaveBeenCalledTimes(1);
      const original = api.save.mock.calls[0]?.[1];
      if (action === 'confirm') {
        button(root, 'Save with 1 image').click();
        await settle(fixture);
        expect(api.save).toHaveBeenLastCalledWith('p', {
          ...original,
          releaseMedia: [{ id: image.id, version: 7 }],
        });
        expect(root.querySelector('.editor-toolbar [role=status]')?.textContent).toContain(
          'Content saved. 1 image released.',
        );
      } else {
        if (action === 'forbidden') {
          expect(dialog?.textContent).toContain(
            'Images can be released by: Administration, Editorial.',
          );
          expect(dialog?.textContent).toContain('Your changes stay in the editor.');
          expect(
            [...(dialog?.querySelectorAll('footer button') ?? [])].map(item =>
              item.textContent?.trim(),
            ),
          ).toEqual(['Close']);
        }
        button(root, action === 'forbidden' ? 'Close' : 'Cancel').click();
        await settle(fixture);
        expect(api.save).toHaveBeenCalledTimes(1);
        expect(root.querySelector('bx-publish-dialog dialog[open]')).toBeNull();
        expect(root.querySelector<HTMLInputElement>('bx-tab:not([hidden]) input')?.value).toBe(
          'Keep my live correction',
        );
        expect(values()).toEqual(formValues);
        expect(button(root, 'Save and publish').disabled).toBe(false);
      }
      expect(api.publish).not.toHaveBeenCalled();
    },
  );
  it.each([false, true])(
    'shows the field notice for refused trash images and keeps unrelated validation feedback (%s)',
    async mixed => {
      const image = FAKE_MEDIA[0];
      if (!image) throw new Error('Missing media fixture');
      mediaApi.get.mockReturnValue(of({ ...image, trashed: true }));
      api.get.mockReturnValueOnce(
        of({
          ...post,
          kind: 'page',
          blocks: [
            {
              id: 'image-block',
              type: 'text',
              version: 1,
              shared: { image: image.id },
              translations: { en: { body: 'Body' } },
              omittedIn: [],
            },
          ],
        }),
      );
      api.save.mockReturnValueOnce(
        throwError(
          () =>
            new ApiError(422, {
              violations: [
                { field: 'blocks.0.shared.image', code: 'invalid_media' },
                ...(mixed ? [{ field: 'translations.0.title', code: 'too_long' as const }] : []),
              ],
            }),
        ),
      );
      const { root, fixture } = await open('p', 0, 'page');
      edit(root, 'Keep my correction');
      await settle(fixture);
      button(root, 'Save').click();
      await settle(fixture);
      expect(api.save).toHaveBeenCalledTimes(1);
      expect(root.textContent).toContain('This file is in the trash.');
      expect(root.textContent).not.toContain('This image cannot be used.');
      expect(root.textContent?.includes('Check every translation')).toBe(mixed);
    },
  );

  it('keeps the validation message for a live save without reference feedback', async () => {
    api.get.mockReturnValueOnce(
      of({ ...post, status: 'published', publishedAt: '2026-01-02T10:00:00Z' }),
    );
    api.save.mockReturnValueOnce(throwError(() => new ApiError(422)));
    const { root, fixture } = await open();
    edit(root, 'Keep my correction');
    await settle(fixture);
    button(root, 'Save and publish').click();
    await settle(fixture);
    expect(root.querySelector('bx-publish-dialog dialog[open]')).toBeNull();
    expect(root.textContent).toContain('Check every translation');
  });
  it('publishes the checked images with the post, refreshes the badge and appends the released count', async () => {
    const image = FAKE_MEDIA[0];
    if (!image) throw new Error('Missing media fixture');
    const id = image.id;
    const protectedImage: MediaAsset = { ...image, version: 7, releaseState: 'protected' };
    allowed.push('media.publish');
    api.get.mockReturnValueOnce(of({ ...post, teaserMediaId: id }));
    api.publish.mockReturnValueOnce(
      of({ ...post, version: 2, status: 'published', teaserMediaId: id }),
    );
    mediaApi.get
      .mockReturnValueOnce(of(protectedImage))
      .mockReturnValueOnce(of({ ...protectedImage, version: 8, releaseState: 'public' }));
    api.publicationCheck.mockReturnValueOnce(
      of({
        references: [
          { id, version: 7, state: 'releasable', usedIn: [{ place: 'teaser' }], asset: null },
        ],
        releasableBy: ['ROLE_ADMIN'],
        limit: 200,
        truncated: false,
      }),
    );
    const { root, fixture } = await open();
    button(root, 'Publish').click();
    await settle(fixture);
    expect(api.publicationCheck).toHaveBeenCalledWith('p', undefined);
    expect(api.publish).not.toHaveBeenCalled();
    button(root, 'Publish with 1 image').click();
    await settle(fixture);
    expect(api.publish).toHaveBeenCalledWith('p', true, [{ id, version: 7 }]);
    expect(root.querySelector('.teaser bx-badge')?.textContent?.trim()).toBe('Released');
    expect(root.querySelector('.editor-toolbar [role=status]')?.textContent?.trim()).toBe(
      'Post published. 1 image released. This post is published. Saving changes updates the website immediately.',
    );
  });
  it('ignores malformed readiness fields and never renders arbitrary server text', async () => {
    api.save.mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(422, {
            violations: [
              { field: 'bodyMarkdown.xx.PRIVATE-NAME', code: 'invalid' },
              { field: 'teaserMediaId.PRIVATE-PATH', code: 'invalid' },
            ],
          }),
      ),
    );
    const { root, fixture } = await open();
    edit(root, 'Preserved');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    expect(root.querySelector('bx-publish-dialog dialog[open]')).toBeNull();
    expect(root.textContent).toContain('Check every translation');
    expect(root.textContent).not.toContain('PRIVATE-');
    expect(root.querySelector<HTMLInputElement>('bx-tab:not([hidden]) input')?.value).toBe(
      'Preserved',
    );
  });
  it('offers a read-only editor without write, publication, deletion or media requests', async () => {
    allowed = ['blog.read'];
    const { root } = await open();
    expect(
      Array.from(root.querySelectorAll('button')).map(item => item.textContent?.trim()),
    ).not.toEqual(expect.arrayContaining(['Save', 'Publish', 'Move to trash', 'Choose image']));
    for (const label of ['Move to trash', 'Restore', 'Delete permanently']) {
      expect(
        Array.from(root.querySelectorAll('button')).some(
          item => item.textContent?.trim() === label,
        ),
      ).toBe(false);
    }
    expect(root.querySelector<HTMLInputElement>('bx-tab:not([hidden]) input')?.disabled).toBe(true);
    expect(api.save).not.toHaveBeenCalled();
    expect(root.querySelector('bx-media-picker')).toBeNull();
  });
  it('loads neither post nor categories without blog.read', async () => {
    allowed = [];
    await open();
    expect(api.get).not.toHaveBeenCalled();
    expect(api.categories).not.toHaveBeenCalled();
  });
  it('rejects invalid translations locally and preserves content after API validation fails', async () => {
    const { root, fixture } = await open();
    edit(root, ' ');
    await settle(fixture);
    button(root, 'Save').click();
    await settle(fixture);
    expect(api.save).not.toHaveBeenCalled();
    edit(root, 'Retry title');
    await settle(fixture);
    jest.spyOn(api, 'save').mockReturnValue(throwError(() => new ApiError(422)));
    button(root, 'Save').click();
    await settle(fixture);
    expect(root.textContent).toContain('Check every translation');
    expect(root.querySelector<HTMLInputElement>('bx-tab:not([hidden]) input')?.value).toBe(
      'Retry title',
    );
  });
  describe('a page of blocks', () => {
    it('keeps picker submits inside the block editor', async () => {
      allowed.push('media.read');
      api.get.mockReturnValue(of(blockPage));
      const { root } = await open('p', 1, 'page');
      expectLocalSubmit(find(root, 'bx-block-editor bx-media-picker'));
    });

    const blockPage: AdminBlogPost = {
      ...post,
      kind: 'page',
      translations: post.translations.map(row => ({ ...row, bodyMarkdown: '' })),
      blocks: [
        {
          id: 'b1',
          type: 'text',
          version: 1,
          shared: {},
          translations: { en: { body: 'Old text' } },
          omittedIn: ['de'],
        },
      ],
    };
    function body(root: HTMLElement): HTMLTextAreaElement {
      const field = root.querySelector<HTMLTextAreaElement>('bx-block-editor textarea');
      if (field === null) throw new Error('Missing block text');
      return field;
    }

    it('names a block that starts later in the shared publish dialog lead', async () => {
      const at = new Date(Date.now() + 2 * 86_400_000).toISOString();
      api.get.mockReturnValue(
        of({
          ...blockPage,
          blocks: (blockPage.blocks ?? []).map(block => ({ ...block, visibleFrom: at })),
        }),
      );
      const { root, fixture } = await open('p');
      button(root, 'Publish').click();
      await settle(fixture);
      expect(root.querySelector('bx-publish-dialog dialog[open] .body')?.textContent).toMatch(
        /The website shows block "[^"]+" from /,
      );
      expect(api.publish).not.toHaveBeenCalled();
    });

    it('shows the block list instead of the Markdown body and saves the blocks with the page', async () => {
      api.get.mockReturnValue(of(blockPage));
      const { root, fixture } = await open('p', 1);
      expect(root.querySelector('bx-blog-body-editor')).toBeNull();
      expect(body(root).value).toBe('Old text');
      body(root).value = 'New text';
      body(root).dispatchEvent(new Event('input'));
      await settle(fixture);
      expect(root.textContent).toContain('Unsaved changes');
      button(root, 'Save').click();
      await settle(fixture);
      const change = api.save.mock.calls[0]?.[1];
      expect(change?.blocks).toEqual([
        {
          id: 'b1',
          type: 'text',
          version: 1,
          shared: {},
          translations: { en: { body: 'New text' } },
          omittedIn: ['de'],
          visibleFrom: null,
          visibleUntil: null,
        },
      ]);
      expect(change?.translations.every(row => row.bodyMarkdown === '')).toBe(true);
    });

    it('keeps the old Markdown editor for a page that has only a body and never for a post', async () => {
      api.get.mockReturnValue(of({ ...blockPage, blocks: [], translations: post.translations }));
      expect((await open('p', 1)).root.querySelector('bx-block-editor')).toBeNull();
    });

    it('refuses a page without blocks and body at the block list, before and after the server', async () => {
      api.get.mockReturnValue(of({ ...blockPage, blocks: [] }));
      const { root, fixture } = await open('p', 1);
      button(root, 'Save').click();
      await settle(fixture);
      expect(api.save).not.toHaveBeenCalled();
      expect(root.querySelector('bx-block-editor .error')?.textContent).toContain(
        'at least one block',
      );
      expect(document.activeElement).toBe(root.querySelector('bx-block-editor .error'));
      button(root, 'Add block').click();
      await settle(fixture);
      jest.spyOn(api, 'save').mockReturnValue(
        throwError(
          () =>
            new ApiError(422, {
              code: 'validation',
              violations: [{ field: 'blocks', code: 'required' }],
            }),
        ),
      );
      button(root, 'Save').click();
      await settle(fixture);
      expect(root.querySelector('bx-block-editor .error')?.textContent).toContain(
        'at least one block',
      );
    });

    it('uses the server upgrade state for staged, committed and never-body pages', async () => {
      const read = new BehaviorSubject<AdminBlogPost>({
        ...blockPage,
        translations: post.translations,
        blocksStaged: true,
      });
      api.get.mockReturnValue(read);
      const { root, fixture } = await open('p', 1);
      expect(root.textContent).toContain('keeps showing the old text');
      read.next({ ...read.value, blocksStaged: false });
      await settle(fixture);
      expect(root.querySelector('bx-block-editor')).not.toBeNull();
      expect(root.textContent).not.toContain('keeps showing the old text');
      expect(fixture.componentInstance.currentPost()?.translations).toEqual(post.translations);
      read.next({ ...blockPage, blocksStaged: false });
      await settle(fixture);
      expect(root.querySelector('bx-block-editor')).not.toBeNull();
      expect(root.textContent).not.toContain('keeps showing the old text');
      read.complete();
    });

    it('shows a refused value at its field and keeps the edit', async () => {
      api.get.mockReturnValue(of(blockPage));
      const { root, fixture } = await open('p', 1);
      jest.spyOn(api, 'save').mockReturnValue(
        throwError(
          () =>
            new ApiError(422, {
              code: 'validation',
              violations: [{ field: 'blocks.0.translations.en.body', code: 'too_long' }],
            }),
        ),
      );
      button(root, 'Save').click();
      await settle(fixture);
      expect(root.querySelector('bx-block-editor .error')?.textContent).toContain('too long');
      expect(body(root).value).toBe('Old text');
    });
  });
});

describe('visibility period', () => {
  it('maps saved item boundaries back to the request without changing the instants', () => {
    const period = { visibleFrom: '2031-11-18T09:00:00+00:00', visibleUntil: null };
    expect(blogChange(blogModel({ ...post, ...period }), post)).toMatchObject(period);
  });
  it('blocks a reversed item period and focuses its field without calling save', async () => {
    api.get.mockReturnValue(
      of({ ...post, visibleFrom: '2031-11-18T09:00:00Z', visibleUntil: '2031-11-17T09:00:00Z' }),
    );
    const { root, fixture } = await open();
    await fixture.componentInstance.save();
    await settle(fixture);
    expect(api.save).not.toHaveBeenCalled();
    expect(root.ownerDocument.activeElement).toBe(
      root.querySelector('bx-visibility-period .until input'),
    );
    expect(root.textContent).toContain('Choose a time after "Visible from".');
  });
  it('shows the stored period to a writer without publish permission and omits controls and write fields', async () => {
    allowed = allowed.filter(permission => permission !== 'blog.publish');
    api.get.mockReturnValue(
      of({ ...post, publicationState: 'expired', visibleUntil: '2000-01-01T09:00:00Z' }),
    );
    const { root, fixture } = await open();
    expect(root.querySelector('bx-visibility-period')).toBeNull();
    expect(root.textContent).toContain('Not visible since');
    expect(root.querySelector('#blog-publication + bx-badge')?.textContent).toContain('Expired');
    await fixture.componentInstance.save();
    expect(api.save.mock.calls[0]?.[1]).not.toHaveProperty('visibleUntil');
    expect(api.save.mock.calls[0]?.[1]).not.toHaveProperty('visibleFrom');
  });
  it('maps a server period violation to its input and keeps the stored status line until a successful save', async () => {
    api.get.mockReturnValue(of({ ...post, visibleUntil: '2031-11-18T09:00:00Z' }));
    const { root, fixture } = await open();
    const line = root.querySelector(
      '[aria-labelledby="blog-publication"] [role="status"]',
    )?.textContent;
    const field = root.querySelector<HTMLInputElement>('bx-visibility-period .until input');
    if (field === null) throw new Error('Missing period end');
    field.value = '2032-11-18T09:00';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(fixture);
    expect(fixture.componentInstance.hasChanges()).toBe(true);
    expect(
      root.querySelector('[aria-labelledby="blog-publication"] [role="status"]')?.textContent,
    ).toBe(line);
    api.save.mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(422, { violations: [{ field: 'visibleUntil', code: 'not_after_from' }] }),
      ),
    );
    await fixture.componentInstance.save();
    await settle(fixture);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(root.ownerDocument.activeElement).toBe(field);
  });
});

it('blocks an incomplete period before saving and includes that edit in the leave guard', async () => {
  const { root, fixture } = await open();
  button(root, 'Set period').click();
  await settle(fixture);
  const field = root.querySelector<HTMLInputElement>('bx-visibility-period .from input');
  if (field === null) throw new Error('Missing period start');
  Object.defineProperty(field, 'validity', { value: { badInput: true } });
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(fixture);
  expect(fixture.componentInstance.hasChanges()).toBe(true);
  await fixture.componentInstance.save();
  await settle(fixture);
  expect(api.save).not.toHaveBeenCalled();
  expect(root.ownerDocument.activeElement).toBe(field);
});

it('schedules images with the saved date and reports no image as already released', async () => {
  const id = '00000000-0000-4000-8000-000000000101';
  allowed.push('media.publish');
  const at = '2099-03-04T10:30:00Z';
  api.get.mockReturnValueOnce(of({ ...post, publishedAt: at }));
  api.publicationCheck.mockReturnValueOnce(
    of({
      references: [
        {
          id,
          version: 8,
          state: 'releasable',
          asset: null,
          usedIn: [{ place: 'teaser' }],
        },
      ],
      releasableBy: ['ROLE_ADMIN'],
      limit: 200,
      truncated: false,
    }),
  );
  api.save.mockReturnValueOnce(
    of({ ...post, status: 'published', publishedAt: at, publicationState: 'scheduled' }),
  );
  const { root, fixture } = await open();
  button(root, 'Schedule').click();
  await settle(fixture);
  button(root, 'Schedule with 1 image').click();
  await settle(fixture);
  expect(api.save).toHaveBeenCalledWith(
    'p',
    expect.objectContaining({
      status: 'published',
      publishedAt: at,
      version: 1,
      releaseMedia: [{ id, version: 8 }],
    }),
  );
  expect(root.querySelector('.editor-toolbar [role=status]')?.textContent?.trim()).toBe(
    'Post scheduled.',
  );
  expect(api.publish).not.toHaveBeenCalled();
});

it('shows a scheduler failure beside the current translation and in the language row', async () => {
  const { root } = await open('p', null, 'post', undefined, undefined, 'alt_missing');
  const warnings = [...root.querySelectorAll('bx-alert')].map(item => item.textContent ?? '');
  expect(warnings.filter(text => text.includes('Scheduled publication failed:'))).toHaveLength(2);
  expect(root.textContent).not.toContain('alt_missing');
});

it.each([
  ['scheduled', ['Scheduled', 'Not published on time']],
  ['published', ['Published', 'Not published on time']],
] as const)(
  'says beside the state %s that a planned language never came (issue 3055)',
  async (publicationState, badges) => {
    const at = '2031-03-04T09:00:00Z';
    managedRows = [
      {
        locale: 'en',
        state: 'scheduled',
        version: 1,
        hasTranslation: true,
        publishAt: at,
        publishedAt: null,
        overdue: true,
        unpublishedChanges: false,
        transitions: ['draft'],
      },
    ];
    api.get.mockReturnValue(
      of({
        ...post,
        status: 'published',
        publishedAt: at,
        publicationState,
        languageStates: managedRows,
      }),
    );
    const { root } = await open();
    const section = root.querySelector('[aria-labelledby="blog-publication"]');
    expect(
      [...(section?.querySelectorAll('bx-badge') ?? [])]
        .slice(0, 2)
        .map(badge => badge.textContent?.trim()),
    ).toEqual(badges);
    expect(root.querySelector('li bx-alert')?.textContent).toContain(
      'should have been published on',
    );
  },
);

it.each(['page', 'post'])('names and explains the description and image for a %s', async kind => {
  const { root } = await open(null, null, kind);
  const text = root.textContent ?? '';
  expect(text).toContain(kind === 'page' ? 'Short description' : 'Teaser');
  expect(text).toContain('Up to 300 characters.');
  expect(text).toContain(kind === 'page' ? 'Page image' : 'Teaser image');
  expect(text).toContain(
    kind === 'page'
      ? 'Shown at the top of the page and on its card in overviews.'
      : 'Shown at the top of the post and on its card in overviews.',
  );
});

it.each(
  SUPPORTED_LOCALES.flatMap(locale =>
    (['page', 'post'] as const).map(kind => [locale, kind] as const),
  ),
)('%s names the immediate publication when saving a legacy live %s', async (locale, kind) => {
  api.get.mockReturnValueOnce(
    of({
      ...post,
      kind,
      status: 'published',
      publishedAt: '2026-01-02T10:00:00Z',
    }),
  );
  const { root, fixture } = await open('p', null, kind);
  await TestBed.inject(AdminLanguage).follow(locale);
  await settle(fixture);
  const text = TestBed.inject(AdminTranslationLoader);
  const catalogue = await text.getTranslation(locale);
  const admin = catalogue['admin'] as Record<string, Record<string, string>>;
  expect(root.querySelector('.editor-toolbar button[type="submit"]')?.textContent?.trim()).toBe(
    admin['contentPublish']?.['saveAndPublish'],
  );
  const pages = admin['pages'] as unknown as { editor: Record<string, string> };
  const warning = kind === 'page' ? pages.editor['liveWarning'] : admin['blog']?.['liveWarning'];
  expect(root.querySelector('.website-status')?.textContent).toContain(warning);
  button(root, admin['contentPublish']?.['saveAndPublish'] ?? '').click();
  await settle(fixture);
  expect(api.save).toHaveBeenCalledWith('p', expect.objectContaining({ status: 'published' }));
  expect(languageApi.change).not.toHaveBeenCalled();
  expect(root.querySelector('.editor-toolbar [role=status]')?.textContent?.trim()).toBe(
    [pages.editor['saved'], warning].join(' '),
  );
});

describe('editor trash lifecycle', () => {
  interface EditorActions
    extends Pick<AdminBlogEditor, 'save' | 'currentPost' | 'hasChanges' | 'isBusy'> {
    prepareLifecycle(action: 'move' | 'purge'): void;
    act(): Promise<void>;
    restore(): Promise<void>;
    readonly model: () => unknown;
    markPeriodDirty(): void;
    readonly confirming: {
      (): 'withdraw' | 'move' | 'purge' | null;
      set(value: 'withdraw' | 'move' | 'purge' | null): void;
    };
    setPeriod(side: 'visibleFrom' | 'visibleUntil', value: string | null): void;
    category(id: string, checked: boolean): void;
    tags(change: { ids?: readonly string[]; names?: readonly string[] }): void;
    suggestSlug(locale: Locale, title: string): void;
    clearImage(): void;
    image(item: MediaAsset): void;
    requestPublication(): Promise<void>;
    publishWithImages(media: readonly never[]): Promise<void>;
    saveWithImages(media: readonly never[]): Promise<void>;
    pendingSave: { id: string; change: BlogPostChange } | null;
    changeLanguage(locale: string): void;
  }

  const retained =
    '/content?status=trash&kind=page&q=Studio&language=de&size=50&page=2&sort=title&dir=asc';
  function toolbar(root: HTMLElement): string[] {
    return Array.from(root.querySelectorAll('.editor-toolbar button')).map(
      item => item.textContent?.trim() ?? '',
    );
  }
  it.each(['page', 'post'] as const)(
    'moves a %s only after confirmation, without permanent deletion',
    async kind => {
      const saved = {
        ...post,
        kind,
        status: 'published' as const,
        publishedAt: '2026-01-02T10:00:00Z',
      };
      api.get.mockReturnValue(of(saved));
      api.trash.mockReturnValue(of({ ...saved, version: 2, trashed: true }));
      const { root, fixture } = await open('p', null, kind);
      expect(toolbar(root)).not.toContain('Delete permanently');
      const editor = fixture.componentInstance as unknown as EditorActions;
      editor.prepareLifecycle('purge');
      await editor.act();
      editor.confirming.set('purge');
      await editor.act();
      editor.confirming.set(null);
      expect(api.remove).not.toHaveBeenCalled();
      button(root, 'Move to trash').click();
      await settle(fixture);
      expect(root.querySelector('dialog[open]')?.textContent).toContain(
        '"English title" goes offline immediately and can be restored from the trash.',
      );
      button(root, 'Cancel').click();
      await settle(fixture);
      expect(api.trash).not.toHaveBeenCalled();
      button(root, 'Move to trash').click();
      await settle(fixture);
      button(root.querySelector('dialog[open]') ?? root, 'Move to trash').click();
      await settle(fixture);
      expect(api.trash).toHaveBeenCalledTimes(1);
      expect(api.trash).toHaveBeenCalledWith('p', 1);
      expect(api.remove).not.toHaveBeenCalled();
      expect(fixture.componentInstance.currentPost()?.trashed).toBe(true);
      expect(toolbar(root)).toEqual(['Restore', 'Delete permanently']);
    },
  );

  it('guards dirty and pending actions and retains fields after cancellation or refusal', async () => {
    const response = new Subject<AdminBlogPost>();
    api.trash.mockReturnValue(response);
    const { root, fixture } = await open();
    const editor = fixture.componentInstance as unknown as EditorActions;
    button(root, 'Move to trash').click();
    await settle(fixture);
    button(root, 'Cancel').click();
    edit(root, 'Keep these changes');
    await settle(fixture);
    expect(button(root, 'Move to trash').disabled).toBe(true);
    editor.prepareLifecycle('move');
    await editor.act();
    expect(api.trash).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLInputElement>('.translation input')?.value).toBe(
      'Keep these changes',
    );
    edit(root, 'English title');
    await settle(fixture);
    button(root, 'Move to trash').click();
    await settle(fixture);
    button(root.querySelector('dialog[open]') ?? root, 'Move to trash').click();
    await editor.act();
    expect(api.trash).toHaveBeenCalledTimes(1);
    response.error(new ApiError(403));
    await settle(fixture);
    expect(root.textContent).toContain('permission');
    expect(editor.currentPost()?.trashed).not.toBe(true);
    expect(root.querySelector<HTMLInputElement>('.translation input')?.value).toBe('English title');
    expect(editor.isBusy()).toBe(false);
  });

  it.each(['page', 'post'] as const)(
    'keeps a trashed %s read-only for a fully privileged account, including direct handlers',
    async kind => {
      allowed.push('content.publish', 'content.language.manage', 'media.publish');
      api.get.mockReturnValue(
        of({
          ...post,
          kind,
          trashed: true,
          teaserMediaId: 'kept-image',
          ...(kind === 'page'
            ? {
                blocks: [
                  {
                    id: 'b',
                    type: 'text',
                    version: 1,
                    shared: {},
                    translations: { en: { body: 'Stored block' } },
                    omittedIn: [],
                  },
                ],
              }
            : {}),
        }),
      );
      const { root, fixture } = await open('p', 1, kind);
      const editor = fixture.componentInstance as unknown as EditorActions;
      expect(root.textContent).toContain('This content is in the trash and cannot be edited.');
      expect(toolbar(root)).toEqual(['Restore', 'Delete permanently']);
      expect(root.querySelector<HTMLInputElement>('.translation input')?.disabled).toBe(true);
      if (kind === 'post') {
        expect(root.querySelector<HTMLInputElement>('.publication-time input')?.disabled).toBe(
          true,
        );
      }
      expect(root.querySelector(':scope > bx-media-picker')).toBeNull();
      const child = fixture.debugElement.query(
        By.directive(kind === 'page' ? BlockEditor : BlogBodyEditor),
      );
      expect((child.componentInstance as BlockEditor | BlogBodyEditor).disabled()).toBe(true);
      const before = JSON.stringify(editor.model());
      const strip = fixture.debugElement.query(By.directive(LanguageStrip)).componentInstance as {
        disabled: () => boolean;
        rows: () => readonly AdminLanguageState[];
        choose: (row: AdminLanguageState, to: 'published') => void;
      };
      expect(strip.disabled()).toBe(true);
      const language = strip.rows()[0];
      if (!language) throw new Error('Missing language');
      strip.choose(language, 'published');
      editor.markPeriodDirty();
      editor.setPeriod('visibleFrom', '2031-01-01T00:00:00Z');
      editor.category('other', true);
      editor.tags({ ids: ['other'], names: ['New tag'] });
      editor.suggestSlug('fr', 'Forbidden');
      editor.clearImage();
      const image = FAKE_MEDIA.find(item => item.kind === 'image');
      if (!image) throw new Error('Missing image');
      editor.image(image);
      root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
      await editor.save(undefined, true);
      await editor.requestPublication();
      await editor.publishWithImages([]);
      editor.pendingSave = { id: 'p', change: post };
      await editor.saveWithImages([]);
      editor.confirming.set('withdraw');
      await editor.act();
      editor.confirming.set(null);
      expect(JSON.stringify(editor.model())).toBe(before);
      expect(api.save).not.toHaveBeenCalled();
      expect(api.publish).not.toHaveBeenCalled();
      expect(api.publicationCheck).not.toHaveBeenCalled();
      expect(languageApi.change).not.toHaveBeenCalled();
      editor.changeLanguage('de');
      await settle(fixture);
      expect(root.querySelector<HTMLInputElement>('.translation input')?.value).toBe(
        'German title',
      );
      expect(editor.hasChanges()).toBe(false);
    },
  );

  it.each([true, false])(
    'restores to a draft, with editability owned separately by blog.write (%s)',
    async write => {
      if (!write) allowed = ['blog.read', 'blog.delete'];
      api.get.mockReturnValue(of({ ...post, trashed: true }));
      const response = new Subject<AdminBlogPost>();
      api.restore.mockReturnValue(response);
      const { root, fixture } = await open();
      const editor = fixture.componentInstance as unknown as EditorActions;
      button(root, 'Restore').click();
      await editor.restore();
      expect(api.restore).toHaveBeenCalledTimes(1);
      expect(api.restore).toHaveBeenCalledWith('p', 1);
      response.next({ ...post, version: 3, trashed: false });
      response.complete();
      await settle(fixture);
      expect(editor.currentPost()).toMatchObject({ version: 3, status: 'draft', trashed: false });
      expect(root.querySelector<HTMLInputElement>('.translation input')?.disabled).toBe(!write);
      expect(toolbar(root).includes('Save')).toBe(write);
      expect(toolbar(root)).toContain('Move to trash');
      expect(toolbar(root)).not.toContain('Delete permanently');
      expect(api.save).not.toHaveBeenCalled();
      expect(api.publish).not.toHaveBeenCalled();
      expect(languageApi.change).not.toHaveBeenCalled();
    },
  );

  it('confirms permanent deletion only in trash, retains the stored view on refusal, and returns to the list context', async () => {
    api.get.mockReturnValue(of({ ...post, trashed: true }));
    const { root, fixture } = await open('p', null, 'post', undefined, retained);
    const editor = fixture.componentInstance as unknown as EditorActions;
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    editor.prepareLifecycle('move');
    await editor.act();
    expect(api.trash).not.toHaveBeenCalled();
    button(root, 'Delete permanently').click();
    await settle(fixture);
    expect(root.querySelector('dialog[open]')?.textContent).toContain(
      'This cannot be undone: "English title", its blocks and language versions are deleted; Structure entries stay without content, and media stay.',
    );
    expect(
      button(root, 'Delete permanently').closest('bx-button')?.getAttribute('data-variant'),
    ).toBe('danger');
    button(root, 'Cancel').click();
    await settle(fixture);
    expect(api.remove).not.toHaveBeenCalled();
    button(root, 'Delete permanently').click();
    await settle(fixture);
    api.remove.mockReturnValueOnce(throwError(() => new ApiError(409)));
    button(root, 'Delete permanently').click();
    await settle(fixture);
    expect(root.querySelector('dialog[open]')).not.toBeNull();
    expect(root.querySelector('dialog[open] bx-alert')?.textContent).toContain(
      'The request could not be completed. Please try again in a moment.',
    );
    expect(editor.currentPost()?.trashed).toBe(true);
    expect(root.querySelector<HTMLInputElement>('.translation input')?.value).toBe('English title');
    expect(navigate).not.toHaveBeenCalled();
    const response = new Subject<void>();
    api.remove.mockReturnValueOnce(response);
    button(root, 'Delete permanently').click();
    await editor.act();
    expect(api.remove).toHaveBeenCalledTimes(2);
    response.next();
    response.complete();
    await settle(fixture);
    expect(api.remove).toHaveBeenLastCalledWith('p');
    expect(navigate).toHaveBeenCalledWith(['/content'], {
      queryParams: {
        status: 'trash',
        kind: 'page',
        q: 'Studio',
        language: 'de',
        size: '50',
        page: '2',
        sort: 'title',
        dir: 'asc',
        tag: null,
        notPlaced: null,
      },
    });
    expect(api.publish).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'hides and guards all lifecycle actions without blog.delete (trash=%s)',
    async trashed => {
      allowed = allowed.filter(right => right !== 'blog.delete');
      api.get.mockReturnValue(of({ ...post, trashed }));
      const { root, fixture } = await open();
      const editor = fixture.componentInstance as unknown as EditorActions;
      for (const label of ['Move to trash', 'Restore', 'Delete permanently']) {
        expect(toolbar(root)).not.toContain(label);
      }
      for (const action of ['move', 'purge'] as const) {
        editor.prepareLifecycle(action);
        expect(editor.confirming()).toBeNull();
        editor.confirming.set(action);
        await editor.act();
        editor.confirming.set(null);
      }
      await editor.restore();
      expect(api.trash).not.toHaveBeenCalled();
      expect(api.restore).not.toHaveBeenCalled();
      expect(api.remove).not.toHaveBeenCalled();
      expect(root.querySelector('dialog[open]')).toBeNull();
    },
  );
});

it('opens the first language of the site in an English administration (issue 3053)', () =>
  onGermanSite(async () => {
    const { root } = await open();
    expect(languageTabs(root)).toEqual({ names: ['Deutsch', 'English'], open: 'Deutsch' });
  }));
