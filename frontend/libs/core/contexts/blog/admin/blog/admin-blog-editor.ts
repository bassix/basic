import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  Injector,
  inject,
  linkedSignal,
  output,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { rxResource, takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { disabled, FormField, form } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  AdminContentApi,
  type AdminLanguageState,
  type ApiError,
  type BlockTypeSchema,
  BlockTypesApi,
  MediaAdminApi,
  ModuleState,
  type PageBlock,
  type PublicationReference,
  type ReleaseMedia,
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
  Select,
  Skeleton,
  Tab,
  Tabs,
  Textarea,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type AdminBlogPost,
  type AdminBlogTerm,
  BlogAdminApi,
  type BlogPostChange,
  BlogTaxonomyApi,
} from '@basic/contexts/blog/api';
import { ContentPlacements } from '@basic/contexts/content/admin/content';
import {
  BlockEditor,
  type BlockErrors,
  BlockExamples,
  BlogBodyEditor,
  blockErrors,
  blockPayload,
  errorLocale,
  LIST_ERROR,
  type PageChoice,
} from '@basic/contexts/content/blocks';
import { CONTENT_STATE_TONES, contentParams, contentView } from '@basic/contexts/content/list-data';
import {
  BlogCategoryChoices,
  BlogTagInput,
  blogSlug,
  LanguageStrip,
  laterBlockNotice,
  PublishDialog,
  publicationDateLabel,
  publicationFailureReason,
  publicationReferences,
  publicationTimestamp,
  VisibilityPeriod,
  visibilityBoundary,
  unpublished,
} from '@basic/contexts/content/publication';
import { type MediaAsset, MediaPicker } from '@basic/contexts/media';
import { AdminLanguage } from '@basic/features/admin-language';
import { AdminPageLabel, type LeaveConfirmation } from '@basic/features/admin-layout';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import {
  DEFAULT_LOCALE,
  editorLanguage,
  editorLanguageQuery,
  isLocale,
  LANGUAGE_NAMES,
  type Locale,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, firstValueFrom, map, type Observable, of, switchMap, tap } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import { blogChange, blogError, blogModel, validTranslation } from './blog-data';
import { pageContentText } from './page-content-text';

interface LoadedBlogContent {
  readonly post: AdminBlogPost | null;
  readonly items: readonly AdminBlogTerm[];
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    AdminPageActions,
    AdminSaveRecovery,
    AccordionItem,
    Checkbox,
    VisibilityPeriod,
    NgTemplateOutlet,
    Alert,
    Badge,
    BlockEditor,
    BlockExamples,
    BlogCategoryChoices,
    BlogTagInput,
    Button,
    Dialog,
    ErrorState,
    FormField,
    FormFieldWrapper,
    Input,
    LanguageStrip,
    PublishDialog,
    Select,
    BlogBodyEditor,
    ContentPlacements,
    MediaPicker,
    RouterLink,
    Skeleton,
    Tab,
    Tabs,
    Textarea,
    TranslocoPipe,
  ],
  selector: 'bx-admin-blog-editor',
  styleUrl: './admin-blog-editor.scss',
  templateUrl: './admin-blog-editor.html',
})
export class AdminBlogEditor implements LeaveConfirmation {
  protected readonly saveFailure = new AdminSaveFailure();
  protected readonly stateTones = CONTENT_STATE_TONES;
  protected readonly periodDirty = signal(false);
  protected markPeriodDirty(): void {
    if (this.writable() && !this.busy()) this.periodDirty.set(true);
  }
  protected readonly periodErrors = signal<Readonly<Record<string, string>>>({});
  private readonly period = viewChild(VisibilityPeriod);
  private readonly blockEditors = viewChildren(BlockEditor);
  protected readonly periodLine = computed(() =>
    visibilityBoundary(this.post()?.visibleFrom ?? null, this.post()?.visibleUntil ?? null),
  );
  protected readonly periodLabel = publicationDateLabel;
  protected setPeriod(side: 'visibleFrom' | 'visibleUntil', value: string | null): void {
    if (!this.writable() || !this.session.can('blog.publish') || this.busy()) return;
    this.model.update(model => ({ ...model, [side]: value }));
    this.periodErrors.set({});
  }
  public readonly saved = output<AdminBlogPost>();
  /** Stored language states own publication actions; the post date remains available. */
  protected readonly languageStates = computed(() =>
    this.stripStates().some(row => row.version > 0),
  );
  protected readonly live = computed(
    () =>
      !this.trashed() &&
      this.languageStates() &&
      this.stripStates().some(row => row.state === 'published'),
  );
  protected readonly legacyLive = computed(
    () => !this.trashed() && !this.languageStates() && this.publicationState() === 'published',
  );
  protected readonly pendingLanguages = computed(() =>
    this.languages.filter(language =>
      this.stripStates().some(
        row =>
          row.locale === language.locale && row.state === 'published' && row.unpublishedChanges,
      ),
    ),
  );
  protected readonly pendingNames = computed(() =>
    this.pendingLanguages()
      .map(language => language.name)
      .join(', '),
  );
  protected readonly saveAction = signal<'draft' | 'publish'>('draft');
  protected readonly publishError = signal('');
  protected readonly placements = viewChild(ContentPlacements);
  protected readonly languagePath = linkedSignal({
    source: () => this.post()?.id,
    computation: (): string | undefined => undefined,
  });
  protected readonly publicationUrl = computed(() => {
    if (this.dirty()) return undefined;
    if (this.languagePath()) return this.languagePath();
    const paths = this.post()?.paths;
    if (this.notice() !== 'admin.blog.publishedNotice' || !paths) return undefined;
    return paths[this.contentLocale()] ?? Object.values(paths)[0];
  });
  private readonly strip = viewChild(LanguageStrip);
  private readonly toast = inject(ToastService);
  private readonly refusal = inject(RefusalNotice);
  private readonly route = inject(ActivatedRoute);
  private readonly creationKind = signal(
    this.validKind(this.route.snapshot.queryParamMap.get('kind')),
  );
  protected readonly kind = computed(() =>
    this.post() === null
      ? this.params().get('id') === null
        ? this.creationKind()
        : null
      : (this.post()?.kind ?? 'post'),
  );
  protected readonly isPage = computed(() => this.kind() === 'page');
  protected readonly choosingKind = computed(
    () => this.params().get('id') === null && this.kind() === null,
  );
  private validKind(value: string | null): 'page' | 'post' | null {
    return value === 'page' || value === 'post' ? value : null;
  }
  /** After a type choice the choice buttons disappear: focus moves to the first field of the new form. */
  private readonly focusFirstField = signal(false);
  protected chooseKind(kind: 'page' | 'post'): void {
    if (kind === 'post' && !this.modules.active('blog')) return;
    this.focusFirstField.set(true);
    this.creationKind.set(kind);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { kind },
      replaceUrl: true,
    });
  }
  protected cancelCreation(): void {
    void this.router.navigate([this.backPath], { queryParams: this.backParams, replaceUrl: true });
  }
  protected translationLocale(value: unknown): Locale {
    return isLocale(value) ? value : DEFAULT_LOCALE;
  }
  protected editorText(key: string): string {
    return pageContentText(key, this.isPage());
  }
  public hasChanges(): boolean {
    return this.dirty();
  }
  public isBusy(): boolean {
    return this.busy();
  }
  public currentPost(): AdminBlogPost | null {
    return this.post();
  }

  private readonly injector = inject(Injector);
  private readonly api = inject(BlogAdminApi);
  protected readonly placePost = (
    id: string,
    listing: string,
  ): ReturnType<BlogAdminApi['showInBlog']> => this.api.showInBlog(id, listing);
  private readonly mediaApi = inject(MediaAdminApi);
  private readonly taxonomy = inject(BlogTaxonomyApi);
  private readonly blockTypesApi = inject(BlockTypesApi);
  private readonly contentApi = inject(AdminContentApi);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private readonly text = inject(TranslocoService);
  private readonly textLanguage = toSignal(this.text.langChanges$);
  private readonly pageLabel = inject(AdminPageLabel);
  private readonly retainedList: unknown =
    this.router.currentNavigation()?.extras.state?.['contentList'];
  private readonly previousUrl =
    typeof this.retainedList === 'string' &&
    /^\/content(?:\/(?:pages|posts))?(?:\?|$)/.test(this.retainedList)
      ? this.router.parseUrl(this.retainedList)
      : (this.router.currentNavigation()?.previousNavigation?.finalUrl ??
        this.router.lastSuccessfulNavigation()?.finalUrl);
  private readonly previousPath = this.previousUrl?.root.children['primary']?.segments
    .map(row => row.path)
    .join('/');
  protected readonly backPath =
    this.previousPath === 'content/pages'
      ? '/content/pages'
      : this.previousPath === 'content/posts'
        ? '/content/posts'
        : '/content';
  protected readonly backParams =
    this.previousPath === this.backPath.slice(1)
      ? {
          ...contentParams(contentView(key => this.previousUrl?.queryParamMap.get(key) ?? null)),
          // Keep an implicit list default implicit; explicit sorts still survive the return.
          ...(this.previousUrl?.queryParamMap.has('sort') ? {} : { sort: null }),
        }
      : {};
  protected readonly heading = computed(() =>
    this.kind() === null
      ? 'admin.pages.area.chooseType'
      : this.isPage()
        ? this.post() === null
          ? 'admin.pages.editor.create'
          : 'admin.pages.editor.edit'
        : this.post() === null
          ? 'admin.blog.create'
          : 'admin.blog.edit',
  );
  private readonly firstChoice = viewChild<Button, ElementRef<HTMLElement>>('firstChoice', {
    read: ElementRef,
  });
  constructor() {
    afterRenderEffect(() => {
      if (this.error() !== 'admin.legal.conflict.text') return;
      const notice = this.host.querySelector<HTMLElement>('.save-error');
      notice?.focus();
      notice?.scrollIntoView?.({ block: 'nearest' });
    });
    effect(() => {
      if (this.dirty() && !this.busy()) this.publishError.set('');
    });
    effect(() => {
      this.textLanguage();
      this.pageLabel.set(this.text.translate(this.heading()));
    });
    // the kind of the item decides which entry of the sidebar is the current one (a post marks Posts)
    effect(() => {
      const kind = this.kind();

      this.pageLabel.setFacts(kind === null ? {} : { kind });
    });
    afterRenderEffect({
      read: () => {
        this.firstChoice()?.nativeElement.querySelector('button')?.focus();
        if (this.focusFirstField() && this.loaded.hasValue() && !this.choosingKind()) {
          const field = this.host.querySelector<HTMLElement>('.translation input');
          if (field) {
            field.focus();
            this.focusFirstField.set(false);
          }
        }
      },
    });
    this.destroy.onDestroy(() => {
      this.pageLabel.set(null);
      this.pageLabel.setFacts({});
    });
  }
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly params = toSignal(inject(ActivatedRoute).paramMap, { requireSync: true });
  private decide: ((leave: boolean) => void) | null = null;
  protected readonly modules = inject(ModuleState);
  protected readonly session = inject(AdminSession);
  protected readonly language = inject(AdminLanguage);
  protected readonly languages = SUPPORTED_LOCALES.map(locale => ({
    locale,
    name: LANGUAGE_NAMES[locale],
  }));
  protected readonly languageOptions = this.languages.map(language => ({
    value: language.locale,
    label: language.name,
  }));
  protected readonly selected = signal(
    editorLanguage(SUPPORTED_LOCALES, this.route.snapshot.queryParamMap.get('contentLocale')),
  );
  protected readonly busy = signal(false);
  protected readonly picker = signal(false);
  protected readonly selectedTeaser = rxResource({
    params: () =>
      this.session.can('media.read') ? (this.model().teaserMediaId ?? undefined) : undefined,
    stream: ({ params }) => this.mediaApi.get(params),
  });
  protected readonly teaserTrashed = computed(
    () => this.selectedTeaser.hasValue() && this.selectedTeaser.value()?.trashed === true,
  );
  protected readonly teaserPreview = computed(() => {
    const asset = this.selectedTeaser.hasValue() ? this.selectedTeaser.value() : undefined;
    if (asset?.trashed || asset?.status !== 'ready') return null;
    return (
      asset.variants
        .filter(row => row.mime === 'image/webp')
        .sort((a, b) => a.width - b.width)
        .find(row => row.width >= 480) ??
      asset.variants.at(-1) ??
      null
    );
  });
  protected readonly libraryCaption = computed(() => {
    if (!this.writable() || !this.session.can('media.read')) return '';
    const asset = this.selectedTeaser.hasValue() ? this.selectedTeaser.value() : null;
    if (asset?.status !== 'ready' || asset.trashed || asset.id !== this.model().teaserMediaId)
      return '';
    return asset.caption?.[this.contentLocale()]?.trim() ?? '';
  });

  protected setCaption(teaserCaption: string): void {
    if (!this.writable() || this.busy()) return;
    const locale = this.contentLocale();
    this.model.update(model => ({
      ...model,
      translations: {
        ...model.translations,
        [locale]: { ...model.translations[locale], teaserCaption },
      },
    }));
  }

  protected readonly teaserAlt = computed(() => {
    const asset = this.selectedTeaser.hasValue() ? this.selectedTeaser.value() : undefined;
    return asset?.alt?.[this.contentLocale()] ?? '';
  });
  protected readonly contentLocale = computed(
    () => this.languages[this.selected()]?.locale ?? DEFAULT_LOCALE,
  );
  protected readonly confirming = signal<'withdraw' | 'move' | 'purge' | null>(null);
  protected readonly canCloseConfirmation = (): boolean => !this.busy();
  protected readonly leaving = signal(false);
  protected readonly notice = signal('');
  protected readonly toolbarNote = computed(() => {
    this.textLanguage();
    const note =
      this.live() && !this.dirty()
        ? ''
        : this.text.translate<string>(
            this.dirty()
              ? 'admin.settings.unsaved'
              : this.editorText(this.notice() || 'admin.settings.upToDate'),
          );
    const publication = this.legacyLive()
      ? this.text.translate<string>(this.editorText('admin.blog.liveWarning'))
      : '';
    // "Unsaved changes" is no sentence: without a mark it runs into the next one.
    return [note, this.releasedNotice(), publication]
      .filter(Boolean)
      .reduce((text, part) => text + (/[.!?]$/.test(text) ? ' ' : ' · ') + part);
  });
  protected readonly error = signal('');
  /** The last request has read the entry again; an error is no failed save then. */
  protected readonly reloading = signal(false);
  protected readonly kindError = signal('');
  protected readonly publishDialog = viewChild.required(PublishDialog);
  protected readonly releasedNotice = signal('');
  protected readonly savingImages = signal(false);
  private pendingSave: { readonly id: string; readonly change: BlogPostChange } | null = null;
  protected readonly saveWithImages = async (
    releaseMedia: readonly ReleaseMedia[],
  ): Promise<void> => {
    const pending = this.pendingSave;
    if (pending === null || !this.writable() || this.busy()) return;
    this.begin();
    this.busy.set(true);
    try {
      const post = await firstValueFrom(
        adminMutation(this.api.save(pending.id, { ...pending.change, releaseMedia }), {
          failure: this.saveFailure,
          retry: () => this.publishDialog()?.confirm(),
        }).pipe(takeUntilDestroyed(this.destroy)),
      );
      await this.refreshTags();
      this.apply(post);
      this.notice.set('admin.blog.saved');
      this.saved.emit(post);
    } finally {
      this.busy.set(false);
    }
  };
  protected saveDialogClosed(): void {
    this.saveFailure.clear();
    this.savingImages.set(false);
    this.pendingSave = null;
  }
  protected readonly stripStates = linkedSignal<readonly AdminLanguageState[]>(
    () => this.post()?.languageStates ?? [],
  );
  /** A language should be public by now, and nothing published it (issue 3055). */
  protected readonly overdue = computed(() => this.stripStates().some(row => row.overdue === true));
  protected readonly currentFailure = computed(() => {
    const code = (
      this.stripStates().length > 0 ? this.stripStates() : (this.post()?.languageStates ?? [])
    ).find(row => row.locale === this.contentLocale())?.publishFailure;
    return code
      ? this.text.translate('admin.publishDialog.scheduledFailure', {
          reason: this.text.translate<string>(publicationFailureReason(code)).replace(/[.!?]$/, ''),
        })
      : null;
  });
  protected readonly publicationTitle = computed(() =>
    this.model().translations[this.contentLocale()].title.trim() !== ''
      ? this.model().translations[this.contentLocale()].title
      : (this.post()?.translations[0]?.title ?? ''),
  );
  protected readonly publishWithImages = async (
    releaseMedia: readonly ReleaseMedia[],
  ): Promise<void> => {
    const post = this.post();
    if (
      post === null ||
      this.trashed() ||
      this.busy() ||
      this.dirty() ||
      !this.session.can('blog.publish')
    )
      return;
    const at = this.publicationAt();
    const listingId = this.placements()?.listingId();
    this.begin();
    this.busy.set(true);
    try {
      const request =
        typeof at === 'string' && this.session.can('blog.write')
          ? adminMutation(
              this.api.save(post.id, {
                ...blogChange(
                  this.model(),
                  post,
                  this.kind() ?? undefined,
                  this.prefill(),
                  this.loaded.value()?.items.find(row => row.isDefault)?.id,
                ),
                status: 'published',
                ...(listingId ? { listingId } : {}),
                releaseMedia,
              }),
              {
                failure: this.saveFailure,
                retry: () => this.publishDialog()?.confirm(),
              },
            )
          : adminMutation(
              listingId
                ? this.api.publish(post.id, true, releaseMedia, listingId)
                : this.api.publish(post.id, true, releaseMedia),
              {
                failure: this.saveFailure,
                retry: () => this.publishDialog()?.confirm(),
              },
            );
      const changed = await firstValueFrom(request.pipe(takeUntilDestroyed(this.destroy)));
      this.apply(changed);
      this.notice.set(
        changed.publicationState === 'scheduled'
          ? 'admin.blog.scheduledNotice'
          : 'admin.blog.publishedNotice',
      );
      this.saved.emit(changed);
    } finally {
      this.busy.set(false);
    }
  };
  protected publicationCompleted(count: number): void {
    this.releasedNotice.set(
      count > 0 && this.publicationState() !== 'scheduled'
        ? this.text.translate(
            'admin.publishDialog.released.' +
              new Intl.PluralRules(this.language.locale()).select(count),
            { count },
          )
        : '',
    );
  }
  protected publicationConflict(error: ApiError): void {
    this.error.set(blogError(error));
  }
  protected async requestPublication(): Promise<void> {
    if (this.trashed() || this.busy() || this.dirty() || !this.session.can('blog.publish')) return;
    if (this.post()?.status === 'published') {
      this.confirming.set('withdraw');
      return;
    }
    this.savingImages.set(false);
    this.error.set('');
    this.releasedNotice.set('');
    this.busy.set(true);
    try {
      await this.publishDialog().show();
    } finally {
      this.busy.set(false);
    }
  }
  protected readonly post = signal<AdminBlogPost | null>(null);
  protected readonly trashed = computed(() => this.post()?.trashed === true);
  protected readonly writable = computed(() => !this.trashed() && this.session.can('blog.write'));
  protected readonly model = signal(blogModel(null));
  protected readonly baseline = signal(JSON.stringify(this.model()));
  /** The ordered blocks of a page (plan 32): one shared list, saved with the page next to the text fields. */
  protected readonly blocks = signal<readonly PageBlock[]>([]);
  private readonly blocksBaseline = signal('[]');
  protected readonly blockErrors = signal<BlockErrors>({});
  /**
   * A page is edited as blocks when it holds no Markdown body yet; a page that has only the old body keeps the
   * Markdown editor until the upgrade command converts it (R-32-81), and a post never gets blocks (decision 2).
   */
  protected readonly blockMode = computed(() => {
    if (!this.isPage()) return false;
    const post = this.post();
    return (
      (post?.blocks?.length ?? 0) > 0 ||
      (post?.translations ?? []).every(row => row.bodyMarkdown.trim() === '')
    );
  });
  /** The server keeps staged upgrade blocks out of the public page until the commit. */
  protected readonly stagedBody = computed(() => this.post()?.blocksStaged === true);
  protected readonly blockTypes = rxResource({
    params: () => (this.blockMode() && this.session.can('blog.read') ? 'catalog' : undefined),
    stream: () => this.blockTypesApi.get(),
  });
  protected readonly blockSchemas = computed<readonly BlockTypeSchema[]>(
    () => this.blockTypes.value()?.types ?? [],
  );
  /** The Pages a `page` field can point to: the pages of the Content list that have a place in the structure. */
  private readonly pageList = rxResource({
    params: () => (this.blockMode() && this.session.can('blog.read') ? 'pages' : undefined),
    stream: () =>
      this.contentApi.list({ kind: 'page', sort: 'title', direction: 'asc', pageSize: 100 }),
  });
  protected readonly pageChoices = computed<readonly PageChoice[]>(() =>
    (this.pageList.value()?.items ?? []).flatMap(item => {
      const pageId = item.placements.find(place => place.pageId !== undefined)?.pageId;
      return pageId === undefined || item.id === this.post()?.id
        ? []
        : [{ value: pageId, label: item.title }];
    }),
  );
  protected readonly dirty = computed(
    () =>
      this.periodDirty() ||
      JSON.stringify(this.model()) !== this.baseline() ||
      JSON.stringify(this.blocks()) !== this.blocksBaseline(),
  );
  /** The "now" the date field started with; kept out of the request until the editor changes it. */
  private readonly prefill = signal(this.model().publishedAtLocal);
  protected readonly publicationAt = computed(() =>
    publicationTimestamp(
      this.model().publishedAtLocal === this.prefill() ? '' : this.model().publishedAtLocal,
      this.post()?.publishedAt ?? null,
    ),
  );
  protected readonly publicationState = computed(
    () => this.post()?.publicationState ?? this.post()?.status ?? 'draft',
  );
  protected readonly scheduled = computed(() => {
    const at = this.publicationAt();
    return typeof at === 'string' && new Date(at).getTime() > Date.now();
  });
  protected readonly publicationAction = computed(() => {
    if (this.post()?.status === 'published')
      return this.publicationState() === 'scheduled'
        ? 'admin.blog.cancelSchedule'
        : 'admin.blog.withdraw';
    return this.scheduled() && this.session.can('blog.write')
      ? 'admin.blog.schedule'
      : 'admin.blog.publish';
  });
  protected readonly publicationConfirmation = computed(() => {
    if (this.confirming() === 'move') return 'admin.blog.trash.confirmMove';
    if (this.confirming() === 'purge') return 'admin.blog.trash.confirmPurge';
    if (this.confirming() === 'withdraw')
      return this.publicationState() === 'scheduled'
        ? 'admin.blog.confirmCancelSchedule'
        : 'admin.blog.confirmWithdraw';
    return this.scheduled() && this.session.can('blog.write')
      ? 'admin.blog.confirmSchedule'
      : 'admin.blog.confirmPublish';
  });
  /** The blocks that start later, named in the publish and schedule confirmation. */
  protected readonly laterBlocks = computed(() =>
    this.confirming() === null ? this.blockNotice() : null,
  );
  protected readonly blockNotice = computed(() => {
    this.textLanguage();
    return laterBlockNotice(
      this.blocks(),
      type => {
        const key = `admin.blocks.types.${type}`;
        return typeof this.text.getTranslation(this.text.getActiveLang())[key] === 'string'
          ? this.text.translate<string>(key)
          : type;
      },
      at => publicationDateLabel(at, this.language.locale()),
    );
  });
  protected readonly publicationLabel = computed(() => {
    const at = this.publicationAt();
    return typeof at === 'string' ? publicationDateLabel(at, this.language.locale()) : '';
  });
  protected readonly publicationZone = computed(() => {
    const at = this.publicationAt();
    const date = typeof at === 'string' ? new Date(at) : new Date();
    return (
      new Intl.DateTimeFormat(this.language.locale(), { timeZoneName: 'long' })
        .formatToParts(date)
        .find(part => part.type === 'timeZoneName')?.value ??
      new Intl.DateTimeFormat().resolvedOptions().timeZone
    );
  });
  protected readonly seoOpen = signal(false);
  protected readonly editor = form(this.model, path => {
    disabled(path, () => !this.writable() || this.busy());
    disabled(path.publishedAtLocal, () => !this.session.can('blog.publish'));
  });
  /** Saved slugs and manual edits are never rewritten by title changes. */
  protected readonly manualSlugs = new Set<Locale>();
  protected suggestSlug(locale: Locale, title: string): void {
    if (this.manualSlugs.has(locale) || !this.writable() || this.busy()) return;
    this.model.update(model => ({
      ...model,
      translations: {
        ...model.translations,
        [locale]: { ...model.translations[locale], slug: blogSlug(title) },
      },
    }));
  }
  protected readonly loaded = rxResource({
    params: () =>
      this.session.can('blog.read')
        ? { id: this.params().get('id'), kind: this.creationKind() }
        : undefined,
    stream: ({ params }): Observable<LoadedBlogContent> => {
      const post: Observable<AdminBlogPost | null> =
        params.id === null ? of(null) : this.api.get(params.id);
      return post.pipe(
        switchMap(post => {
          const categories: Observable<{ readonly items: readonly AdminBlogTerm[] }> =
            (post === null ? params.kind : (post.kind ?? 'post')) === 'post'
              ? this.termsWithRetainedTrash('categories', post?.categoryIds ?? [])
              : of({ items: [] });
          return categories.pipe(map(({ items }) => ({ post, items })));
        }),
        tap(({ post, items }) => this.apply(post, items)),
      );
    },
  });
  /** The existing tags that the tag field suggests; read again after a save created new ones. */
  protected readonly tagTerms = rxResource({
    params: () =>
      this.session.can('blog.read') && this.kind() === 'post'
        ? (this.post()?.id ?? 'new')
        : undefined,
    stream: () =>
      this.termsWithRetainedTrash('tags', this.post()?.tagIds ?? []).pipe(
        catchError(() => of(null)),
      ),
  });
  /** Normal choices stay complete; only already assigned missing identities are read from Trash. */
  private termsWithRetainedTrash(
    kind: 'tags' | 'categories',
    selected: readonly string[],
  ): Observable<{ readonly items: readonly AdminBlogTerm[] }> {
    return this.taxonomy.list(kind).pipe(
      switchMap(normal => {
        const missing = new Set(selected.filter(id => !normal.items.some(term => term.id === id)));
        return missing.size === 0
          ? of(normal)
          : this.taxonomy.list(kind, undefined, true).pipe(
              map(trash => ({
                items: [...normal.items, ...trash.items.filter(term => missing.has(term.id))],
              })),
            );
      }),
    );
  }
  protected readonly loadError = computed(() => blogError(this.loaded.error()));

  public canLeave(): boolean | Promise<boolean> {
    if (this.busy()) return false;
    if (!this.dirty()) return true;
    this.leaving.set(true);
    return new Promise(resolve => {
      this.decide = resolve;
    });
  }
  protected answer(leave: boolean): void {
    this.decide?.(leave);
    this.decide = null;
    this.leaving.set(false);
  }
  protected unload(event: BeforeUnloadEvent): void {
    if (this.dirty() || this.busy()) event.preventDefault();
  }
  protected changeLanguage(locale: string): void {
    const index = this.languages.findIndex(language => language.locale === locale);
    if (index !== -1) this.selected.set(index);
  }
  protected categoryName(item: AdminBlogTerm): string {
    return (
      item.translations.find(row => row.locale === this.languages[this.selected()]?.locale)?.name ??
      item.translations[0]?.name ??
      ''
    );
  }
  protected category(id: string, checked: boolean): void {
    if (!this.writable() || this.busy()) return;
    this.model.update(value => ({
      ...value,
      categoryIds: checked
        ? [...new Set([...value.categoryIds, id])]
        : value.categoryIds.filter(item => item !== id),
    }));
  }
  protected tags(change: {
    readonly ids?: readonly string[];
    readonly names?: readonly string[];
  }): void {
    if (!this.writable() || this.busy()) return;
    this.model.update(value => ({
      ...value,
      tagIds: change.ids ?? value.tagIds,
      newTags: change.names ?? value.newTags,
    }));
  }
  protected image(item: MediaAsset): void {
    if (
      !this.writable() ||
      item.trashed ||
      !this.session.can('media.read') ||
      this.busy() ||
      item.kind !== 'image' ||
      item.status !== 'ready'
    )
      return;
    this.model.update(value => ({ ...value, teaserMediaId: item.id }));
  }
  protected clearImage(): void {
    if (this.writable() && !this.busy())
      this.model.update(value => ({ ...value, teaserMediaId: null }));
  }
  protected reviewReference(item: PublicationReference): void {
    const locale = item.usedIn.find(use => use.locale !== undefined)?.locale;
    if (locale !== undefined) this.selected.set(SUPPORTED_LOCALES.indexOf(locale));
    afterNextRender(
      () => {
        const selector = item.usedIn.some(use => use.place === 'teaser')
          ? '[aria-labelledby="blog-image"] button'
          : 'bx-tab:not([hidden]) bx-blog-body-editor textarea, bx-tab:not([hidden]) bx-block-editor button';
        this.host.querySelector<HTMLElement>(selector)?.focus();
      },
      { injector: this.injector },
    );
  }
  public async save(event?: Event, publish = false): Promise<void> {
    event?.preventDefault();
    if (!this.writable() || this.busy() || this.kind() === null) return;
    this.begin();
    const opener = this.host.ownerDocument.activeElement;
    this.saveAction.set(publish ? 'publish' : 'draft');
    if (this.period()?.validate() === false) return;
    for (const editor of this.blockEditors()) {
      if (editor.validatePeriods()) continue;
      this.selected.set(SUPPORTED_LOCALES.indexOf(editor.locale()));
      afterNextRender(() => editor.validatePeriods(), { injector: this.injector });
      return;
    }
    if (
      this.host.querySelector<HTMLInputElement>('.publication-time input')?.validity.badInput ===
        true ||
      this.publicationAt() === undefined ||
      (this.post()?.status === 'published' && this.publicationAt() === null)
    ) {
      this.error.set('admin.blog.invalidDate');
      this.host.querySelector<HTMLInputElement>('.publication-time input')?.focus();
      return;
    }
    let change = blogChange(
      this.model(),
      this.post(),
      this.kind() ?? undefined,
      this.prefill(),
      this.loaded.value()?.items.find(row => row.isDefault)?.id,
    );
    if (!this.session.can('blog.publish')) {
      const { visibleFrom: _from, visibleUntil: _until, ...withoutPeriod } = change;
      change = withoutPeriod;
    }
    if (this.isPage()) {
      const browser = this.host.ownerDocument.defaultView;
      if (!browser) return;
      const slug = 'content-' + (this.post()?.id ?? browser.crypto.randomUUID());
      change = {
        ...change,
        translations: change.translations.map(row => ({ ...row, slug: row.slug || slug })),
      };
    }
    if (this.blockMode() && this.blocks().length === 0) {
      this.showBlockErrors({ [LIST_ERROR]: 'required' });
      return;
    }
    if (this.blockMode()) change = { ...change, blocks: blockPayload(this.blocks()) };
    const invalid = change.translations.find(row => !validTranslation(row, !this.blockMode()));
    if (change.translations.length === 0 || invalid !== undefined) {
      this.error.set('admin.blog.invalid');
      this.selected.set(invalid === undefined ? 0 : SUPPORTED_LOCALES.indexOf(invalid.locale));
      // what still stands in the closed section can be the reason why this language counts as started
      if (invalid?.seoTitle || invalid?.metaDescription || invalid?.noindex) this.seoOpen.set(true);
      setTimeout(() =>
        this.host.querySelector<HTMLInputElement>('bx-tab:not([hidden]) input')?.focus(),
      );
      return;
    }
    await this.run(
      async () => {
        let post: AdminBlogPost;
        try {
          post = await firstValueFrom(
            adminMutation(this.api.save(this.post()?.id ?? null, change), {
              failure: this.saveFailure,
              reload: () => this.reload(),
              retry: () => this.save(),
            }).pipe(takeUntilDestroyed(this.destroy)),
          );
        } catch (error) {
          const problem = toApiError(error);
          const references =
            problem.status === 422 ? publicationReferences(problem.references) : undefined;
          const id = this.post()?.id;
          if (id === undefined || !references?.length) throw error;
          this.pendingSave = { id, change };
          this.savingImages.set(true);
          await this.publishDialog().show(undefined, undefined, references);
          return;
        }
        await this.refreshTags();
        const wasLive = this.live();
        this.apply(post);
        if (wasLive)
          await this.savedLive(post, publish, opener instanceof HTMLElement ? opener : null);
        else this.notice.set('admin.blog.saved');
        this.saved.emit(post);
        return post.id;
      },
      () => this.save(undefined, publish),
    );
    const post = this.post();
    if (!this.destroy.destroyed && post !== null && this.params().get('id') === null) {
      await this.router.navigate(['/content', post.id], {
        replaceUrl: true,
        queryParams: editorLanguageQuery(this.contentLocale()),
        state: {
          contentList: this.router.serializeUrl(
            this.router.createUrlTree([this.backPath], { queryParams: this.backParams }),
          ),
        },
      });
    }
  }
  private async savedLive(
    post: AdminBlogPost,
    publish: boolean,
    opener: HTMLElement | null,
  ): Promise<void> {
    const ordered = this.languages.flatMap(language =>
      (post.languageStates ?? []).filter(row => row.locale === language.locale),
    );
    const result =
      publish && this.session.can('content.publish')
        ? await this.strip()?.publishPending(ordered, opener)
        : undefined;
    if (this.destroy.destroyed) return;
    if (result !== undefined) {
      // Language transitions can also change the content version; the next save needs the current one.
      try {
        const latest = await firstValueFrom(
          this.api.get(post.id).pipe(takeUntilDestroyed(this.destroy)),
        );
        this.apply({ ...latest, languageStates: result.states });
      } catch {
        this.post.set({ ...post, languageStates: result.states });
      }
      this.stripStates.set(result.states);
      if (result.failed.length > 0) this.publishError.set(unpublished(result.failed, this.text));
    }
    if ((result?.published.length ?? 0) > 0) {
      this.toast.show(
        this.text.translate('admin.contentPublish.published', {
          languages: result?.published.map(locale => LANGUAGE_NAMES[locale]).join(', '),
        }),
        { kind: 'success' },
      );
    } else if ((result?.failed.length ?? 0) > 0) {
      return; // the message above says already that the text is saved as a draft
    } else if (this.pendingLanguages().length > 0) {
      this.toast.show(this.text.translate('admin.contentPublish.draftSaved'), { kind: 'info' });
    } else this.toast.show(this.text.translate('admin.contentPublish.saved'), { kind: 'success' });
  }
  protected async reload(): Promise<void> {
    const post = this.post();
    if (post === null || this.busy() || this.leaving() || !(await this.canLeave())) return;
    if (this.destroy.destroyed) return;
    const read = async (): Promise<void> => {
      const latest = await firstValueFrom(
        this.api.get(post.id).pipe(takeUntilDestroyed(this.destroy)),
      );
      this.apply(latest);
    };
    await this.run(read, null, true);
  }
  protected prepareLifecycle(action: 'move' | 'purge'): void {
    if (!this.canManageLifecycle(action)) return;
    this.confirming.set(action);
  }
  private canManageLifecycle(action: 'move' | 'restore' | 'purge'): boolean {
    return (
      this.post() !== null &&
      this.session.can('blog.delete') &&
      !this.busy() &&
      !this.dirty() &&
      (action === 'move' ? !this.trashed() : this.trashed())
    );
  }
  protected async restore(): Promise<void> {
    await this.lifecycle('restore');
  }
  private async lifecycle(action: 'move' | 'restore' | 'purge'): Promise<void> {
    const post = this.post();
    if (post === null || !this.canManageLifecycle(action)) return;
    let deleted = false;
    await this.run(async () => {
      if (action === 'purge') {
        await firstValueFrom(
          adminMutation(this.api.remove(post.id), 'outcome').pipe(takeUntilDestroyed(this.destroy)),
        );
        deleted = true;
      } else {
        const changed = await firstValueFrom(
          (action === 'move'
            ? adminMutation(this.api.trash(post.id, post.version), 'outcome')
            : adminMutation(this.api.restore(post.id, post.version), 'outcome')
          ).pipe(takeUntilDestroyed(this.destroy)),
        );
        this.apply(changed);
        this.saved.emit(changed);
      }
      this.confirming.set(null);
      this.toast.show(
        this.text.translate(
          `admin.blog.trash.${action === 'move' ? 'moved' : action === 'restore' ? 'restored' : 'purged'}`,
          { title: this.publicationTitle() },
        ),
        { kind: 'success' },
      );
    });
    if (deleted && !this.destroy.destroyed)
      await this.router.navigate([this.backPath], { queryParams: this.backParams });
  }
  protected async act(): Promise<void> {
    const action = this.confirming();
    if (action === 'move' || action === 'purge') {
      await this.lifecycle(action);
      return;
    }
    const post = this.post();
    if (
      post === null ||
      action === null ||
      this.trashed() ||
      this.busy() ||
      this.dirty() ||
      !this.session.can('blog.publish')
    )
      return;
    this.confirming.set(null);
    const cancelSchedule = this.publicationState() === 'scheduled';
    await this.run(async () => {
      const changed = await firstValueFrom(
        adminMutation(this.api.publish(post.id, false), 'outcome').pipe(
          takeUntilDestroyed(this.destroy),
        ),
      );
      await this.refreshTags();
      this.apply(changed);
      this.notice.set(cancelSchedule ? 'admin.blog.scheduleCancelled' : 'admin.blog.withdrawn');
    });
  }
  /**
   * After a save that created tags: read the tags again before the saved content replaces the form, so that its new
   * chips show their names from the first moment and never their ids (issue 1007). Only then; other saves read nothing.
   */
  private async refreshTags(): Promise<void> {
    if (this.model().newTags.length === 0 || !this.session.can('blog.read')) return;
    this.tagTerms.set(
      await firstValueFrom(
        this.termsWithRetainedTrash('tags', this.model().tagIds).pipe(
          catchError(() =>
            this.termsWithRetainedTrash('tags', this.model().tagIds).pipe(
              catchError(() => of(null)),
            ),
          ),
          takeUntilDestroyed(this.destroy),
        ),
      ),
    );
  }
  private apply(post: AdminBlogPost | null, categories: readonly AdminBlogTerm[] = []): void {
    const sameTeaser =
      post?.teaserMediaId !== null && post?.teaserMediaId === this.model().teaserMediaId;
    this.periodDirty.set(false);
    this.periodErrors.set({});
    this.post.set(post);
    const model = blogModel(post);
    this.manualSlugs.clear();
    for (const locale of SUPPORTED_LOCALES) {
      if (model.translations[locale].slug !== '') this.manualSlugs.add(locale);
    }
    this.prefill.set(
      (post?.publishedAt ?? null) === null && post?.status !== 'published'
        ? model.publishedAtLocal
        : '',
    );
    const defaultCategory =
      post === null && !this.isPage() && model.categoryIds.length === 0
        ? categories.find(item => item.isDefault === true)
        : undefined;
    this.model.set(
      defaultCategory === undefined ? model : { ...model, categoryIds: [defaultCategory.id] },
    );
    this.baseline.set(JSON.stringify(this.model()));
    this.blocks.set(post?.blocks ?? []);
    this.blocksBaseline.set(JSON.stringify(this.blocks()));
    this.blockErrors.set({});
    this.editor().reset();
    if (sameTeaser && this.session.can('media.read')) this.selectedTeaser.reload();
  }
  /** A refused block value shows at its field: open the language it belongs to and put the focus on the first one. */
  private showBlockErrors(errors: BlockErrors): void {
    this.blockErrors.set(errors);
    if (Object.keys(errors).length === 0) return;
    const locale = errorLocale(errors);
    if (locale !== null) this.selected.set(SUPPORTED_LOCALES.indexOf(locale));
    afterNextRender(
      () =>
        this.host
          .querySelector<HTMLElement>(
            'bx-tab:not([hidden]) bx-block-editor [aria-invalid="true"], bx-tab:not([hidden]) bx-block-editor [data-invalid="true"], bx-tab:not([hidden]) bx-block-editor .error',
          )
          ?.focus(),
      { injector: this.injector },
    );
  }
  /** Nothing the attempt before said stays. */
  private begin(): void {
    this.saveFailure.clear();
    this.notice.set('');
    this.error.set('');
    this.publishError.set('');
    this.kindError.set('');
    this.periodErrors.set({});
    this.releasedNotice.set('');
    this.blockErrors.set({});
  }
  private async run(
    action: () => Promise<unknown>,
    retrySave: (() => Promise<void>) | null = null,
    reading = false,
  ): Promise<void> {
    this.begin();
    this.reloading.set(reading);
    this.busy.set(true);
    try {
      await action();
    } catch (error: unknown) {
      if (this.saveFailure.told()) return;
      if (this.saveFailure.capture(error, retrySave, () => this.reload())) return;
      if (error instanceof Error && error.name === 'AbortError') return;
      if (!this.destroy.destroyed) {
        const problem = toApiError(error);
        if (problem.status === 422) {
          this.periodErrors.set(
            Object.fromEntries(
              problem.violations
                .filter(row => /^visible(From|Until)$/.test(row.field))
                .map(row => [row.field, row.code]),
            ),
          );
          if (Object.keys(this.periodErrors()).length > 0)
            afterNextRender(
              () =>
                this.host
                  .querySelector<HTMLInputElement>('bx-visibility-period [aria-invalid="true"]')
                  ?.focus(),
              { injector: this.injector },
            );
          const errors = blockErrors(problem.violations);
          this.showBlockErrors(errors);
          // Image refusals already have a notice at the affected field.
          if (
            Object.keys(errors).length > 0 &&
            problem.violations.every(
              row => row.code === 'invalid_media' && /^blocks\.\d+\./.test(row.field),
            )
          )
            return;
          if (problem.violations.some(row => row.field === 'kind' && row.code === 'immutable')) {
            this.kindError.set('admin.pages.editor.immutableError');
            afterNextRender(
              () => this.host.querySelector<HTMLInputElement>('.content-type input')?.focus(),
              { injector: this.injector },
            );
            return;
          }
        }
        this.error.set(this.refusal.take(error) ?? blogError(error));
      }
    } finally {
      this.busy.set(false);
    }
  }
}
