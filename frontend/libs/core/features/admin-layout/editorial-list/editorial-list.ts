import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  Injector,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { rxResource, takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  ContentAdministrationApi,
  ModuleState,
  type PageAction,
  type PageActionResult,
  PageAdministrationApi,
  type PageListItem,
  PagePublicationApi,
  SiteApi,
  toApiError,
} from '@basic/api';
import {
  ActionBar,
  Alert,
  BlockRegistry,
  Button,
  Chip,
  Dialog,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  Icon,
  IconButton,
  MenuButton,
  Pagination,
  RateLimitNotice,
  RefusalNotice,
  SearchField,
  Select,
  Skeleton,
  Tab,
  Table,
  type TableColumn,
  type TableEntryRow,
  type TableRow,
  type TableSort,
  Tabs,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { BlogTaxonomyApi, blogModule } from '@basic/contexts/blog/metadata';
import {
  blockSummary,
  mediaLabel,
  mediaSourceSet,
  mediaThumbnail,
  PageCreateDialog,
  publicationUses,
  taxonomyPathName,
} from '@basic/contexts/content/list';
import { AdminLanguage } from '@basic/features/admin-language';
import { PagePathConfirmation } from '@basic/features/admin-layout';
import {
  formatTimestamp,
  isLocale,
  LANGUAGE_NAMES,
  type Locale,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { distinctUntilChanged, firstValueFrom, forkJoin, map, type Observable } from 'rxjs';

import { AdminListPreferences } from '../../admin-layout/admin-list-preferences';
import { changedLabelOf } from '../../admin-layout/admin-list-result.pipe';
import { type AdminListResult, AdminListSelection } from '../../admin-layout/admin-list-selection';
import { CONTENT_LIST_PROFILE } from '../../admin-layout/admin-list-state';
import {
  ListLanguageStates,
  PAGE_STATES,
  stateKey,
} from '../../admin-layout/list-language-states/list-language-states';
import { listResource } from '../../admin-layout/list-resource';
import { ListRows } from '../../admin-layout/list-rows/list-rows';
import { ActiveFilters } from '../../admin-layout/list-toolbar/active-filters/active-filters';
import { ListFilters } from '../../admin-layout/list-toolbar/list-filters/list-filters';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '../../admin-layout/list-toolbar/list-toolbar';
import { AdminHints } from '../admin-hints';
import { AdminPageActions } from '../admin-page-label';
import { adminMutation, rateLimitWait } from '../admin-save-recovery/admin-save-failure';
import { PageLifecycle } from '../editorial-lifecycle/editorial-lifecycle';
import {
  contentListItem,
  contentQuery,
  type EditorialListItem,
  type EditorialListPage,
  type EditorialListQuery,
  editorialListView,
  pageActionKey,
  pageActionReason,
  pageQuery,
} from '../editorial-list-data';

import { checkDrafts, type PublicationPlan } from './bulk-publication';

type BulkAction = PageAction | 'publish';
const FILTER_LABELS = {
  type: 'admin.pages.area.type',
  usage: 'admin.content.usage.label',
  state: 'admin.blog.status',
  language: 'admin.list.language',
} as const;

@Component({
  selector: 'bx-admin-page-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminPageActions,
    ActionBar,
    ActiveFilters,
    Alert,
    Button,
    Chip,
    Dialog,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    Icon,
    IconButton,
    ListFilters,
    ListLanguageStates,
    ListRows,
    ListToolbar,
    MenuButton,
    NgTemplateOutlet,
    PageCreateDialog,
    PageLifecycle,
    PagePathConfirmation,
    Pagination,
    RateLimitNotice,
    RouterLink,
    SearchField,
    Select,
    Skeleton,
    Tab,
    Table,
    Tabs,
    TranslocoPipe,
  ],
  templateUrl: './editorial-list.html',
  styleUrl: './editorial-list.scss',
})
export class AdminPageList {
  protected readonly posts = blogModule;
  protected readonly modules = inject(ModuleState);
  protected readonly session = inject(AdminSession);
  private readonly api = inject(PageAdministrationApi);
  private get contentsApi(): ContentAdministrationApi {
    return this.injector.get(ContentAdministrationApi);
  }
  private readonly toast = inject(ToastService);
  private readonly refusal = inject(RefusalNotice);
  protected readonly hints = inject(AdminHints);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly kind =
    this.route.snapshot.data['editorialKind'] === 'content' ? 'content' : 'page';
  protected readonly fixedPost = this.route.snapshot.data['fixedKind'] === 'post';
  protected readonly newLabel = this.fixedPost
    ? 'admin.pages.area.newPost'
    : this.kind === 'content'
      ? 'admin.content.list.new'
      : 'admin.pages.editor.create';
  protected readonly isContent = this.kind === 'content';
  protected readonly base = this.isContent ? '/content/blocks' : '/content/pages';
  protected readonly searchLabel = this.fixedPost
    ? 'admin.pages.area.searchLabel'
    : this.isContent
      ? 'admin.content.search'
      : 'admin.page.list.search';
  protected readonly listKey = this.isContent ? 'admin.content.list.' : 'admin.page.list.';
  protected can(action: string): boolean {
    return this.session.can(this.kind + '.' + action);
  }
  protected readonly language = inject(AdminLanguage);
  private readonly text = inject(TranslocoService);
  private readonly registry = inject(BlockRegistry);
  private readonly lang = toSignal(this.text.langChanges$);
  private readonly preferences = inject(AdminListPreferences);
  private readonly destroy = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly lifecycle = viewChild.required(PageLifecycle);
  protected readonly creation = viewChild.required(PageCreateDialog);
  private readonly paths = viewChild.required(PagePathConfirmation);
  private readonly params = toSignal(
    this.route.queryParamMap.pipe(
      distinctUntilChanged(
        (a, b) =>
          a.get('category') === b.get('category') &&
          a.get('tag') === b.get('tag') &&
          a.get('sort') === b.get('sort') &&
          JSON.stringify(editorialListView(this.kind, key => a.get(key), true)) ===
            JSON.stringify(editorialListView(this.kind, key => b.get(key), true)),
      ),
    ),
    {
      initialValue: this.route.snapshot.queryParamMap,
    },
  );
  protected readonly showTerms = computed(
    () =>
      this.fixedPost &&
      this.modules.active(this.posts.id) &&
      this.session.can('blog.read') &&
      this.can('read'),
  );
  protected readonly view = computed(() =>
    editorialListView(
      this.kind,
      key => {
        if ((key === 'category' || key === 'tag') && !this.showTerms()) return null;
        const value = this.params().get(key);
        if (this.fixedPost && key === 'type') return 'post';
        if (this.fixedPost && key === 'sort' && value === 'type') return null;
        return value;
      },
      this.can('delete'),
    ),
  );
  protected readonly trash = computed(() => this.view().status === 'trash');
  // follows the search that is applied, not the whole view: another tab, filter or page keeps text not sent yet
  protected readonly searchDraft = linkedSignal(computed(() => this.view().search));
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly retryAfter = signal<number | null>(null);
  private readonly access = computed(() => ({
    id: this.session.me()?.id,
    generation: this.session.generation(),
    permissions: [...this.session.permissions()],
  }));
  protected readonly context = computed(() =>
    JSON.stringify({ view: this.view(), locale: this.language.locale(), access: this.access() }),
  );
  protected readonly list = listResource(
    {
      params: () =>
        this.can('read')
          ? { query: this.view(), locale: this.language.locale(), access: this.access() }
          : undefined,
      stream: ({ params }) => this.read(params.query, params.locale),
    },
    { entries: answer => answer.items.length },
  );
  protected readonly site = rxResource({ stream: () => injectSite(this.injector).get() });
  protected readonly data = computed(() => (this.list.hasValue() ? this.list.value() : undefined));
  protected readonly loadRetryAfter = computed(
    () => toApiError(this.list.error()).retryAfter ?? null,
  );
  protected readonly items = computed(() => this.data()?.items ?? []);
  protected readonly rows = computed<readonly TableEntryRow[]>(() =>
    this.items().map(item => ({
      id: item.id,
      selectionId: item.id,
      name: item.title,
      title: item.title,
    })),
  );
  protected readonly selection = new AdminListSelection(
    () =>
      this.list.current() !== undefined && this.actions().length > 0
        ? {
            context: this.context(),
            rows: this.items().map(item => ({ id: item.id, label: item.title })),
          }
        : undefined,
    this.context,
    this.access,
  );
  private readonly toolbar = viewChild<ListToolbar<BulkAction>>(ListToolbar);
  protected readonly result = linkedSignal<AdminListResult | null>(() => {
    this.context();
    return null;
  });
  protected readonly action = signal<BulkAction>('trash');
  protected readonly changedLabel = computed(() => {
    const action = this.action();
    if (this.fixedPost && action !== 'publish') {
      return (
        {
          trash: 'postsMoved',
          restore: 'postsRestored',
          withdraw: 'postsWithdrawn',
          delete: 'postsDeleted',
        } as const
      )[action];
    }
    return action === 'restore' ? 'restored' : changedLabelOf(action);
  });
  protected readonly actions = computed<readonly BulkAction[]>(() => {
    if (!this.can('read')) return [];
    if (this.trash()) return this.can('delete') ? ['restore', 'delete'] : [];
    const actions: BulkAction[] = this.can('delete') ? ['trash'] : [];
    if (
      !this.isContent &&
      (!this.fixedPost || this.modules.active(this.posts.id)) &&
      this.can('publish')
    ) {
      if (this.can('write') && this.session.can('content.read')) actions.push('publish');
      actions.push('withdraw');
    }
    return actions;
  });
  private asked: readonly EditorialListItem[] = [];
  /** What the open question is about: as the list knows it now, or as it was when it has left the page since. */
  private readonly chosen = computed(
    () =>
      (this.selection.pending()?.rows ?? []).flatMap(row => {
        const same = (item: EditorialListItem): boolean => item.id === row.id;
        return this.items().find(same) ?? this.asked.find(same) ?? [];
      }),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  protected readonly publishLocale = linkedSignal<Locale | undefined>(() => {
    this.selection.pending();
    if (!this.site.hasValue()) return undefined;
    const language = this.view().language;
    return language && this.site.value().locales.includes(language)
      ? language
      : this.site.value().defaultLocale;
  });
  protected readonly publication = rxResource({
    params: () => {
      const pending = this.selection.pending();
      const locale = this.publishLocale();
      if (
        !pending ||
        !this.site.hasValue() ||
        this.action() !== 'publish' ||
        !locale ||
        !this.actions().includes('publish')
      )
        return undefined;
      return {
        locale,
        rows: this.chosen(),
      };
    },
    stream: ({ params }) =>
      checkDrafts(
        this.injector.get(PagePublicationApi),
        params.rows,
        params.locale,
        this.session.can('media.publish'),
      ),
  });
  protected readonly plan = computed(() =>
    this.publication.hasValue() && !this.publication.isLoading()
      ? this.publication.value()
      : undefined,
  );
  protected readonly sharedWarnings = computed(() =>
    (this.plan()?.warnings ?? []).map(row => ({
      ...row,
      content: row.names.join(', '),
      languages: row.languages.map(locale => LANGUAGE_NAMES[locale]).join(', '),
    })),
  );
  protected readonly sharedPlural = computed(() =>
    new Intl.PluralRules(this.language.locale()).select(this.sharedWarnings().length),
  );
  protected readonly skipped = computed(() =>
    (this.plan()?.skipped ?? []).map(row => ({
      id: row.id,
      title: this.selection.pending()?.rows.find(item => item.id === row.id)?.label,
      reason: pageActionReason(row.reason),
    })),
  );
  protected readonly futureDates = computed(() => {
    const now = Date.now();
    const dates = this.plan()?.retainedDates;
    return this.chosen().flatMap(item => {
      const date = dates?.get(item.id);
      return date && Date.parse(date) > now
        ? [{ id: item.id, title: item.title, date: formatTimestamp(date, this.language.locale()) }]
        : [];
    });
  });
  private imageName(title: string): string {
    return title === '' ? this.t('media.untitled') : title;
  }
  protected readonly images = computed(() =>
    (this.plan()?.images ?? []).map(row => ({
      id: row.id,
      name: this.imageName(row.asset ? mediaLabel(row.asset, this.language.locale()) : ''),
      thumbnail: row.asset && mediaThumbnail(row.asset),
      sourceSet: row.asset && mediaSourceSet(row.asset),
      uses: publicationUses(row, this.text, true),
    })),
  );
  protected readonly imagePlural = computed(() =>
    new Intl.PluralRules(this.language.locale()).select(this.images().length),
  );
  protected changePublishLocale(locale: string): void {
    if (
      !this.busy() &&
      isLocale(locale) &&
      this.site.hasValue() &&
      this.site.value().locales.includes(locale)
    )
      this.publishLocale.set(locale);
  }
  private async publish(plan: PublicationPlan): Promise<readonly PageActionResult[]> {
    const results = [...plan.skipped];
    const { batches } = plan;
    const context = this.context();
    for (const [index, batch] of batches.entries()) {
      if (this.destroy.destroyed || context !== this.context()) break;
      try {
        const response = await firstValueFrom(
          adminMutation(this.api.publish(batch), 'outcome').pipe(takeUntilDestroyed(this.destroy)),
        );
        results.push(...response.items);
      } catch (error: unknown) {
        const { status } = toApiError(error);
        // Only the in-flight batch can have an unknown outcome. Never replay it.
        if (status >= 400 && status < 500 && status !== 408) {
          const reason = status === 403 ? 'forbidden' : 'failed';
          results.push(...batch.map(({ id }) => ({ id, changed: false, reason })));
        }
        for (const { id } of batches.slice(index + 1).flat()) {
          results.push({ id, changed: false, reason: 'unattempted' });
        }
        break;
      }
    }
    return results;
  }
  protected readonly usedSelection = computed(
    () => this.chosen().filter(item => (item.content?.usedOnCount ?? 0) > 0).length,
  );
  protected readonly trashHome = computed(
    () => this.action() === 'trash' && this.chosen().some(item => item.home),
  );
  protected readonly trashDescendants = computed(
    () => this.action() === 'trash' && this.chosen().some(item => item.hasDescendants),
  );
  protected readonly bulkActions = computed(() =>
    this.actions().map(
      (action): ListAction<BulkAction> => ({
        id: action,
        label: this.t(pageActionKey(action)),
        ...(action === 'trash' || action === 'delete' ? REMOVES : {}),
      }),
    ),
  );
  protected readonly bulkHeading = computed(() => {
    const count = this.selection.pending()?.rows.length ?? 0;
    if (this.action() === 'publish') return this.t('admin.blog.publish');
    return this.t(
      `admin.selection.confirmation.${new Intl.PluralRules(this.language.locale()).select(count)}`,
      { count, action: this.t(pageActionKey(this.action())) },
    );
  });
  protected readonly profile = CONTENT_LIST_PROFILE;
  protected readonly key = pageActionKey;
  protected readonly closeGuard = (): boolean => !this.busy();
  protected readonly types = computed(() => {
    this.lang();
    return ['', 'page', 'post', 'listing'].map(value => ({
      value,
      label: this.t(
        value === ''
          ? 'admin.pages.area.allTypes'
          : value === 'listing'
            ? 'admin.page.type.listing'
            : `admin.pages.area.${value}`,
      ),
    }));
  });
  protected readonly states = computed(() => {
    this.lang();
    return [
      { value: '', label: this.t('admin.list.allStates') },
      ...(this.isContent
        ? PAGE_STATES.filter(value => ['published', 'changes', 'draft'].includes(value))
        : PAGE_STATES
      ).map(value => ({ value, label: this.t(stateKey(value)) })),
    ];
  });
  protected readonly usageOptions = computed(() =>
    ['', 'used', 'unused'].map(value => ({
      value,
      label: this.t('admin.content.usage.' + (value || 'all')),
    })),
  );
  protected readonly languages = computed(() => [
    { value: '', label: this.t('admin.list.allLanguages') },
    ...SUPPORTED_LOCALES.filter(
      locale => !this.site.hasValue() || this.site.value().locales.includes(locale),
    ).map(value => ({
      value,
      label: LANGUAGE_NAMES[value],
    })),
  ]);
  protected readonly terms = rxResource({
    params: () => (this.showTerms() ? this.access() : undefined),
    stream: () => {
      const taxonomy = this.injector.get(BlogTaxonomyApi);
      return forkJoin({ category: taxonomy.list('categories'), tag: taxonomy.list('tags') });
    },
  });
  protected readonly trashedTag = rxResource({
    params: () => {
      const tag = this.view().tag;
      return this.showTerms() &&
        tag &&
        this.terms.hasValue() &&
        !this.terms.value().tag.items.some(term => term.id === tag)
        ? tag
        : undefined;
    },
    stream: ({ params }) =>
      this.injector
        .get(BlogTaxonomyApi)
        .list('tags', undefined, true)
        .pipe(map(result => result.items.find(term => term.id === params) ?? null)),
  });
  protected readonly termFields = computed(() =>
    (['category', 'tag'] as const).map(key => {
      const terms = this.terms.hasValue() ? this.terms.value()[key].items : [];
      const locale = this.language.locale();
      const archived = key === 'tag' && this.trashedTag.hasValue() ? this.trashedTag.value() : null;
      const options = [...terms.filter(term => !term.trashed), ...(archived ? [archived] : [])]
        .map(term => ({
          value: term.id,
          label: taxonomyPathName(term, terms, locale),
        }))
        .sort((a, b) => a.label.localeCompare(b.label, locale));
      const tag = this.view().tag;
      if (
        key === 'tag' &&
        tag &&
        this.trashedTag.hasValue() &&
        !archived &&
        !options.some(option => option.value === tag)
      ) {
        options.push({ value: tag, label: this.t('admin.blog.taxonomy.notFound') });
      }
      return {
        key,
        label: this.t('admin.page.list.' + key),
        options: [
          {
            value: '',
            label: this.t(key === 'tag' ? 'admin.blog.tags.all' : 'admin.blog.allCategories'),
          },
          ...options,
        ],
      };
    }),
  );
  protected readonly filters = computed(() => {
    this.lang();
    const view = this.view();
    const standard = (['search', 'type', 'usage', 'state', 'language'] as const)
      .filter(key => view[key] !== '' && !(this.fixedPost && key === 'type'))
      .map(key => ({
        key,
        name: this.t(key === 'search' ? this.searchLabel : FILTER_LABELS[key]),
        label:
          key === 'usage'
            ? this.t('admin.content.usage.' + view.usage)
            : key === 'state'
              ? this.t(stateKey(view.state || 'draft'))
              : key === 'type'
                ? (this.types().find(option => option.value === view.type)?.label ?? '')
                : key === 'language'
                  ? // also a language that the website no longer offers
                    LANGUAGE_NAMES[view.language || 'en']
                  : view.search,
      }));
    return [
      ...standard,
      ...this.termFields().flatMap(({ key, label, options }) =>
        view[key]
          ? [
              {
                key,
                name: label,
                label:
                  options.find(option => option.value === view[key])?.label ??
                  (this.terms.isLoading() || (key === 'tag' && this.trashedTag.isLoading())
                    ? '…'
                    : this.t(
                        this.terms.error() || (key === 'tag' && this.trashedTag.error())
                          ? 'admin.pages.area.failed'
                          : 'admin.blog.taxonomy.notFound',
                      )),
              },
            ]
          : [],
      ),
    ];
  });
  protected readonly publicationSort = computed(() => {
    this.lang();
    return this.isContent || this.fixedPost
      ? []
      : [{ key: 'publication', label: this.t('admin.pages.area.column.publication') }];
  });
  protected readonly columns = computed<readonly TableColumn[]>(() => {
    this.lang();
    return [
      {
        key: this.isContent ? 'name' : 'title',
        label: this.t(this.isContent ? 'admin.content.list.column.name' : 'admin.blog.title'),
        ...(this.isContent ? { width: 'name' as const } : {}),
        sortable: true,
      },
      this.isContent
        ? {
            key: 'usage',
            label: this.t('admin.content.list.column.usedOn'),
            sortable: true,
            width: 'usage',
          }
        : this.fixedPost
          ? {
              key: 'publication',
              label: this.t('admin.pages.area.column.publication'),
              sortable: true,
              width: 'publication',
            }
          : { key: 'type', label: this.t('admin.pages.area.type'), sortable: true, width: 'type' },
      ...(!this.trash()
        ? [
            {
              key: 'state',
              label: this.t('admin.list.column.languages'),
              sortable: !this.isContent,
              width: 'states' as const,
            },
          ]
        : []),
      {
        key: 'changed',
        label: this.t('admin.pages.area.column.changed'),
        sortable: true,
        width: 'changed',
      },
      {
        key: 'actions',
        label: this.t('admin.list.column.actions'),
        type: 'action',
        cardHeading: true,
        width: this.trash() ? 'restore' : 'menu',
      },
    ];
  });
  protected readonly sorting = computed<TableSort>(() => ({
    key: this.view().sort,
    direction: this.view().direction === 'asc' ? 'ascending' : 'descending',
  }));
  constructor() {
    afterRenderEffect(() => {
      const data = this.data();
      if (!this.list.isLoading() && data && data.page > data.pages)
        this.change({ page: data.pages });
    });
    this.route.queryParamMap
      .pipe(
        map(params => params.get('create')),
        distinctUntilChanged(),
        takeUntilDestroyed(),
      )
      .subscribe(create => {
        afterNextRender(
          () => {
            if (!this.isContent && create === (this.fixedPost ? 'post' : 'page')) this.create();
            if (create || !this.route.snapshot.queryParamMap.has('size')) this.ensureSize();
          },
          { injector: this.injector },
        );
      });
  }
  private ensureSize(): void {
    const size =
      this.params().get('size') ??
      this.preferences.read(
        this.session.me()?.id,
        this.isContent ? 'content' : 'pages',
        this.profile,
      ) ??
      this.profile.defaultSize;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { size, create: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  private read(
    query: EditorialListQuery,
    locale: (typeof SUPPORTED_LOCALES)[number],
  ): Observable<EditorialListPage> {
    return this.isContent
      ? this.contentsApi
          .list(contentQuery(query), locale)
          .pipe(map(result => ({ ...result, items: result.items.map(contentListItem) })))
      : this.api.list(pageQuery(this.fixedPost ? { ...query, type: 'post' } : query), locale);
  }
  protected create(): void {
    if (!this.can('write')) return;
    if (this.isContent)
      void this.router.navigate([this.base, 'new'], { queryParams: this.editParams() });
    else void this.creation().show();
  }
  protected summary(item: EditorialListItem): string {
    return blockSummary(item.content?.blockTypes ?? [], this.text, this.registry);
  }
  private copyPending: EditorialListItem | null = null;
  protected async retry(): Promise<void> {
    if (this.copyPending) await this.copy(this.copyPending);
    else await this.runBulk();
  }
  protected async copy(item: EditorialListItem): Promise<void> {
    if (!this.can('write') || this.busy() || !this.isContent) return;
    const access = this.access();
    this.lifecycle().person.start();
    this.copyPending = item;
    this.error.set('');
    this.retryAfter.set(null);
    this.busy.set(true);
    try {
      const suffix = this.t('admin.content.copyName', { name: '' });
      const original = Array.from(item.title)
        .slice(0, 120 - Array.from(suffix).length)
        .join('');
      const name = this.t('admin.content.copyName', { name: original });
      await firstValueFrom(
        adminMutation(this.contentsApi.copy(item.id, name), 'outcome').pipe(
          takeUntilDestroyed(this.destroy),
        ),
      );
      if (access !== this.access()) return;
      this.copyPending = null;
      this.toast.show(this.t('admin.content.list.copied', { name }), { kind: 'success' });
      this.reload();
    } catch (error: unknown) {
      this.refuse(error);
    } finally {
      this.busy.set(false);
    }
  }
  protected t(key: string, values: Record<string, string | number> = {}): string {
    this.lang();
    return this.text.translate<string>(key, values);
  }
  protected row(record: TableRow): EditorialListItem | undefined {
    return this.items().find(item => item.id === record['id']);
  }
  protected typeName(item: PageListItem): string {
    return item.type === 'listing'
      ? `${this.t('admin.page.type.listing')} (${this.t('admin.pages.listing.' + (item.listingType ?? 'blog'))})`
      : this.t('admin.pages.area.' + item.type);
  }
  protected fallback(item: PageListItem): string {
    return item.fallbackLocale ? LANGUAGE_NAMES[item.fallbackLocale] : '';
  }
  protected date(value: string): string {
    return formatTimestamp(value, 'de', 'date');
  }
  protected timestamp(value: string): string {
    return formatTimestamp(value, this.language.locale());
  }
  protected editParams(): Record<string, string> {
    return {
      from: this.fixedPost ? 'posts' : this.isContent ? 'contents' : 'pages',
      list: this.router.url.split('?')[1] ?? '',
    };
  }
  protected change(change: Partial<EditorialListQuery>): void {
    this.copyPending = null;
    const view = { ...this.view(), ...change, page: change.page ?? 1 };
    if (view.status === 'trash') {
      view.state = '';
      view.language = '';
      view.usage = '';
      if (view.sort === 'state') view.sort = 'changed';
    }
    const { pageSize, ...params } = view;
    this.result.set(null);
    this.error.set('');
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        ...params,
        ...(!this.isContent
          ? {
              usage: null,
              ...(this.fixedPost
                ? {
                    type: null,
                    category: view.category === '' ? null : (view.category ?? null),
                    tag: view.tag === '' ? null : (view.tag ?? null),
                  }
                : { category: null, tag: null }),
              ...(change.sort === undefined && !this.params().has('sort') ? { sort: null } : {}),
            }
          : { type: null }),
        size: pageSize,
      },
      replaceUrl: true,
    });
  }
  protected search(event: Event): void {
    event.preventDefault();
    this.change({ search: this.searchDraft().trim() });
  }
  protected reset(): void {
    this.searchDraft.set('');
    this.change({
      ...(this.fixedPost ? { category: '', tag: '' } : {}),
      search: '',
      type: '',
      usage: '',
      state: '',
      language: '',
    });
  }
  protected clear(key: string): void {
    this.change({ [key]: '' });
  }
  protected sort(sort: TableSort): void {
    if (
      !(
        this.isContent
          ? ['name', 'usage', 'changed']
          : ['title', 'type', 'state', 'changed', 'publication']
      ).includes(sort.key)
    )
      return;
    this.change({
      sort: sort.key as EditorialListQuery['sort'],
      direction: sort.direction === 'ascending' ? 'asc' : 'desc',
    });
  }
  protected pageSize(size: number): void {
    this.preferences.write(
      this.session.me()?.id,
      this.isContent ? 'content' : 'pages',
      this.profile,
      size,
    );
    this.change({ pageSize: size });
  }
  protected prepare(action: BulkAction): void {
    if (!this.busy() && this.actions().includes(action)) {
      this.copyPending = null;
      this.result.set(null);
      this.action.set(action);
      this.asked = this.items();
      this.selection.prepare(() => true);
    }
  }
  protected async runBulk(): Promise<void> {
    const consent = this.selection.pending();
    const action = this.action();
    if (!consent || this.busy() || !this.actions().includes(action)) return;
    const plan = this.plan();
    const dates = this.futureDates();
    const context = this.context();
    const access = this.access();
    // A refresh while the question is open must not renew consent for a changed page.
    const items = this.isContent
      ? this.chosen().map(({ id, version }) => ({ id, version }))
      : this.asked
          .filter(item => consent.rows.some(row => row.id === item.id))
          .map(({ id, version, publicationRevision }) => ({ id, version, publicationRevision }));
    this.busy.set(true);
    this.error.set('');
    this.retryAfter.set(null);
    try {
      let response: readonly PageActionResult[];
      if (action === 'publish') {
        if (!plan?.drafts.length || !this.site.hasValue()) return;
        response = await this.publish(plan);
      } else {
        const mutation =
          this.isContent && action !== 'withdraw'
            ? adminMutation(this.contentsApi.bulk(action, items), 'outcome')
            : adminMutation(this.api.bulk(action, items), 'outcome');
        response = (await firstValueFrom(mutation.pipe(takeUntilDestroyed(this.destroy)))).items;
      }
      const pathItems = response.filter(row => row.reason === 'paths_change');
      if (
        action !== 'publish' &&
        pathItems.length &&
        (await this.paths().confirm(pathItems.flatMap(row => row.paths ?? []))) &&
        access === this.access() &&
        context === this.context()
      ) {
        const retried = (
          await firstValueFrom(
            adminMutation(
              this.api.bulk(
                action,
                items.filter(item => pathItems.some(row => row.id === item.id)),
                true,
              ),
              'outcome',
            ).pipe(takeUntilDestroyed(this.destroy)),
          )
        ).items;
        response = response.map(row => retried.find(retry => retry.id === row.id) ?? row);
      }
      if (access !== this.access() || context !== this.context()) return;
      const counts: Record<'changed' | 'unchanged' | 'skipped' | 'failed' | 'unknown', number> = {
        changed: 0,
        unchanged: 0,
        skipped: 0,
        failed: 0,
        unknown: 0,
      };
      const rows = consent.rows.map(row => {
        const item = response.find(item => item.id === row.id);
        const outcome = item?.changed
          ? ('changed' as const)
          : item?.reason === 'failed'
            ? ('failed' as const)
            : item
              ? ('skipped' as const)
              : ('unknown' as const);
        counts[outcome] += 1;
        return {
          ...row,
          outcome,
          reason: pageActionReason(item?.reason),
          detail:
            item?.changed && action === 'publish' && dates.some(date => date.id === row.id)
              ? this.t('admin.publishDialog.future', {
                  title: row.label,
                  date: dates.find(date => date.id === row.id)?.date ?? '',
                })
              : item?.reason === 'route_collision'
                ? this.t('admin.page.list.restoreCollision', {
                    title: row.label,
                    path: item.path ?? '',
                    other: item.pageTitle ?? '',
                  })
                : undefined,
        };
      });
      this.selection.cancel();
      this.selection.clear();
      this.result.set({ counts, rows });
      this.reload('bulk');
    } catch (error: unknown) {
      const failure = toApiError(error);
      if (failure.code === 'password_confirmation_required') return;
      this.refuse(error);
    } finally {
      this.busy.set(false);
    }
  }
  private refuse(error: unknown): void {
    this.retryAfter.set(rateLimitWait(error));
    if (this.retryAfter() === null)
      this.error.set(this.t(this.refusal.take(error) ?? 'admin.users.toast.failed'));
  }
  protected reload(focus: 'row' | 'bulk' = 'row'): void {
    this.list.reload();
    afterNextRender(
      () => {
        if (focus === 'bulk') this.toolbar()?.returnToSelection();
        else if (!this.lifecycle().person.goneOn())
          this.host.nativeElement.querySelector<HTMLElement>('.count')?.focus();
      },
      { injector: this.injector },
    );
  }
  protected problem(): { readonly title: string } {
    return { title: this.t('admin.pages.area.failed') };
  }
}
function injectSite(injector: Injector): SiteApi {
  return injector.get(SiteApi);
}
