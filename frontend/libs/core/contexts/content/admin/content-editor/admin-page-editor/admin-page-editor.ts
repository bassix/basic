import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  Injector,
  inject,
  inputBinding,
  outputBinding,
  resource,
  signal,
  untracked,
  ViewContainerRef,
  viewChild,
  viewChildren,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { disabled, FormField, form, validate } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  type AdminLanguageState,
  type ApiViolation,
  type BlockTypeSchema,
  BlockTypesApi,
  ContentAdministrationApi,
  type EditorContentSummary,
  type EditorPage,
  type EditorPageChange,
  EditorPagesApi,
  type EditorPageTranslation,
  MediaAdminApi,
  ModuleState,
  type PageAction,
  PageAdministrationApi,
  SiteApi,
  toApiError,
} from '@basic/api';
import {
  AccordionItem,
  AdminSaveRecovery,
  Alert,
  Badge,
  Button,
  Checkbox,
  Dialog,
  ErrorState,
  FormFieldWrapper,
  Input,
  RefusalNotice,
  Skeleton,
  Tab,
  Tabs,
  Textarea,
  ToastClearance,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type AdminBlogTerm, BlogTaxonomyApi } from '@basic/contexts/blog/api';
import { type BlockErrors, blockErrors, newBlock } from '@basic/contexts/content/blocks';
import {
  BlogCategoryChoices,
  BlogTagInput,
  blogSlug,
  LanguageStrip,
  publicationDateLabel,
  publicationTime,
  publicationTimestamp,
  unpublished,
  VisibilityPeriod,
  visibilityBoundary,
} from '@basic/contexts/content/publication';
import { type MediaAsset, MediaPicker } from '@basic/contexts/media';
import { AdminLanguage } from '@basic/features/admin-language';
import {
  AdminPageLabel,
  confirmPagePaths,
  type LeaveConfirmation,
  PagePathConfirmation,
  STARTER_ADMIN_MODULES,
} from '@basic/features/admin-layout';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import {
  editorLanguage,
  editorLanguageQuery,
  isLocale,
  LANGUAGE_NAMES,
  type Locale,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { PageLifecycle } from '../../page-list/page-lifecycle/page-lifecycle';
import { PAGE_LIST_DEFAULT, pageListView } from '../../page-list/page-list-data';
import { ContentPicker } from '../content-picker/content-picker';
import { ContentPreview } from '../content-preview/content-preview';
import {
  changedContent,
  contentChange,
  editorAddress,
  hasEntries,
  loadContent,
  moveContent,
  pageTranslationChange,
  translationModel,
  type WorkingContent,
  workingContent,
} from '../editor-data';
import { PageContentSection } from '../page-content-section/page-content-section';

import { EditorScrollClearance } from './editor-scroll-clearance';

@Component({
  selector: 'bx-admin-page-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    AdminPageActions,
    AdminSaveRecovery,
    AccordionItem,
    Alert,
    Badge,
    Button,
    Checkbox,
    ContentPicker,
    ContentPreview,
    Dialog,
    ErrorState,
    FormField,
    FormFieldWrapper,
    Input,
    PageContentSection,
    PageLifecycle,
    PagePathConfirmation,
    RouterLink,
    Skeleton,
    Tab,
    Tabs,
    Textarea,
    TranslocoPipe,
    MediaPicker,
    VisibilityPeriod,
    LanguageStrip,
    BlogCategoryChoices,
    BlogTagInput,
    ToastClearance,
    EditorScrollClearance,
  ],
  templateUrl: './admin-page-editor.html',
  styleUrl: './admin-page-editor.scss',
})
export class AdminPageEditor implements LeaveConfirmation {
  protected readonly saveFailure = new AdminSaveFailure();
  private readonly api = inject(EditorPagesApi);
  private readonly typesApi = inject(BlockTypesApi);
  private readonly taxonomy = inject(BlogTaxonomyApi);
  private readonly media = inject(MediaAdminApi);
  protected readonly session = inject(AdminSession);
  private readonly language = inject(AdminLanguage);
  private readonly route = inject(ActivatedRoute);
  protected readonly fromPosts = this.route.snapshot.queryParamMap.get('from') === 'posts';
  protected readonly fromList =
    this.fromPosts || this.route.snapshot.queryParamMap.get('from') === 'pages';
  protected readonly listPath = this.fromPosts ? '/content/posts' : '/content/pages';
  protected readonly listParams = (() => {
    const saved = new URLSearchParams(this.route.snapshot.queryParamMap.get('list') ?? '');
    const { pageSize, ...params } = pageListView(
      key => (this.fromPosts && key === 'type' ? 'post' : saved.get(key)),
      this.session.can('page.delete'),
    );
    return { ...params, size: pageSize };
  })();
  private readonly lifecycle = viewChild(PageLifecycle);
  protected readonly formerOpen = signal(false);
  protected readonly formerPaths = computed(
    () => this.page()?.translations.find(row => row.locale === this.locale())?.formerPaths ?? [],
  );
  protected readonly placeRoot = this.route.snapshot.queryParamMap.get('root') ?? 'nav:main';
  protected readonly placeParent = this.route.snapshot.queryParamMap.get('parentId');
  private readonly router = inject(Router);
  private readonly text = inject(TranslocoService);
  private readonly label = inject(AdminPageLabel);
  private readonly toast = inject(ToastService);
  private readonly refusal = inject(RefusalNotice);
  private readonly destroy = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly sections = viewChildren(PageContentSection);
  private readonly pathConfirmation = viewChild(PagePathConfirmation);
  private readonly period = viewChild(VisibilityPeriod);
  private readonly languageStrip = viewChild(LanguageStrip);
  protected readonly stripStates = signal<readonly AdminLanguageState[]>([]);
  protected readonly publicationError = signal('');
  protected readonly saveAction = signal<'draft' | 'publish'>('draft');
  protected readonly languageStates = computed(() =>
    this.stripStates().length > 0 ? this.stripStates() : (this.page()?.languages ?? []),
  );
  protected readonly hasPublished = computed(() =>
    this.languageStates().some(row => row.state === 'published'),
  );
  protected readonly pendingLanguages = computed(() =>
    this.languageStates().filter(row => row.state === 'published' && row.unpublishedChanges),
  );
  protected readonly pendingNames = computed(() =>
    this.pendingLanguages()
      .map(row => LANGUAGE_NAMES[row.locale])
      .join(', '),
  );
  protected readonly publicationTitle = computed(() => {
    const rows = this.page()?.translations ?? [];
    return (
      rows.find(row => row.locale === this.locale() && row.title.trim() !== '')?.title ??
      rows.find(row => row.title.trim() !== '')?.title ??
      ''
    );
  });
  protected readonly page = signal<EditorPage | null>(null);
  private readonly publicHost = signal('');
  protected readonly types = signal<readonly BlockTypeSchema[]>([]);
  protected readonly locales = signal<readonly Locale[]>([]);
  protected readonly selected = signal(0);
  protected readonly seoOpen = signal(false);
  protected readonly locale = computed(
    () => this.locales()[this.selected()] ?? this.language.locale(),
  );
  protected readonly names = LANGUAGE_NAMES;
  protected readonly model = signal(translationModel([]));
  protected readonly extras = signal({
    commentsOpen: true,
    members: [] as readonly string[],
    includeSubListings: true,
    teaserMediaId: null as string | null,
    visibleFrom: null as string | null,
    visibleUntil: null as string | null,
    publishedAtLocal: '',
    categoryIds: [] as readonly string[],
    tagIds: [] as readonly string[],
    newTags: [] as readonly string[],
  });
  protected readonly mediaOpen = signal(false);
  protected readonly selectedImage = signal<MediaAsset | null>(null);
  protected readonly imageLoading = signal(false);
  protected readonly previewFailed = signal(false);
  protected readonly imagePreview = computed(() => {
    const asset = this.selectedImage();
    if (this.previewFailed() || asset?.trashed || asset?.status !== 'ready') return null;
    return asset.variants.find(row => row.width >= 480) ?? asset.variants.at(-1) ?? null;
  });
  protected readonly periodLine = computed(() => {
    const page = this.page();
    const line = visibilityBoundary(page?.visibleFrom ?? null, page?.visibleUntil ?? null);
    return line && { key: line.key, time: publicationDateLabel(line.time, this.language.locale()) };
  });
  protected readonly libraryCaption = computed(() => {
    if (!this.writable() || !this.session.can('media.read')) return '';
    const asset = this.selectedImage();
    if (asset?.status !== 'ready' || asset.trashed || asset.id !== this.extras().teaserMediaId)
      return '';
    return asset.caption?.[this.locale()]?.trim() ?? '';
  });

  protected setCaption(teaserCaption: string): void {
    if (!this.writable() || this.busy()) return;
    const locale = this.locale();
    this.model.update(rows => ({ ...rows, [locale]: { ...rows[locale], teaserCaption } }));
  }

  protected readonly imageAlt = computed(() => this.selectedImage()?.alt?.[this.locale()] ?? '');
  protected readonly categories = signal<readonly AdminBlogTerm[]>([]);
  protected readonly tags = signal<readonly AdminBlogTerm[]>([]);
  protected readonly taxonomyFailed = signal(false);
  protected readonly busy = signal(false);
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  protected readonly notice = signal('');
  protected readonly status = signal('');
  protected readonly rows = signal<readonly WorkingContent[]>([]);
  protected readonly opened = signal<ReadonlySet<string>>(new Set());
  protected readonly sectionConflicts = signal<ReadonlySet<string>>(new Set());
  protected readonly pageConflict = signal(false);
  protected readonly selectedContentIds = computed(() =>
    this.rows()
      .filter(row => row.mode === 'existing')
      .map(row => row.contentId),
  );
  protected readonly removePages = computed(
    () =>
      this.removing()
        ?.usedOn.filter(page => page.pageId !== this.page()?.id)
        .map(page => page.title)
        .join(', ') ?? '',
  );
  protected readonly removeHint = computed(() =>
    this.removing()?.mode !== 'existing'
      ? 'admin.content.section.removeUnsaved'
      : this.removePages() !== ''
        ? 'admin.content.section.removeShared'
        : 'admin.content.section.removeLast',
  );
  protected readonly invalid = signal<Readonly<Record<string, string>>>({});
  private readonly violations = signal<readonly ApiViolation[]>([]);
  protected readonly picking = signal(false);
  protected readonly pickerMode = signal<'existing' | 'copy'>('existing');
  protected readonly removing = signal<WorkingContent | null>(null);
  protected readonly leaving = signal(false);
  private leaveResult: ((value: boolean) => void) | null = null;
  private readonly baseline = signal('');
  private readonly pageFieldsBaseline = signal('');
  protected readonly previewContents = computed(() =>
    this.rows().map(row =>
      row.blocks === null ? { contentId: row.contentId } : { blocks: row.blocks },
    ),
  );
  protected readonly writable = computed(
    () => this.session.can('page.write') && !this.page()?.trashed,
  );
  protected readonly contentWritable = computed(
    () => this.session.can('content.write') && this.writable(),
  );
  protected readonly permissions = computed(() => [...this.session.permissions()]);
  protected readonly isPost = computed(
    () => (this.page()?.type ?? this.route.snapshot.queryParamMap.get('type')) === 'post',
  );
  private readonly modules = inject(ModuleState);
  private readonly postSettingsHost = viewChild('postSettingsHost', { read: ViewContainerRef });
  protected readonly postSettings = resource({
    params: () =>
      this.isPost()
        ? STARTER_ADMIN_MODULES.find(
            home => home.loadPostSettings && this.modules.active(home.module),
          )?.loadPostSettings
        : undefined,
    loader: ({ params }) => params(),
  });
  protected readonly isListing = computed(
    () => (this.page()?.type ?? this.route.snapshot.queryParamMap.get('type')) === 'listing',
  );
  protected readonly listingType = computed(
    () =>
      this.page()?.listingType ??
      (this.route.snapshot.queryParamMap.get('listingType') === 'news' ? 'news' : 'blog'),
  );
  protected readonly categoriesOpen = signal(false);
  protected fieldError(field: string): string {
    return (
      Object.entries(this.invalid()).find(
        ([path]) => path === field || path.startsWith(field + '.'),
      )?.[1] ?? ''
    );
  }
  protected readonly otherPages = computed(() => {
    const pages = new Map<string, string>();
    for (const row of this.rows().filter(changedContent)) {
      if (row.mode !== 'existing') continue;
      for (const page of row.usedOn)
        if (page.pageId !== this.page()?.id) pages.set(page.pageId, page.title);
    }
    return [...pages.values()];
  });
  private publicationDate(): string | null | undefined {
    // A native datetime-local input can serialize whole seconds with zero milliseconds.
    const local = this.extras().publishedAtLocal.replace(/(:\d{2}:\d{2})\.000$/, '$1');
    return publicationTimestamp(local, this.page()?.publishedAt ?? null);
  }

  private pageFields(): string {
    // The publication endpoint can fill the date without saving any of the other draft fields.
    const { publishedAtLocal, ...extras } = this.extras();
    return JSON.stringify({
      translations: this.model(),
      extras,
      dateChange:
        this.publicationDate() === (this.page()?.publishedAt ?? null) ? null : publishedAtLocal,
    });
  }
  protected readonly dirty = computed(
    () =>
      this.pageFieldsBaseline() !== this.pageFields() ||
      this.baseline() !== JSON.stringify(this.rows().map(contentChange)),
  );
  protected readonly editor = form(this.model, path => {
    disabled(path, () => !this.writable() || this.busy());
    for (const locale of SUPPORTED_LOCALES) {
      for (const field of ['title', 'slug', 'excerpt', 'seoTitle', 'metaDescription'] as const) {
        validate(path[locale][field], () =>
          this.invalid()[`${locale}.${field}`]
            ? { kind: 'server', message: this.invalid()[`${locale}.${field}`] }
            : null,
        );
      }
    }
  });
  protected readonly extraFields = form(this.extras, path => {
    disabled(path, () => !this.writable() || this.busy());
    disabled(path.publishedAtLocal, () => !this.session.can('page.publish'));
  });

  constructor() {
    effect(() => {
      const host = this.postSettingsHost();
      if (!host || !this.postSettings.hasValue()) return;
      const panel = this.postSettings.value();
      untracked(() =>
        host.createComponent(panel, {
          bindings: [
            inputBinding('post', () => this.page()?.id ?? null),
            inputBinding('open', () => this.extras().commentsOpen),
            outputBinding<boolean>('openChange', value => this.commentsOpenChanged(value)),
            inputBinding('disabled', () => !this.writable() || this.busy()),
          ],
        }),
      );
    });
    effect(() => {
      this.label.setFacts(this.isPost() ? { editorType: 'post' } : {});
      if (this.isPost()) this.label.set(this.text.translate('admin.nav.posts'));
    });
    this.destroy.onDestroy(() => {
      this.label.setFacts({});
      this.label.set(null);
    });
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      const [site, types] = await Promise.all([
        firstValueFrom(injectSite(this.injector).get().pipe(takeUntilDestroyed(this.destroy))),
        firstValueFrom(this.typesApi.get().pipe(takeUntilDestroyed(this.destroy))),
      ]);
      // a language chosen in the open editor stays when it loads again
      const named =
        this.locales()[this.selected()] ?? this.route.snapshot.queryParamMap.get('contentLocale');
      this.locales.set(SUPPORTED_LOCALES.filter(locale => site.locales.includes(locale)));
      this.selected.set(editorLanguage(this.locales(), named));
      const origin = site.blog?.origin;
      this.publicHost.set(origin ? new URL(origin).host : '');
      this.types.set(types.types);
      const id = this.route.snapshot.paramMap.get('id');
      if (id !== null) {
        this.apply(
          await firstValueFrom(
            this.api.get(id, this.interfaceLocale()).pipe(takeUntilDestroyed(this.destroy)),
          ),
        );
        if (this.isPost()) await this.loadTaxonomy();
      } else {
        if (this.isPost()) {
          await this.loadTaxonomy();
          const choices = await firstValueFrom(
            this.api.choices('', 1).pipe(takeUntilDestroyed(this.destroy)),
          );
          this.extras.update(row => ({
            ...row,
            commentsOpen: choices.commentsDefaultOpen ?? true,
          }));
        }
        await this.loadParentPaths();
        this.markSaved();
        if (this.isPost()) this.addNew();
      }
      if (this.isListing() && this.session.can('page.read')) {
        await this.retryMembers();
      }
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  protected readonly membersFailed = signal(false);
  protected readonly membersLoading = signal(false);

  protected async retryMembers(): Promise<void> {
    if (this.membersLoading() || !this.session.can('page.read')) return;
    this.membersLoading.set(true);
    try {
      await this.loadMemberOptions();
      if (this.membersFailed()) this.focusElement('#listing-members-heading');
      this.membersFailed.set(false);
    } catch {
      this.membersFailed.set(true);
    } finally {
      this.membersLoading.set(false);
    }
  }

  protected readonly memberOptions = signal<
    readonly { id: string; title: string; trashed: boolean }[]
  >([]);
  protected readonly selectedMembers = computed(() => new Set(this.extras().members));
  protected readonly membershipDisabled = computed(
    () =>
      !this.writable() ||
      this.busy() ||
      !this.session.can('page.read') ||
      (!this.session.can('page.publish') &&
        this.languageStates().some(row => row.state === 'published' || row.state === 'scheduled')),
  );
  private async loadMemberOptions(): Promise<void> {
    const saved = this.extras().members;
    const active = await this.postTitles('');
    const missing = new Set(saved.filter(id => !active.has(id)));
    const trash =
      missing.size && this.session.can('page.delete')
        ? await this.postTitles('trash', missing)
        : new Map<string, string>();
    const selected = new Set(saved);
    this.memberOptions.set([
      ...saved.map(id => ({
        id,
        title: active.get(id) ?? trash.get(id) ?? '',
        trashed: missing.has(id),
      })),
      ...Array.from(active, ([id, title]) => ({ id, title, trashed: false })).filter(
        row => !selected.has(row.id),
      ),
    ]);
  }

  private async postTitles(
    status: '' | 'trash',
    wanted?: ReadonlySet<string>,
  ): Promise<Map<string, string>> {
    const api = this.injector.get(PageAdministrationApi);
    const titles = new Map<string, string>();
    for (let page = 1; ; page++) {
      const result = await firstValueFrom(
        api
          .list(
            {
              ...PAGE_LIST_DEFAULT,
              status,
              type: 'post',
              sort: 'title',
              direction: 'asc',
              page,
              pageSize: 100,
            },
            this.interfaceLocale(),
          )
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      for (const post of result.items) {
        if (post.type === 'post' && (wanted ? wanted.has(post.id) : !post.trashed))
          titles.set(post.id, post.title);
      }
      if (page >= result.pages || titles.size === wanted?.size) break;
    }
    return titles;
  }

  protected toggleMember(id: string): void {
    if (this.membershipDisabled()) return;
    const members = this.extras().members;
    if (members.includes(id)) {
      this.extras.update(row => ({ ...row, members: members.filter(member => member !== id) }));
    } else if (members.length < 1000 && this.memberOptions().some(row => row.id === id)) {
      this.extras.update(row => ({ ...row, members: [...members, id] }));
    }
  }

  protected includeSubListings(includeSubListings: boolean): void {
    if (!this.membershipDisabled()) this.extras.update(row => ({ ...row, includeSubListings }));
  }

  private async loadParentPaths(): Promise<void> {
    if (this.placeParent === null) return;
    const structure = await firstValueFrom(
      this.api.structure(this.placeRoot).pipe(takeUntilDestroyed(this.destroy)),
    );
    const seen = new Set<string>();
    let id: string | null = this.placeParent;
    let paths: Readonly<Partial<Record<Locale, string>>> = {};
    while (id !== null && !seen.has(id)) {
      seen.add(id);
      const entry = structure.items.find(row => row.id === id);
      if (!entry) break;
      const page = structure.pages?.find(page => page.ownerId === entry.id);
      if (page) {
        paths = page.paths;
        break;
      }
      if (entry.address?.enabled) {
        paths = entry.address.paths ?? {};
        break;
      }
      id = entry.parentId;
    }
    this.model.update(rows =>
      translationModel(
        this.locales().map(locale => ({ ...rows[locale], parentPath: paths[locale] ?? '' })),
      ),
    );
  }

  private setPageFields(page: EditorPage): void {
    this.stripStates.set([]);
    this.page.set(page);
    this.model.set(translationModel(page.translations));
    this.extras.set({
      commentsOpen: page.commentsOpen ?? true,
      members: page.members ?? [],
      includeSubListings: page.includeSubListings ?? true,
      teaserMediaId: page.teaserMediaId,
      visibleFrom: page.visibleFrom,
      visibleUntil: page.visibleUntil,
      publishedAtLocal: publicationTime(page.publishedAt),
      categoryIds: page.categoryIds,
      tagIds: page.tagIds,
      newTags: [],
    });
    this.selectedImage.set(null);
    this.previewFailed.set(false);
    this.imageLoading.set(false);
    if (page.teaserMediaId !== null && this.session.can('media.read')) {
      this.imageLoading.set(true);
      const id = page.teaserMediaId;
      this.media
        .get(id)
        .pipe(takeUntilDestroyed(this.destroy))
        .subscribe({
          next: asset => {
            if (this.extras().teaserMediaId !== id || !this.imageLoading()) return;
            this.imageLoading.set(false);
            this.selectedImage.set(asset);
          },
          error: () => {
            if (this.extras().teaserMediaId === id) this.imageLoading.set(false);
          },
        });
    }
  }

  private loadPostContent(): void {
    if (this.page()?.type === 'post') {
      const first = this.rows()[0];
      if (first?.blocks === null && !first.trashed)
        this.api
          .content(first.contentId, this.interfaceLocale())
          .pipe(takeUntilDestroyed(this.destroy))
          .subscribe({
            next: content => {
              const row = this.rows().find(item => item.contentId === content.id);
              if (row) this.replace(row.key, loadContent(row, content));
            },
            error: () => this.notice.set('admin.pages.area.failed'),
          });
    }
  }

  private apply(page: EditorPage): void {
    this.setPageFields(page);
    this.rows.set(page.contents.map(workingContent));
    this.loadPostContent();
    this.opened.set(new Set());
    this.pageConflict.set(false);
    this.sectionConflicts.set(new Set());
    this.ensurePostBody();
    this.markSaved();
    this.label.set(
      this.text.translate(page.type === 'post' ? 'admin.nav.posts' : 'admin.pages.editor.edit'),
    );
  }

  private markSaved(): void {
    this.pageFieldsBaseline.set(this.pageFields());
    this.baseline.set(JSON.stringify(this.rows().map(contentChange)));
  }

  protected titleChanged(locale: Locale, title: string): void {
    const row = this.model()[locale];
    if (row.slugAutomatic)
      this.model.update(all => ({ ...all, [locale]: { ...all[locale], slug: blogSlug(title) } }));
  }

  protected slugChanged(locale: Locale, slug: string): void {
    this.model.update(all => ({
      ...all,
      [locale]: { ...all[locale], slug, slugAutomatic: slug === '' },
    }));
  }

  private interfaceLocale(): Locale {
    const locale = this.text.getActiveLang();
    return isLocale(locale) ? locale : this.language.locale();
  }

  protected address(row: EditorPageTranslation): string {
    return (
      this.publicHost() +
      editorAddress(row, this.page()?.home === true, row.slug || blogSlug(row.title))
    );
  }

  protected async toggle(key: string): Promise<void> {
    if (this.busy()) return;
    if (this.opened().has(key)) {
      this.opened.update(value => new Set([...value].filter(item => item !== key)));
      return;
    }
    const row = this.rows().find(item => item.key === key);
    if (row === undefined || row.trashed) return;
    if (row.blocks === null) {
      try {
        const content = await firstValueFrom(
          this.api
            .content(row.contentId, this.interfaceLocale())
            .pipe(takeUntilDestroyed(this.destroy)),
        );
        this.replace(key, loadContent(row, content));
      } catch {
        this.notice.set('admin.pages.area.failed');
        return;
      }
    }
    this.opened.update(value => new Set([...value, key]));
  }

  protected async restoreContent(row: WorkingContent): Promise<void> {
    if (this.busy() || !this.session.can('content.delete') || !row.trashed) return;
    this.saveFailure.clear();
    this.notice.set('');
    this.busy.set(true);
    try {
      const result = await firstValueFrom(
        adminMutation(
          this.injector
            .get(ContentAdministrationApi)
            .change({ id: row.contentId, version: row.version }, 'restore'),
          'outcome',
        ).pipe(takeUntilDestroyed(this.destroy)),
      );
      if (!result.changed) throw new Error(result.reason ?? 'Restore refused');
      const current = await firstValueFrom(
        this.api
          .content(row.contentId, this.interfaceLocale())
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      this.replace(row.key, {
        ...row,
        ...current,
        contentId: current.id,
        blocks: null,
        baseline: null,
      });
      this.focus(row.key, 'heading');
      this.toast.show(this.text.translate('admin.content.list.restored', { name: row.name }), {
        kind: 'success',
      });
    } catch (error: unknown) {
      if (
        this.saveFailure.capture(
          error,
          () => this.restoreContent(row),
          () => this.load(),
        )
      )
        return;
      this.notice.set(this.refusal.take(error) ?? 'admin.users.toast.failed');
    } finally {
      this.busy.set(false);
    }
  }

  protected replace(key: string, row: WorkingContent): void {
    this.rows.update(rows => rows.map(current => (current.key === key ? row : current)));
  }

  private ensurePostBody(): void {
    if (this.page()?.type === 'post' && this.rows().length === 0 && !this.page()?.trashed)
      this.addNew(true);
  }

  protected addNew(quiet = false): void {
    if (!this.contentWritable() || (!quiet && this.busy()) || this.rows().length >= 20) return;
    const key = crypto.randomUUID();
    const textType = this.types().find(type => type.name === 'text');
    const initialBlocks =
      this.isPost() && textType ? [newBlock(textType, crypto.randomUUID())] : [];
    this.rows.update(rows => [
      ...rows,
      {
        key,
        mode: 'new',
        contentId: key,
        name: '',
        type: 'section',
        version: 0,
        blocks: initialBlocks,
        baseline: null,
        position: rows.length,
        blockTypes: [],
        trashed: false,
        languages: [],
        usedOn: [],
        usedOnCount: 0,
      },
    ]);
    this.opened.update(keys => new Set([...keys, key]));
    if (quiet) return;
    this.announce('admin.page.editor.add.addedNew', {
      position: this.rows().length,
      count: this.rows().length,
    });
    this.focus(key, 'name');
  }

  protected choose(mode: 'existing' | 'copy'): void {
    this.pickerMode.set(mode);
    this.picking.set(true);
  }

  protected async picked(content: EditorContentSummary): Promise<void> {
    if (
      !this.writable() ||
      this.busy() ||
      this.rows().length >= 20 ||
      (this.pickerMode() === 'copy' && !this.contentWritable())
    )
      return;
    if (
      this.pickerMode() === 'existing' &&
      this.rows().some(row => row.contentId === content.id && row.mode === 'existing')
    )
      return;
    const mode = this.pickerMode();
    this.picking.set(false);
    this.busy.set(true);
    try {
      const full = await firstValueFrom(
        this.api.content(content.id, this.interfaceLocale()).pipe(takeUntilDestroyed(this.destroy)),
      );
      const key = crypto.randomUUID();
      const copy = mode === 'copy';
      const row: WorkingContent = {
        ...loadContent(
          workingContent({ ...full, contentId: full.id, position: this.rows().length }),
          full,
        ),
        key,
        mode: copy ? 'copy' : 'existing',
        attached: !this.page()?.contents.some(row => row.contentId === full.id),
        name: copy ? this.text.translate('admin.content.copyName', { name: full.name }) : full.name,
      };
      this.rows.update(rows => [...rows, row]);
      this.opened.update(keys => new Set([...keys, key]));
      this.announce('admin.page.editor.add.added', {
        name: row.name,
        position: this.rows().length,
        count: this.rows().length,
      });
      this.focus(key, copy ? 'name' : 'heading');
    } catch {
      this.notice.set('admin.pages.area.failed');
    } finally {
      this.busy.set(false);
    }
  }

  protected async copy(row: WorkingContent): Promise<void> {
    if (!this.contentWritable() || this.busy()) return;
    if (row.blocks === null) {
      try {
        row = loadContent(
          row,
          await firstValueFrom(
            this.api
              .content(row.contentId, this.interfaceLocale())
              .pipe(takeUntilDestroyed(this.destroy)),
          ),
        );
      } catch {
        this.notice.set('admin.pages.area.failed');
        return;
      }
    }
    const name = this.text.translate('admin.content.copyName', { name: row.name });
    this.replace(row.key, {
      ...row,
      mode: row.mode === 'new' ? 'new' : 'copy',
      name,
    });
    this.opened.update(keys => new Set([...keys, row.key]));
    this.announce('admin.content.section.copied', {
      name,
      original: row.name,
      pages: row.usedOn
        .filter(page => page.pageId !== this.page()?.id)
        .map(page => page.title)
        .join(', '),
    });
    this.focus(row.key, 'name');
  }

  protected move(row: WorkingContent, direction: -1 | 1): void {
    if (!this.writable() || this.busy()) return;
    this.rows.update(rows => moveContent(rows, row.key, direction));
    const position = this.rows().findIndex(item => item.key === row.key);
    this.announce('admin.content.section.moved', {
      name: row.name,
      position: position + 1,
      count: this.rows().length,
    });
    this.focus(
      row.key,
      (direction === -1 && position === 0) ||
        (direction === 1 && position === this.rows().length - 1)
        ? direction === -1
          ? 'down'
          : 'up'
        : direction === -1
          ? 'up'
          : 'down',
    );
  }

  protected remove(): void {
    const row = this.removing();
    if (row === null || !this.writable() || this.busy()) return;
    const index = this.rows().findIndex(item => item.key === row.key);
    this.rows.update(rows =>
      rows.filter(item => item.key !== row.key).map((item, position) => ({ ...item, position })),
    );
    this.removing.set(null);
    this.announce('admin.content.section.removed', { name: row.name });
    const next = this.rows()[index] ?? this.rows()[index - 1];
    if (next) this.focus(next.key, 'heading');
    else this.focusElement('[data-add-content]');
  }

  protected async reloadContent(row: WorkingContent): Promise<void> {
    try {
      const content = await firstValueFrom(
        this.api
          .content(row.contentId, this.interfaceLocale())
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      this.replace(row.key, loadContent(row, content));
      this.sectionConflicts.update(set => new Set([...set].filter(key => key !== row.key)));
    } catch {
      this.notice.set('admin.pages.area.failed');
    }
  }

  protected async reloadPage(): Promise<void> {
    const page = this.page();
    if (page === null || this.busy()) return;
    this.busy.set(true);
    try {
      const current = await firstValueFrom(
        this.api.get(page.id, this.interfaceLocale()).pipe(takeUntilDestroyed(this.destroy)),
      );
      const local = this.rows();
      const original = page.contents.map(row => row.contentId);
      const serverIds = new Set(current.contents.map(row => row.contentId));
      const localListChanged =
        local.length !== original.length ||
        local.some((row, index) => row.mode !== 'existing' || row.contentId !== original[index]);
      const serverListMatches =
        local.length === current.contents.length &&
        local.every(
          (row, index) =>
            row.mode === 'existing' && row.contentId === current.contents[index]?.contentId,
        );
      const losesEditedContent = local.some(
        row => !serverIds.has(row.contentId) && changedContent(row),
      );
      if (
        ((localListChanged && !serverListMatches) || losesEditedContent) &&
        !(await this.confirmDiscard())
      )
        return;
      const conflicts = new Set<string>();
      const rows = current.contents.map(summary => {
        const server = workingContent(summary);
        const draft = local.find(
          row => row.mode === 'existing' && row.contentId === summary.contentId,
        );
        if (!draft) return server;
        const edited = changedContent(draft);
        if (!edited && draft.version !== summary.version) return { ...server, key: draft.key };
        if (edited && draft.version !== summary.version) conflicts.add(draft.key);
        return {
          ...server,
          key: draft.key,
          blocks: draft.blocks,
          sourceBlockIds: draft.sourceBlockIds,
          baseline: draft.baseline,
          name: draft.name,
          version: edited ? draft.version : summary.version,
        };
      });
      this.setPageFields(current);
      this.rows.set(rows);
      this.opened.update(
        keys => new Set([...keys].filter(key => rows.some(row => row.key === key))),
      );
      this.sectionConflicts.set(conflicts);
      this.opened.update(keys => new Set([...keys, ...conflicts]));
      this.pageFieldsBaseline.set(this.pageFields());
      this.baseline.set(JSON.stringify(current.contents.map(workingContent).map(contentChange)));
      if (current.type === 'post' && current.contents.length === 0 && rows.length === 0) {
        this.ensurePostBody();
        this.baseline.set(JSON.stringify(this.rows().map(contentChange)));
      }
      this.loadPostContent();
      this.pageConflict.set(false);
    } catch {
      this.notice.set('admin.pages.area.failed');
    } finally {
      this.busy.set(false);
    }
  }

  protected async prepareLifecycle(action: 'trash' | 'restore' | 'delete'): Promise<void> {
    const page = this.page();
    if (!page || !(await this.canLeave())) return;
    this.lifecycle()?.prepare(
      {
        id: page.id,
        version: page.version,
        publicationRevision: page.publicationRevision,
        title: this.publicationTitle(),
        home: page.home,
        hasDescendants: page.hasDescendants,
      },
      action,
    );
  }
  protected async lifecycleChanged(action: Exclude<PageAction, 'withdraw'>): Promise<void> {
    if (action === 'delete') {
      this.markSaved();
      await this.router.navigate([this.fromList ? this.listPath : '/content/structure'], {
        queryParams: this.fromList ? this.listParams : { root: this.page()?.root },
      });
    } else await this.load();
  }

  protected requiresTitle(locale: Locale): boolean {
    return this.languageStates().some(
      row => row.locale === locale && (row.state === 'published' || row.state === 'scheduled'),
    );
  }

  /** A language the page does not have yet needs its title to be saved; its other entries are not dropped silently. */
  private startedWithoutTitle(locale: Locale): boolean {
    const row = this.model()[locale];
    const saved = this.page()?.translations.some(translation => translation.locale === locale);
    return !saved && row.title.trim() === '' && hasEntries(row);
  }

  private unavailableMembers(): string[] {
    return this.memberOptions()
      .filter(row => row.trashed && this.selectedMembers().has(row.id))
      .map(row => row.title);
  }

  private async refreshUnavailableMembers(): Promise<boolean> {
    await this.loadMemberOptions();
    const titles = this.unavailableMembers();
    if (!titles.length) return false;
    this.invalid.set({
      members: titles.some(Boolean)
        ? this.text.translate('admin.pages.restoreMembers', {
            title: titles.filter(Boolean).join(', '),
          })
        : this.text.translate('admin.pages.unnamedMembers'),
    });
    this.focusElement('.listing-members bx-alert');
    return true;
  }

  /** Nothing the attempt before said stays; a conflict does, because it is true until the page is read again. */
  private begin(): void {
    this.saveFailure.clear();
    this.notice.set('');
    this.publicationError.set('');
    this.invalid.set({});
    this.violations.set([]);
  }

  protected async save(publish = false): Promise<void> {
    if (!this.writable() || this.busy()) return;
    if (publish && !this.session.can('page.publish')) return;
    this.begin();
    if (this.period()?.validate() === false) return;
    this.saveAction.set(publish ? 'publish' : 'draft');
    const opener = this.host.nativeElement.ownerDocument.activeElement;
    const errors: Record<string, string> = {};
    const membersChanged =
      this.isListing() &&
      JSON.stringify(this.extras().members) !== JSON.stringify(this.page()?.members ?? []);
    for (const locale of this.locales()) {
      if (this.requiresTitle(locale) && !this.model()[locale].title.trim())
        errors[`${locale}.title`] = this.text.translate('admin.page.editor.protectedTitle', {
          language: LANGUAGE_NAMES[locale],
        });
      else if (this.startedWithoutTitle(locale))
        errors[`${locale}.title`] = this.text.translate('admin.page.editor.titleRequired');
    }
    const translations = this.locales()
      .map(locale => this.model()[locale])
      .filter(row => row.title.trim() !== '');
    if (translations.length === 0 && !Object.keys(errors).length)
      errors[`${this.locale()}.title`] = this.text.translate('admin.page.editor.titleRequired');
    for (const row of translations) {
      if (row.title.length > 200)
        errors[`${row.locale}.title`] = this.text.translate('admin.settings.error.invalid');
      if (
        !row.slugAutomatic &&
        row.slug !== '' &&
        (row.slug.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.slug))
      ) {
        errors[`${row.locale}.slug`] = this.text.translate('admin.page.editor.slugInvalid');
      }
    }
    this.rows().forEach((row, index) => {
      if (row.name.trim() === '')
        errors[`contents.${index}.name`] = this.text.translate(
          'admin.content.section.nameRequired',
        );
    });
    if (Object.keys(errors).length > 0) {
      this.invalid.set(errors);
      const first = Object.keys(errors)[0] ?? '';
      const index = /^contents\.(\d+)\./.exec(first)?.[1];
      if (index !== undefined) {
        const row = this.rows()[Number(index)];
        if (row) {
          this.opened.update(set => new Set([...set, row.key]));
          this.focus(row.key, 'name');
        }
      } else {
        this.selected.set(
          Math.max(
            0,
            this.locales().findIndex(locale => first.startsWith(`${locale}.`)),
          ),
        );
        this.focusElement('[data-title] input, [data-slug] input');
      }
      return;
    }
    this.busy.set(true);
    try {
      const page = this.page();
      if (
        membersChanged &&
        this.unavailableMembers().length &&
        (await this.refreshUnavailableMembers())
      )
        return;
      const extras = this.extras();
      const publishedAt = this.publicationDate();
      if (publishedAt === undefined) {
        this.invalid.set({ publishedAt: this.text.translate('admin.blog.period.invalid') });
        this.focusElement('[data-publication-time] input');
        return;
      }
      const change: EditorPageChange = {
        ...(page
          ? { version: page.version }
          : {
              type: this.isPost()
                ? ('post' as const)
                : this.isListing()
                  ? ('listing' as const)
                  : ('page' as const),
              ...(this.isListing() ? { listingType: this.listingType() } : {}),
              entry: {
                root: this.route.snapshot.queryParamMap.get('root') ?? 'nav:main',
                parentId: this.route.snapshot.queryParamMap.get('parentId'),
                beforeId: this.route.snapshot.queryParamMap.get('beforeId'),
              },
            }),
        translations: translations.map(pageTranslationChange),
        contents: this.rows().map(contentChange),
        ...(membersChanged ? { members: extras.members } : {}),
        ...(this.isListing() && extras.includeSubListings !== (page?.includeSubListings ?? true)
          ? { includeSubListings: extras.includeSubListings }
          : {}),
        teaserMediaId: extras.teaserMediaId,
        visibleFrom: extras.visibleFrom,
        visibleUntil: extras.visibleUntil,
        ...(publishedAt === (page?.publishedAt ?? null) ? {} : { publishedAt }),
        ...(this.isPost()
          ? {
              commentsOpen: extras.commentsOpen,
              categoryIds: extras.categoryIds,
              tagIds: extras.tagIds,
              newTags: extras.newTags,
            }
          : {}),
      };
      const result = await confirmPagePaths(
        confirmed =>
          firstValueFrom(
            adminMutation(
              this.api.save(
                page?.id ?? null,
                { ...change, confirmPaths: confirmed },
                this.interfaceLocale(),
              ),
              {
                failure: this.saveFailure,
                reload: () => this.load(),
                retry: () => this.save(publish),
              },
            ).pipe(takeUntilDestroyed(this.destroy)),
          ),
        paths => this.pathConfirmation()?.confirm(paths) ?? Promise.resolve(false),
      );
      this.apply(result);
      if (publish) {
        try {
          // The saved versions must reach the child before its publication check compares them.
          await new Promise<void>(resolve =>
            afterNextRender(() => resolve(), { injector: this.injector }),
          );
          const publication = await this.languageStrip()?.publishPending(
            result.languages,
            opener instanceof HTMLElement ? opener : null,
          );
          if (publication) {
            this.stripStates.set(publication.states);
            if (publication.failed.length > 0)
              this.publicationError.set(unpublished(publication.failed, this.text));
            if (publication.published.length > 0)
              this.publicationSucceeded(publication.published, true);
            else if (publication.failed.length === 0)
              this.toast.show(this.text.translate('admin.contentPublish.draftSaved'), {
                kind: 'info',
              });
          }
        } catch {
          this.publicationError.set(
            unpublished(
              result.languages
                .filter(row => row.state === 'published')
                .map(({ locale }) => ({ locale, reason: '' })),
              this.text,
            ),
          );
        }
      } else
        this.toast.show(
          this.text.translate(
            this.hasPublished() ? 'admin.contentPublish.draftSaved' : 'admin.page.editor.saved',
          ),
        );
      // canLeave() refuses while the editor is busy: release it before the address changes to the saved page.
      if (page === null) {
        this.busy.set(false);
        await this.router.navigate(['/content/pages', result.id], {
          replaceUrl: true,
          queryParams: {
            ...this.route.snapshot.queryParams,
            ...editorLanguageQuery(
              this.locale(),
              this.locales(),
              this.route.snapshot.queryParamMap.get('contentLocale'),
            ),
          },
        });
      }
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (
        this.saveFailure.capture(
          error,
          () => this.save(publish),
          () => this.load(),
        )
      )
        return;
      const failure = toApiError(error);
      if (failure.code === 'version_conflict') {
        const conflicts = failure.editor?.conflicts ?? [];
        this.pageConflict.set(
          conflicts.length === 0 || conflicts.some(row => row.scope === 'page'),
        );
        const ids = new Set(
          conflicts.filter(row => row.scope === 'content').map(row => row.contentId),
        );
        const keys = this.rows()
          .filter(row => ids.has(row.contentId))
          .map(row => row.key);
        this.sectionConflicts.set(new Set(keys));
        this.opened.update(set => new Set([...set, ...keys]));
        this.focusElement('[data-editor-conflict]');
      } else if (failure.editor?.collision) {
        const collision = failure.editor.collision;
        this.selected.set(Math.max(0, this.locales().indexOf(collision.locale)));
        this.invalid.set({
          [`${collision.locale}.slug`]: this.text.translate(
            'admin.page.editor.slugTaken',
            collision,
          ),
        });
        this.focusElement('[data-slug] input');
      } else if (
        failure.status === 422 &&
        membersChanged &&
        failure.violations.some(row => row.field === 'members' && row.code === 'unavailable')
      ) {
        try {
          if (!(await this.refreshUnavailableMembers()))
            this.notice.set('admin.settings.error.invalid');
        } catch {
          this.notice.set('admin.users.toast.failed');
        }
      } else if (failure.status === 422 && failure.violations.length > 0) {
        this.notice.set(
          failure.violations.some(row => row.code === 'language_in_use')
            ? 'admin.page.editor.languageInUse'
            : 'admin.settings.error.invalid',
        );
        this.violations.set(failure.violations);
        const errors: Record<string, string> = {};
        const keys: string[] = [];
        let firstLocale: Locale | undefined;
        for (const violation of failure.violations) {
          const field = violation.field.replace(/^translations\./, '');
          const parentLocale = /^translations\.([a-z]{2})\.slug$/.exec(violation.field)?.[1];
          const parentLanguage =
            violation.code === 'parent_language' && parentLocale && isLocale(parentLocale)
              ? parentLocale
              : undefined;
          errors[field] = this.text.translate(
            parentLanguage
              ? 'admin.page.editor.parentLanguage'
              : field.endsWith('.name') && violation.code === 'required'
                ? 'admin.content.section.nameRequired'
                : field.endsWith('.title') && violation.code === 'required'
                  ? 'admin.page.editor.titleRequired'
                  : violation.code === 'trashed' && /^contents\.\d+\.contentId$/.test(field)
                    ? 'admin.content.section.trashedError'
                    : field.endsWith('.slug')
                      ? 'admin.page.editor.slugInvalid'
                      : 'admin.settings.error.invalid',
            parentLanguage ? { language: LANGUAGE_NAMES[parentLanguage] } : {},
          );
          const index = /^contents\.(\d+)\./.exec(field)?.[1];
          const row = index === undefined ? undefined : this.rows()[Number(index)];
          if (row) keys.push(row.key);
          const locale = this.locales().find(
            locale => field.startsWith(`${locale}.`) || field.includes(`.translations.${locale}.`),
          );
          firstLocale ??= locale;
          if (field.endsWith('.seoTitle') || field.endsWith('.metaDescription'))
            this.seoOpen.set(true);
          if (field === 'categoryIds' || field.startsWith('categoryIds.'))
            this.categoriesOpen.set(true);
        }
        if (firstLocale) this.selected.set(this.locales().indexOf(firstLocale));
        this.invalid.set(errors);
        this.opened.update(set => new Set([...set, ...keys]));
        for (const key of keys) {
          const row = this.rows().find(row => row.key === key);
          if (row?.blocks === null && !row.trashed) {
            try {
              const content = await firstValueFrom(
                this.api
                  .content(row.contentId, this.interfaceLocale())
                  .pipe(takeUntilDestroyed(this.destroy)),
              );
              this.replace(key, loadContent(row, content));
            } catch {
              // Retain the field error if the referenced content can no longer be read.
            }
          }
        }
        this.focusElement(
          '[aria-invalid="true"], [data-invalid="true"], .error[tabindex]',
          '[data-editor-error]',
        );
      } else {
        this.notice.set(
          failure.status === 403 ? 'admin.blog.forbidden' : 'admin.users.toast.failed',
        );
        this.focusElement('[data-editor-error]');
      }
    } finally {
      this.busy.set(false);
      if (publish && this.publicationError() === '' && this.notice() === '')
        this.focusElement('[data-save-publish] button');
    }
  }

  protected publicationSucceeded(locales: readonly Locale[], saved = false): void {
    this.toast.show(
      this.text.translate(
        saved ? 'admin.contentPublish.published' : 'admin.page.editor.publish.published',
        {
          languages: locales.map(locale => LANGUAGE_NAMES[locale]).join(', '),
        },
      ),
      { kind: 'success' },
    );
  }

  protected publicationWithdrawn(locales: readonly Locale[]): void {
    this.toast.show(
      this.text.translate('admin.page.editor.publish.withdrawn', {
        languages: locales.map(locale => LANGUAGE_NAMES[locale]).join(', '),
      }),
      { kind: 'success' },
    );
  }

  protected publicationStale(): void {
    this.pageConflict.set(true);
    this.focusElement('[data-editor-conflict]');
  }

  protected async publicationChanged(): Promise<void> {
    const page = this.page();
    if (!page) return;
    try {
      const current = await firstValueFrom(
        this.api.get(page.id, this.interfaceLocale()).pipe(takeUntilDestroyed(this.destroy)),
      );
      // Publication metadata may refresh while someone starts another local draft; never replace that draft.
      if (this.page() !== page) return;
      const untouched = this.publicationDate() === page.publishedAt;
      this.page.set({
        ...page,
        publicationRevision: current.publicationRevision,
        publishedAt: current.publishedAt,
        languages: current.languages,
      });
      if (untouched) {
        this.extras.update(row => ({
          ...row,
          publishedAtLocal: publicationTime(current.publishedAt),
        }));
      }
      this.rows.update(rows =>
        rows.map(row => {
          const metadata = current.contents.find(content => content.contentId === row.contentId);
          return metadata ? { ...row, languages: metadata.languages } : row;
        }),
      );
    } catch {
      this.notice.set('admin.pages.area.failed');
    }
  }

  protected errorsFor(index: number): BlockErrors {
    return blockErrors(
      this.violations()
        .filter(row => row.field.startsWith(`contents.${index}.`))
        .map(row => ({ ...row, field: row.field.replace(`contents.${index}.`, '') })),
    );
  }

  protected async loadTaxonomy(): Promise<void> {
    try {
      const [categories, tags] = await Promise.all([
        firstValueFrom(this.taxonomy.list('categories').pipe(takeUntilDestroyed(this.destroy))),
        firstValueFrom(this.taxonomy.list('tags').pipe(takeUntilDestroyed(this.destroy))),
      ]);
      this.categories.set(categories.items);
      this.tags.set(tags.items);
      const initial = categories.items.find(term => term.isDefault && !term.trashed);
      if (this.page() === null && initial && this.extras().categoryIds.length === 0) {
        this.extras.update(row => ({ ...row, categoryIds: [initial.id] }));
      }
      this.taxonomyFailed.set(false);
    } catch {
      this.taxonomyFailed.set(true);
    }
  }

  protected category(change: { readonly id: string; readonly checked: boolean }): void {
    this.extras.update(row => ({
      ...row,
      categoryIds: change.checked
        ? [...new Set([...row.categoryIds, change.id])]
        : row.categoryIds.filter(id => id !== change.id),
    }));
  }

  protected tagsChanged(tagIds: readonly string[]): void {
    this.extras.update(row => ({ ...row, tagIds }));
  }

  protected newTagsChanged(newTags: readonly string[]): void {
    this.extras.update(row => ({ ...row, newTags }));
  }

  protected image(asset: MediaAsset): void {
    if (!this.writable() || asset.kind !== 'image' || asset.trashed || asset.status !== 'ready')
      return;
    this.imageLoading.set(false);
    this.previewFailed.set(false);
    this.selectedImage.set(asset);
    this.extras.update(row => ({ ...row, teaserMediaId: asset.id }));
    this.mediaOpen.set(false);
  }

  protected clearImage(): void {
    if (!this.writable()) return;
    this.selectedImage.set(null);
    this.extras.update(row => ({ ...row, teaserMediaId: null }));
  }

  private commentsOpenChanged(commentsOpen: boolean): void {
    this.extras.update(row => ({ ...row, commentsOpen }));
  }

  protected periodChanged(side: 'visibleFrom' | 'visibleUntil', value: string | null): void {
    this.extras.update(row => ({ ...row, [side]: value }));
  }

  protected announce(key: string, values: Record<string, string | number>): void {
    this.status.set(this.text.translate(key, values));
  }

  private focus(key: string, target: 'name' | 'heading' | 'up' | 'down'): void {
    afterNextRender(
      () =>
        this.sections()
          .find(section => section.row().key === key)
          ?.focus(target),
      { injector: this.injector },
    );
  }

  private focusElement(selector: string, fallback?: string): void {
    afterNextRender(
      () => {
        const element =
          this.host.nativeElement.querySelector<HTMLElement>(selector) ??
          (fallback ? this.host.nativeElement.querySelector<HTMLElement>(fallback) : null);
        element?.focus();
      },
      { injector: this.injector },
    );
  }

  public canLeave(): boolean | Promise<boolean> {
    if (this.busy()) return false;
    if (!this.dirty()) return true;
    return this.confirmDiscard();
  }

  private confirmDiscard(): Promise<boolean> {
    this.leaving.set(true);
    return new Promise(resolve => {
      this.leaveResult = resolve;
    });
  }

  protected unload(event: BeforeUnloadEvent): void {
    if (this.dirty() || this.busy()) event.preventDefault();
  }

  protected resolveLeave(answer: boolean): void {
    this.leaving.set(false);
    this.leaveResult?.(answer);
    this.leaveResult = null;
  }
}

function injectSite(injector: Injector): SiteApi {
  return injector.get(SiteApi);
}
