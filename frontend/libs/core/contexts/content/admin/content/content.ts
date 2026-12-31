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
  signal,
  viewChild,
} from '@angular/core';
import { rxResource, takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, convertToParamMap, Router, RouterLink } from '@angular/router';
import {
  AdminContentApi,
  ApiError,
  type ContentItem,
  ContentPublicationApi,
  type ContentSort,
  ModuleState,
  type PageBlock,
  type ReleaseMedia,
  toApiError,
} from '@basic/api';
import {
  ActionBar,
  Alert,
  Badge,
  Button,
  Checkbox,
  Chip,
  Dialog,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  Input,
  MenuButton,
  Pagination,
  RefusalNotice,
  Select,
  Skeleton,
  Table,
  type TableColumn,
  type TableEntryRow,
  type TableRow,
  type TableSort,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { BlogAdminApi, BlogTaxonomyApi } from '@basic/contexts/blog/api';
import {
  laterBlockNotice,
  PublishDialog,
  publicationDateLabel,
  taxonomyName,
  visibilityBoundary,
} from '@basic/contexts/content/publication';
import {
  PersonWatch,
  trashActions,
  trashActionText,
  trashViewText,
} from '@basic/features/admin-layout';
import { changedLabelOf } from '@basic/features/admin-layout/admin-list-result.pipe';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import {
  DEFAULT_LOCALE,
  formatDate,
  formatTimestamp,
  isLocale,
  LANGUAGE_NAMES,
  type Locale,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, finalize, firstValueFrom, map, of, take, throwError } from 'rxjs';

import {
  ADMIN_LIST_IDS,
  AdminListPreferences,
} from '../../../../features/admin-layout/admin-list-preferences';
import {
  type AdminListResult,
  AdminListSelection,
  type AdminSelectionRow,
} from '../../../../features/admin-layout/admin-list-selection';
import {
  changeAdminListSize,
  normalizeAdminListRoute,
  resetAdminListPage,
} from '../../../../features/admin-layout/admin-list-state';
import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { listResource } from '../../../../features/admin-layout/list-resource';
import { ListRows } from '../../../../features/admin-layout/list-rows/list-rows';
import {
  type ActiveFilter,
  ActiveFilters,
} from '../../../../features/admin-layout/list-toolbar/active-filters/active-filters';
import { ListFilters } from '../../../../features/admin-layout/list-toolbar/list-filters/list-filters';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '../../../../features/admin-layout/list-toolbar/list-toolbar';

import {
  activeFilters,
  CONTENT_LIST_PROFILE,
  CONTENT_MAX_PAGE,
  CONTENT_PAGING,
  CONTENT_STATE_TONES,
  type ContentView,
  contentParams,
  contentQuery,
  contentScope,
  contentTitle,
  contentView,
  type FilterKey,
  pickLabel,
  placementPath,
  placementUrl,
  publishedButUnplaced,
  resetFilters,
} from './content-data';

type BulkAction = 'place' | 'move' | 'restore' | 'purge' | 'publish' | 'withdraw';
const FILTER_LABELS: Readonly<Record<FilterKey, string>> = {
  tag: 'admin.page.list.tag',
  kind: 'admin.pages.area.type',
  search: 'admin.pages.area.searchLabel',
  status: 'admin.blog.status',
  language: 'admin.blog.languages',
  notPlaced: 'admin.pages.area.notPlaced',
};

/** The Content area of issue 934: every page and post with filters, sorting, server-side search and quick actions. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminPageActions,
    ListRows,
    ActiveFilters,
    ListFilters,
    ListToolbar,
    ActionBar,
    Alert,
    Badge,
    Button,
    Checkbox,
    Chip,
    Dialog,
    PublishDialog,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    Input,
    MenuButton,
    Pagination,
    RouterLink,
    Select,
    Skeleton,
    Table,
    TranslocoPipe,
  ],
  selector: 'bx-admin-content',
  styleUrl: './content.scss',
  templateUrl: './content.html',
})
export class AdminContent {
  protected readonly stateTones = CONTENT_STATE_TONES;
  protected readonly choosingType = signal(false);
  protected readonly confirming = signal<ContentItem | null>(null);
  /** The list rows carry no blocks: read them before enabling the publication dialog. */
  private readonly referenceBlocks = signal<readonly PageBlock[]>([]);
  protected readonly referenceLoading = signal(false);
  private referenceRequest = 0;
  protected readonly laterBlocks = computed(() => {
    this.lang();
    if (this.referenceItem() === null) return null;
    return laterBlockNotice(
      this.referenceBlocks(),
      type => {
        const key = `admin.blocks.types.${type}`;
        return typeof this.text.getTranslation(this.text.getActiveLang())[key] === 'string'
          ? this.text.translate<string>(key)
          : type;
      },
      at => publicationDateLabel(at, this.locale()),
    );
  });
  protected readonly publishing = signal<string | null>(null);
  protected readonly publicationError = signal('');
  protected readonly lifecycle = signal<{
    readonly item: ContentItem;
    readonly action: 'move' | 'restore' | 'purge';
  } | null>(null);
  protected readonly lifecycleConfirming = signal(false);
  protected readonly lifecycleTitle = computed(() => {
    const change = this.lifecycle();
    return change === null ? '' : this.publicationTitle(change.item);
  });
  protected readonly lifecyclePending = signal(false);
  protected readonly lifecycleError = signal('');
  protected readonly canCloseLifecycle = (): boolean => !this.lifecyclePending();
  protected readonly publishDialog = viewChild.required(PublishDialog);
  protected readonly referenceItem = signal<ContentItem | null>(null);
  protected readonly referenceTitle = computed(() => {
    const item = this.referenceItem();
    return item === null ? '' : this.publicationTitle(item);
  });
  protected readonly referenceStart = computed(() => {
    const item = this.referenceItem();
    return item === null ? null : this.publicationStart(item);
  });
  protected readonly publishWithImages = async (
    releaseMedia: readonly ReleaseMedia[],
  ): Promise<void> => {
    const item = this.referenceItem();
    if (item === null || !this.session.can('blog.publish')) return;
    this.publishing.set(item.id);
    this.person.start();
    try {
      await firstValueFrom(
        adminMutation(this.blog.publish(item.id, true, releaseMedia), 'outcome').pipe(
          takeUntilDestroyed(this.destroy),
        ),
      );
    } finally {
      this.publishing.set(null);
    }
  };
  protected imagesPublished(count: number): void {
    const item = this.referenceItem();
    if (item === null) return;
    this.list.reload();
    const released =
      count === 0
        ? ''
        : ' ' +
          this.text.translate(
            'admin.publishDialog.released.' + new Intl.PluralRules(this.locale()).select(count),
            { count },
          );
    this.toasts.show(
      this.text.translate(this.publicationKey(item, 'Success'), {
        title: this.publicationTitle(item),
      }) + released,
      { kind: 'success' },
    );
    this.person.forget();
    this.focusAfterChange.set(item.id);
  }
  protected openReferenceEditor(): void {
    const item = this.referenceItem();
    if (item !== null) void this.router.navigate(this.editLink(item));
  }
  protected referenceConflict(): void {
    this.publicationError.set(this.text.translate('admin.legal.conflict.text'));
    this.list.reload();
  }
  protected readonly confirmationHeading = computed(() => {
    const item = this.confirming();
    this.lang();
    return item === null
      ? ''
      : this.text.translate<string>(this.publicationKey(item, 'Heading'), {
          title: this.publicationTitle(item),
        });
  });
  private readonly focusAfterChange = signal<string | null>(null);
  private readonly person = new PersonWatch(() => this.contextKey());
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroy = inject(DestroyRef);
  private readonly publication = inject(ContentPublicationApi);
  private readonly blog = inject(BlogAdminApi);
  private readonly toasts = inject(ToastService);
  private readonly refusal = inject(RefusalNotice);
  private readonly firstChoice = viewChild.required<Button, ElementRef<HTMLElement>>(
    'firstChoice',
    { read: ElementRef },
  );
  private readonly injector = inject(Injector);
  private readonly api = inject(AdminContentApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly text = inject(TranslocoService);
  private readonly lang = toSignal(
    this.text.langChanges$.pipe(catchError(() => of(DEFAULT_LOCALE))),
  );
  private readonly params = toSignal(
    this.route.queryParamMap.pipe(catchError(() => of(convertToParamMap({})))),
    { requireSync: true },
  );
  protected readonly scope = contentScope(this.route.snapshot.data['fixedKind']);
  private readonly routeFilters = computed(() =>
    contentView(key => (key === 'kind' && this.scope !== '' ? this.scope : this.params().get(key))),
  );
  protected readonly modules = inject(ModuleState);
  protected readonly session = inject(AdminSession);
  private readonly preferences = inject(AdminListPreferences);
  protected readonly profile = CONTENT_LIST_PROFILE;
  private readonly listRoute = computed(() => {
    const params = this.params();
    const raw = (key: string): unknown =>
      params.getAll(key).length > 1 ? params.getAll(key) : params.get(key);
    const route = normalizeAdminListRoute(
      {
        ...contentParams(this.routeFilters()),
        ...(this.scope === '' ? {} : { kind: null }),
        sort: params.has('sort') ? this.routeFilters().sort : null,
        page: raw('page'),
        size: raw('size'),
      },
      CONTENT_PAGING,
      this.profile,
      this.preferences.read(this.session.me()?.id, ADMIN_LIST_IDS.content, this.profile),
    );
    // The Content API's page bound is narrower than the shared parser's grammar.
    return route.state.page <= CONTENT_MAX_PAGE
      ? route
      : {
          ...route,
          state: { ...route.state, page: CONTENT_MAX_PAGE },
          queryParams: { ...route.queryParams, page: String(CONTENT_MAX_PAGE) },
          needsCanonicalization: true,
        };
  });
  protected readonly view = computed<ContentView>(
    () => ({
      ...this.routeFilters(),
      page: this.listRoute().state.page,
      pageSize: this.listRoute().state.size,
    }),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  private readonly context = computed(() => ({
    account: this.session.me()?.id,
    view: this.view(),
  }));
  private readonly contextKey = computed(() => {
    const { account, view } = this.context();
    return JSON.stringify([account, view]);
  });
  private recoveredKey: string | null = null;
  private readonly taxonomy = inject(BlogTaxonomyApi);
  protected readonly tag = rxResource({
    params: () => (this.session.can('blog.read') && this.view().tag ? this.view().tag : undefined),
    stream: ({ params }) =>
      this.taxonomy.get('tags', params).pipe(
        catchError(error => {
          const problem = toApiError(error);
          return problem.status === 404 ? of(null) : throwError(() => problem);
        }),
      ),
  });
  protected readonly tagName = computed(() => {
    const tag = this.tag.hasValue() ? this.tag.value() : null;
    return tag === null ? '' : taxonomyName(tag, this.locale());
  });
  protected readonly missingTag = computed(
    () => !!this.view().tag && this.tag.hasValue() && this.tag.value() === null,
  );
  protected readonly tagOnly = computed(
    () =>
      !!this.view().tag &&
      this.filters().length === 1 &&
      this.tag.hasValue() &&
      this.tag.value() !== null,
  );
  protected readonly tagOnlyEmpty = computed(
    () => this.tagOnly() && this.currentPage() !== undefined && this.rows().length === 0,
  );
  // follows the search that is applied, not the whole view: another tab, filter or page keeps text not sent yet
  protected readonly searchDraft = linkedSignal(computed(() => this.view().search));
  protected readonly filters = computed(() => activeFilters(this.view(), this.scope));
  /** A tag needs its name first; one that is gone or alone above an empty list has its own message below. */
  protected readonly chips = computed<readonly ActiveFilter[]>(() => {
    if (this.tagOnlyEmpty() || (this.missingTag() && this.filters().length === 1)) return [];
    return this.filters().map(({ key, value }) => {
      if (key !== 'tag')
        return { key, name: this.filterName(key), label: this.filterValue(key, value) };
      const known = !this.missingTag() && this.tag.hasValue() && !this.tag.error();
      return {
        key,
        name: this.filterName(key),
        label: known ? this.filterValue(key, value) : '',
        loading: this.tag.isLoading() && !this.tag.error(),
      };
    });
  });
  protected readonly list = listResource(
    {
      params: () =>
        this.session.can('blog.read') && this.session.me()?.id
          ? { query: contentQuery(this.view()), contextKey: this.contextKey() }
          : undefined,
      stream: ({ params }) =>
        this.api.list(params.query).pipe(
          map(data => ({ ...data, contextKey: params.contextKey })),
          catchError(error => throwError(() => toApiError(error))),
        ),
    },
    { entries: answer => answer.items.length, query: params => params.contextKey },
  );
  private readonly currentResponse = computed(() => {
    const data = this.list.current();
    return this.session.can('blog.read') &&
      data?.contextKey === this.contextKey() &&
      data.page === this.view().page
      ? data
      : undefined;
  });
  protected readonly currentPage = computed(() => {
    const data = this.currentResponse();
    return data && data.page <= Math.max(1, data.pages) ? data : undefined;
  });
  protected readonly footerState = computed(() =>
    this.list.error() || this.tag.error()
      ? 'error'
      : this.currentPage() && !this.missingTag()
        ? 'success'
        : 'loading',
  );
  protected readonly publicationSort = computed(() => [
    { key: 'publication', label: this.translate('admin.pages.area.column.publication') },
  ]);
  protected readonly columns = computed<readonly TableColumn[]>(() =>
    ['title', 'kind', 'languages', 'status', 'appearsIn', 'changed'].map(key => ({
      key,
      label: this.translate(
        key === 'kind' ? 'admin.pages.area.type' : `admin.pages.area.column.${key}`,
      ),
      sortable: key !== 'kind',
    })),
  );
  protected readonly tableRows = computed<readonly TableEntryRow[]>(() =>
    this.rows().map(row => ({ selectionId: row.item.id, name: this.publicationTitle(row.item) })),
  );
  private readonly rowsById = computed(() => new Map(this.rows().map(row => [row.item.id, row])));
  protected contentRow(row: TableRow): ReturnType<AdminContent['rows']>[number] | undefined {
    return this.rowsById().get(String(row['selectionId']));
  }
  protected tableSort(sort: TableSort): void {
    if (['title', 'languages', 'status', 'appearsIn', 'changed', 'publication'].includes(sort.key))
      this.change({
        sort: sort.key as ContentSort,
        direction: sort.direction === 'ascending' ? 'asc' : 'desc',
      });
  }
  protected readonly types = computed(() => {
    this.lang();
    return (this.modules.active('blog') ? ['', 'page', 'post'] : ['', 'page']).map(value => ({
      value,
      label: this.translate(`admin.pages.area.${value || 'allTypes'}`),
    }));
  });
  protected readonly statuses = computed(() => {
    this.lang();
    return ['', 'draft', 'scheduled', 'published', 'expired', 'trash'].map(value => ({
      value,
      label:
        value === 'trash'
          ? this.text.translate('admin.blog.trash.count', {
              count: (this.list.hasValue() ? this.list.value().trashTotal : undefined) ?? '…',
              more: this.list.hasValue() && this.list.value().trashTruncated === true ? '+' : '',
            })
          : this.translate(`admin.blog.${value || 'all'}`),
    }));
  });
  protected readonly languages = computed(() => [
    { value: '', label: this.translate('admin.blog.allLanguages') },
    ...SUPPORTED_LOCALES.map(value => ({ value, label: LANGUAGE_NAMES[value] })),
  ]);
  protected readonly rows = computed(() =>
    (this.list.hasValue() ? this.list.value().items : []).map(item => {
      const places = item.placements.map(place => ({
        place,
        path:
          place.hidden === true
            ? this.translate('admin.pages.area.hiddenPlacement')
            : placementPath(place, this.locale()),
        url: placementUrl(place, this.locale()),
      }));
      return {
        item,
        period:
          item.trashed === true
            ? null
            : visibilityBoundary(item.visibleFrom ?? null, item.visibleUntil ?? null),
        title: contentTitle(item, this.locale()),
        places,
        first: places[0] ?? null,
        listings: item.appearsIn.map(entry => ({
          entry,
          name:
            entry.hidden === true
              ? this.translate('admin.pages.area.hiddenPlacement')
              : pickLabel(entry.labels, this.locale()),
        })),
        unplaced:
          publishedButUnplaced(item) && (item.kind !== 'post' || this.session.can('blog.publish')),
        changed: item.changedAt ?? item.publishedAt,
      };
    }),
  );
  protected readonly problem = computed(() => ({
    title: this.translate('admin.pages.area.failed'),
  }));

  protected readonly canSelect = computed(
    () =>
      this.session.can('blog.delete') ||
      (this.view().status !== 'trash' && this.session.can('blog.publish')),
  );
  private readonly bulkAuthorization = computed(() => ({
    account: this.session.me()?.id,
    read: this.session.can('blog.read'),
    delete: this.session.can('blog.delete'),
    publish: this.session.can('blog.publish'),
  }));
  protected readonly selection = new AdminListSelection(
    () => {
      const page = this.currentPage();
      return page && this.canSelect() && !this.tag.error() && !this.missingTag()
        ? {
            context: this.contextKey(),
            rows: page.items.map(item => ({ id: item.id, label: this.publicationTitle(item) })),
          }
        : undefined;
    },
    () => this.context(),
    () => this.bulkAuthorization(),
  );
  protected readonly bulkAction = signal<BulkAction>('move');
  protected readonly bulkResult = linkedSignal<AdminListResult | null>(() => {
    this.contextKey();
    this.bulkAuthorization();
    return null;
  });
  protected readonly bulkActions = computed<readonly BulkAction[]>(() => [
    ...trashActions(this.view().status === 'trash', this.session.can('blog.delete')),
    ...(this.session.can('blog.publish') &&
    this.modules.active('blog') &&
    this.view().kind === 'post' &&
    this.view().status !== 'trash'
      ? (['place'] as const)
      : []),
    ...(this.session.can('blog.publish') && this.view().status !== 'trash'
      ? (['publish', 'withdraw'] as const)
      : []),
  ]);
  protected readonly bulkHeading = computed(() =>
    this.text.translate<string>(
      this.selectionCountKey('confirmation', this.selection.pending()?.rows.length ?? 0),
      {
        action: this.bulkLabel(this.bulkAction()),
        count: this.selection.pending()?.rows.length ?? 0,
      },
    ),
  );
  protected readonly bulkResultLabel = computed(() =>
    this.bulkAction() === 'restore' ? 'restored' : changedLabelOf(this.bulkAction()),
  );
  protected readonly unfilteredTrash = computed(
    () => this.view().status === 'trash' && this.filters().every(filter => filter.key === 'status'),
  );
  protected readonly bulkPurge = computed(() => this.bulkAction() === 'purge');
  protected bulkLabel(action: BulkAction): string {
    if (action === 'place') return this.translate('admin.pages.area.showInBlog');
    return this.translate(
      action === 'publish' || action === 'withdraw'
        ? `admin.blog.${action}`
        : trashActionText(action),
    );
  }
  protected selectionCountKey(key: string, count: number): string {
    return `admin.selection.${key}.${new Intl.PluralRules(this.locale()).select(count)}`;
  }
  private readonly toolbar = viewChild<ListToolbar<BulkAction>>(ListToolbar);
  protected readonly bulkChoices = computed(() => {
    this.locale();
    return this.bulkActions().map(
      (action): ListAction<BulkAction> => ({
        id: action,
        label: this.bulkLabel(action),
        ...(action === 'move' || action === 'purge' ? REMOVES : {}),
      }),
    );
  });
  protected focusSelection(): void {
    this.toolbar()?.focusSelection();
  }
  protected clearSelection(): void {
    this.selection.clear();
  }
  protected prepareBulk(action: BulkAction): void {
    if (this.mutationBusy() || !this.bulkActions().includes(action)) return;
    this.bulkResult.set(null);
    this.bulkAction.set(action);
    this.selection.prepare(() => true);
  }
  protected readonly mutationBusy = computed(
    () =>
      this.selection.busy() ||
      this.lifecyclePending() ||
      this.publishing() !== null ||
      this.referenceLoading() ||
      this.publishDialog().loading(),
  );
  /** Posts of the running action that went into a listing nobody can see yet. */
  private readonly waiting = new Set<string>();
  protected async runBulk(): Promise<void> {
    const consent = this.selection.pending();
    if (!consent || this.mutationBusy()) return;
    const action = this.bulkAction();
    const context = this.context();
    const authorization = this.bulkAuthorization();
    this.focusSelection();
    this.waiting.clear();
    const result = await this.selection.execute(
      consent,
      () => true,
      (row, current) => this.applyContentAction(row, action, current),
    );
    if (result && authorization === this.bulkAuthorization() && !this.destroy.destroyed) {
      this.bulkResult.set({ ...result, rows: result.rows.map(row => this.withRemark(row)) });
      if (context === this.context()) {
        this.list.reload();
        this.toolbar()?.returnToSelection();
      }
    }
  }
  private withRemark<T extends AdminSelectionRow>(row: T): T & { readonly detail?: string } {
    if (!this.waiting.has(row.id)) return row;
    return {
      ...row,
      detail: `${row.label}: ${this.text.translate<string>('admin.pages.area.waitListing')}`,
    };
  }
  private async applyContentAction(
    row: AdminSelectionRow,
    action: BulkAction,
    current: () => boolean,
  ): Promise<{
    readonly outcome: 'changed' | 'unchanged' | 'skipped' | 'unknown' | 'failed';
    readonly reason?: string;
  }> {
    const allowed = (): boolean =>
      current() && this.bulkActions().includes(action) && !this.destroy.destroyed;
    if (!allowed()) return { outcome: 'skipped', reason: 'forbidden' };
    try {
      const post = await firstValueFrom(
        this.blog.get(row.id, { handleForbidden: true }).pipe(takeUntilDestroyed(this.destroy)),
      );
      if (!allowed()) return { outcome: 'skipped', reason: 'forbidden' };
      const trashed = post.trashed === true;
      if ((action === 'move' && trashed) || (action === 'restore' && !trashed))
        return { outcome: 'unchanged' };
      if ((action === 'purge' && !trashed) || (['publish', 'withdraw'].includes(action) && trashed))
        return { outcome: 'skipped', reason: 'conflict' };
      if (action === 'place') {
        if (trashed || post.kind !== 'post' || post.publicationState !== 'published')
          return { outcome: 'unchanged' };
        const detail = await firstValueFrom(
          this.api.get(row.id).pipe(takeUntilDestroyed(this.destroy)),
        );
        if (!allowed()) return { outcome: 'skipped', reason: 'forbidden' };
        if (detail.placements.length) return { outcome: 'unchanged' };
        const listing = detail.blogListings?.[0];
        await firstValueFrom(
          adminMutation(
            listing ? this.blog.showInBlog(row.id, listing.id) : this.blog.showInBlog(row.id),
            'outcome',
          ).pipe(takeUntilDestroyed(this.destroy)),
        );
        if (listing && !listing.published) this.waiting.add(row.id);
        return { outcome: 'changed' };
      }
      if (action === 'publish' || action === 'withdraw') {
        const state = post.publicationState ?? post.status;
        if (
          (action === 'publish' && state !== 'draft') ||
          (action === 'withdraw' && state === 'draft')
        )
          return { outcome: 'unchanged' };
        if (action === 'publish') {
          const check = await firstValueFrom(
            this.publication
              .publicationCheck(row.id, undefined, { handleForbidden: true })
              .pipe(takeUntilDestroyed(this.destroy)),
          );
          if (!allowed()) return { outcome: 'skipped', reason: 'forbidden' };
          if (check.truncated || check.references.length > 0)
            return { outcome: 'skipped', reason: 'decision' };
        }
        const detail =
          action === 'publish' && post.kind === 'post'
            ? await firstValueFrom(this.api.get(row.id).pipe(takeUntilDestroyed(this.destroy)))
            : undefined;
        if (!allowed()) return { outcome: 'skipped', reason: 'forbidden' };
        const listing = detail?.placements.length
          ? detail.blogListings?.find(choice => choice.selected)
          : detail?.blogListings?.[0];
        const changed = await firstValueFrom(
          adminMutation(
            listing && !detail?.placements.length
              ? this.blog.publish(row.id, true, undefined, listing.id)
              : this.blog.publish(row.id, action === 'publish'),
            'outcome',
          ).pipe(takeUntilDestroyed(this.destroy)),
        );
        if (listing && !listing.published && changed.status === 'published')
          this.waiting.add(row.id);
        return {
          outcome:
            changed.status === (action === 'publish' ? 'published' : 'draft')
              ? 'changed'
              : 'unknown',
        };
      }
      if (action === 'purge') {
        await firstValueFrom(
          adminMutation(this.blog.remove(row.id), 'outcome').pipe(takeUntilDestroyed(this.destroy)),
        );
        return { outcome: 'changed' };
      }
      const changed = await firstValueFrom(
        (action === 'move'
          ? adminMutation(this.blog.trash(row.id, post.version), 'outcome')
          : adminMutation(this.blog.restore(row.id, post.version), 'outcome')
        ).pipe(takeUntilDestroyed(this.destroy)),
      );
      return { outcome: changed.trashed === (action === 'move') ? 'changed' : 'unknown' };
    } catch (error) {
      const { status, explanation } = toApiError(error);
      const reason =
        status === 401 || status === 403
          ? 'forbidden'
          : status === 409
            ? 'conflict'
            : status === 422
              ? 'notReady'
              : status === 404
                ? 'missing'
                : undefined;
      return reason
        ? { outcome: 'skipped', reason }
        : { outcome: explanation || (status >= 400 && status < 500) ? 'failed' : 'unknown' };
    }
  }

  protected change(change: Partial<ContentView>): void {
    this.publicationError.set('');
    if (change.notPlaced === true)
      change = { ...change, kind: this.view().kind === 'post' ? 'post' : 'page' };
    else if ('kind' in change) change = { ...change, notPlaced: false };
    const next = change.kind;
    const commands =
      next === undefined || next === this.scope
        ? []
        : [next === 'page' ? '/content/pages' : next === 'post' ? '/content/posts' : '/content'];
    void this.router.navigate(commands, {
      relativeTo: this.route,
      queryParams: resetAdminListPage(
        this.listRoute().queryParams,
        CONTENT_PAGING,
        this.profile,
        next === undefined ? contentParams(change) : { ...contentParams(change), kind: null },
      ),
      preserveFragment: true,
    });
  }
  protected resize(size: number): void {
    const next = changeAdminListSize(
      this.listRoute().queryParams,
      CONTENT_PAGING,
      this.profile,
      size,
    );
    if (next === this.listRoute().queryParams) return;
    this.preferences.write(this.session.me()?.id, ADMIN_LIST_IDS.content, this.profile, size);
    this.publicationError.set('');
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: next,
      preserveFragment: true,
    });
  }
  protected search(event: Event): void {
    event.preventDefault();
    this.change({ search: this.searchDraft().trim() });
  }
  constructor() {
    effect(() => {
      this.contextKey();
      this.publicationError.set('');
    });
    effect(() => {
      const route = this.listRoute();
      if (route.needsCanonicalization || (this.scope !== '' && this.params().has('kind')))
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: route.queryParams,
          preserveFragment: true,
          replaceUrl: true,
        });
    });
    effect(() => {
      const data = this.currentResponse();
      if (!data) return;
      const last = Math.max(1, data.pages);
      if (data.page <= last) {
        this.recoveredKey = null;
        return;
      }
      if (this.recoveredKey === data.contextKey) return;
      this.recoveredKey = JSON.stringify([this.session.me()?.id, { ...this.view(), page: last }]);
      void this.person.own(() =>
        this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { ...this.listRoute().queryParams, page: last },
          preserveFragment: true,
          replaceUrl: true,
        }),
      );
    });
    afterRenderEffect(() => {
      const id = this.focusAfterChange();
      if (
        id === null ||
        this.publishing() !== null ||
        this.lifecyclePending() ||
        this.list.isLoading() ||
        (!this.currentPage() && !this.list.error())
      )
        return;
      this.focusAfterChange.set(null);
      if (this.person.goneOn()) return;
      const row = [
        ...this.host.nativeElement.querySelectorAll<HTMLElement>('.publication-action'),
      ].find(
        element => element.dataset['contentId'] === id && element.checkVisibility?.() !== false,
      );
      (
        row?.querySelector('button') ??
        this.host.nativeElement.querySelector<HTMLElement>('bx-error-state button') ??
        this.host.nativeElement.querySelector<HTMLElement>('.live')
      )?.focus();
    });
  }
  protected prepareLifecycle(
    item: ContentItem,
    action: 'move' | 'restore' | 'purge',
    event: Event,
  ): void {
    if (
      !this.session.can('blog.delete') ||
      this.selection.busy() ||
      this.lifecyclePending() ||
      this.publishing() !== null ||
      this.referenceLoading() ||
      this.publishDialog().loading() ||
      (action === 'move' ? item.trashed === true : item.trashed !== true)
    )
      return;
    (event.currentTarget as HTMLElement).querySelector('button')?.focus();
    this.lifecycleError.set('');
    this.lifecycle.set({ item, action });
    this.lifecycleConfirming.set(action !== 'restore');
    if (action === 'restore') void this.runLifecycle();
  }
  protected closeLifecycle(): void {
    if (this.lifecyclePending()) return;
    this.lifecycleConfirming.set(false);
    this.lifecycle.set(null);
    this.lifecycleError.set('');
  }
  protected async runLifecycle(): Promise<void> {
    const change = this.lifecycle();
    if (change === null || this.mutationBusy() || !this.session.can('blog.delete')) return;
    this.lifecyclePending.set(true);
    this.lifecycleError.set('');
    this.person.start();
    const { item, action } = change;
    try {
      // The list has no content version. Read it only after consent, then use the guarded lifecycle API.
      if (action === 'purge') {
        await firstValueFrom(
          adminMutation(this.blog.remove(item.id), 'outcome').pipe(
            takeUntilDestroyed(this.destroy),
          ),
        );
      } else {
        const post = await firstValueFrom(
          this.blog.get(item.id).pipe(takeUntilDestroyed(this.destroy)),
        );
        if (!this.session.can('blog.delete')) return;
        await firstValueFrom(
          (action === 'move'
            ? adminMutation(this.blog.trash(item.id, post.version), 'outcome')
            : adminMutation(this.blog.restore(item.id, post.version), 'outcome')
          ).pipe(takeUntilDestroyed(this.destroy)),
        );
      }
      // The dialog stays open until the answer, and what the person did in it does not count. Restore has none.
      if (this.lifecycleConfirming()) this.person.forget();
      this.lifecycleConfirming.set(false);
      this.lifecycle.set(null);
      this.list.reload();
      this.toasts.show(
        this.text.translate(
          `admin.blog.trash.${action === 'move' ? 'moved' : action === 'restore' ? 'restored' : 'purged'}`,
          {
            title: this.publicationTitle(item),
          },
        ),
        { kind: 'success' },
      );
      this.focusAfterChange.set(item.id);
    } catch (error) {
      if (!this.destroy.destroyed)
        this.lifecycleError.set(
          this.text.translate(
            this.refusal.take(error) ??
              (toApiError(error).status === 403
                ? 'admin.blog.forbidden'
                : 'admin.blog.trash.failed'),
          ),
        );
    } finally {
      if (!this.destroy.destroyed) this.lifecyclePending.set(false);
    }
  }
  protected publicationKey(
    item: ContentItem,
    part: 'Action' | 'Label' | 'Heading' | 'Text' | 'Success',
  ): string {
    const action =
      item.publicationState === 'draft'
        ? 'publish'
        : item.publicationState === 'scheduled'
          ? 'cancelSchedule'
          : 'unpublish';
    return part === 'Action'
      ? `admin.blog.${action === 'unpublish' ? 'withdraw' : action}`
      : `admin.pages.area.publication.${action}${part}`;
  }
  protected publicationTitle(item: ContentItem): string {
    return contentTitle(item, this.locale()) || this.translate('admin.pages.area.untitled');
  }
  protected confirmPublication(item: ContentItem, event: Event): void {
    if (
      !this.session.can('blog.publish') ||
      this.selection.busy() ||
      item.trashed === true ||
      this.lifecyclePending() ||
      this.publishing() !== null ||
      this.publishDialog().loading() ||
      this.referenceLoading()
    )
      return;
    (event.currentTarget as HTMLElement).querySelector('button')?.focus();
    if (item.publicationState === 'draft') {
      this.publicationError.set('');
      this.referenceBlocks.set([]);
      this.referenceItem.set(item);
      this.referenceLoading.set(true);
      const request = ++this.referenceRequest;
      this.blog
        .get(item.id)
        .pipe(
          take(1),
          takeUntilDestroyed(this.destroy),
          finalize(() => {
            if (this.referenceRequest === request) this.referenceLoading.set(false);
          }),
        )
        .subscribe({
          next: post => {
            if (request !== this.referenceRequest) return;
            this.referenceBlocks.set(post.blocks ?? []);
          },
          error: () => {
            // A failed optional block lookup must not prevent publication after the image check.
          },
        });
      afterNextRender(
        () => {
          void this.publishDialog().show();
        },
        { injector: this.injector },
      );
    } else this.confirming.set(item);
  }
  protected referenceClosed(): void {
    ++this.referenceRequest;
    this.referenceLoading.set(false);
  }
  protected async publish(): Promise<void> {
    const item = this.confirming();
    this.confirming.set(null);
    if (
      item === null ||
      this.selection.busy() ||
      this.publishing() !== null ||
      !this.session.can('blog.publish')
    )
      return;
    this.publishing.set(item.id);
    this.publicationError.set('');
    this.person.start();
    const title = this.publicationTitle(item);
    try {
      await firstValueFrom(
        adminMutation(
          this.blog.publish(item.id, item.publicationState === 'draft'),
          'outcome',
        ).pipe(takeUntilDestroyed(this.destroy)),
      );
      this.list.reload();
      this.toasts.show(this.text.translate(this.publicationKey(item, 'Success'), { title }), {
        kind: 'success',
      });
    } catch (error) {
      if (this.destroy.destroyed) return;
      const status = error instanceof ApiError ? error.status : null;
      const reason = status === 403 ? 'forbidden' : status === 422 ? 'invalid' : 'failed';
      this.publicationError.set(
        this.text.translate(this.refusal.take(error) ?? `admin.pages.area.publication.${reason}`, {
          title,
        }),
      );
    } finally {
      if (!this.destroy.destroyed) {
        this.focusAfterChange.set(item.id);
        this.publishing.set(null);
      }
    }
  }
  protected orderedLanguages(item: ContentItem): ContentItem['languages'] {
    return SUPPORTED_LOCALES.flatMap(locale =>
      item.languages.filter(language => language.locale === locale),
    );
  }
  protected languageName(locale: Locale): string {
    return LANGUAGE_NAMES[locale];
  }
  protected toggleLanguage(locale: Locale): void {
    this.change({ language: this.view().language === locale ? '' : locale });
  }
  protected clear(key: FilterKey): void {
    this.change({ [key]: key === 'notPlaced' ? false : '' });
  }
  protected reset(): void {
    this.searchDraft.set('');
    this.change(resetFilters(this.scope));
  }
  /** The label of the field; the tag comes from its own page and has none here. */
  private filterName(key: FilterKey): string {
    return this.translate(FILTER_LABELS[key]);
  }
  private filterValue(key: FilterKey, value: string): string {
    if (key === 'tag') return this.tagName();
    if (key === 'kind') return this.translate(`admin.pages.area.${value}`);
    if (key === 'status') return this.translate(trashViewText(value) ?? `admin.blog.${value}`);
    if (key === 'language') return LANGUAGE_NAMES[value as Locale];
    return key === 'notPlaced' ? this.translate('admin.list.yes') : value;
  }
  protected countKey(count: number): string {
    return `admin.pages.area.count.${new Intl.PluralRules(this.locale()).select(count)}`;
  }
  protected periodDate(value: string): string {
    return formatDate(new Date(value), this.locale(), { dateStyle: 'medium', timeStyle: 'short' });
  }
  protected publicationStart(item: ContentItem): string | null {
    const from = item.visibleFrom ?? null;
    return item.publicationState === 'draft' && from !== null && Date.parse(from) > Date.now()
      ? this.periodDate(from)
      : null;
  }
  protected date(value: string | null): string {
    return value === null ? '' : formatTimestamp(value, this.locale(), 'date');
  }
  protected openCreation(event: Event): void {
    (event.currentTarget as HTMLElement).querySelector('button')?.focus();
    this.choosingType.set(true);
    afterNextRender(
      { read: () => this.firstChoice().nativeElement.querySelector('button')?.focus() },
      { injector: this.injector },
    );
  }
  protected create(kind: 'page' | 'post'): void {
    if (kind === 'post' && !this.modules.active('blog')) return;
    this.choosingType.set(false);
    void this.router.navigate(['/content/new'], { queryParams: { kind } });
  }
  protected retry(): void {
    this.list.reload();
    this.tag.reload();
  }
  protected editLink(item: ContentItem): string[] {
    return ['/content', item.id];
  }
  private locale(): Locale {
    const lang = this.lang();
    return isLocale(lang) ? lang : DEFAULT_LOCALE;
  }
  private translate(key: string): string {
    this.lang();
    return this.text.translate<string>(key);
  }
}
