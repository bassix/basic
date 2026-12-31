import { DOCUMENT } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { type ApiError, ModuleState, toApiError } from '@basic/api';
import {
  ActionBar,
  AdminSaveRecovery,
  Alert,
  Badge,
  type BadgeTone,
  Button,
  Checkbox,
  DateField,
  Dialog,
  EmptyState,
  ErrorState,
  FileDrop,
  FormFieldWrapper,
  Input,
  injectLocale,
  MenuButton,
  Pagination,
  RateLimitNotice,
  SearchField,
  Select,
  Skeleton,
  Tab,
  Table,
  type TableColumn,
  type TableEntryRow,
  Tabs,
  Textarea,
  TIMEZONE_READER,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { RecordCustomer } from '@basic/contexts/customers/record-customer';
import {
  type ImportReport,
  NewsletterListsApi,
  NewsletterSignupProtectionApi,
  NewsletterSubscribersApi,
  SUBSCRIBER_BULK_CAP,
  SUBSCRIBER_STATUSES,
  type SubscriberBulkRequest,
  type SubscriberQuery,
  type SubscriberRow,
  type SubscriberStatus,
  subscriberFilterParams,
} from '@basic/contexts/newsletter/api';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { customerFilter } from '@basic/features/admin-layout/customer-filter';
import { formatTimestamp, isKnownLocale, LANGUAGE_NAMES, SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, map, type Observable } from 'rxjs';

import { AdminKpiTile } from '../../../features/admin-dashboard/admin-kpi-tile';
import { type KpiGroup } from '../../../features/admin-dashboard/kpi-data';
import { AdminListPreferences } from '../../../features/admin-layout/admin-list-preferences';
import { changedLabelOf } from '../../../features/admin-layout/admin-list-result.pipe';
import { type AdminListResult } from '../../../features/admin-layout/admin-list-selection';
import {
  changeAdminListSize,
  normalizeAdminListRoute,
  resetAdminListPage,
  standardListProfile,
} from '../../../features/admin-layout/admin-list-state';
import {
  AdminSaveFailure,
  adminMutation,
} from '../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import {
  type TrashAction,
  trashActions,
  trashActionText,
} from '../../../features/admin-layout/admin-trash';
import { listResource } from '../../../features/admin-layout/list-resource';
import { ListResultAlert } from '../../../features/admin-layout/list-result-alert/list-result-alert';
import { ListRows } from '../../../features/admin-layout/list-rows/list-rows';
import {
  type ActiveFilter,
  ActiveFilters,
} from '../../../features/admin-layout/list-toolbar/active-filters/active-filters';
import {
  choiceChip,
  dayChip,
  searchChip,
} from '../../../features/admin-layout/list-toolbar/active-filters/filter-chips';
import { ListFilters } from '../../../features/admin-layout/list-toolbar/list-filters/list-filters';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '../../../features/admin-layout/list-toolbar/list-toolbar';

import { AdminNewsletterLists } from './newsletter-lists';

/** What the bulk bar of the subscribers offers; `matching` widens the selection to everything the filters find. */
type SubscriberBulkAction = 'matching' | 'add' | 'remove' | TrashAction;

/** A page number from the address: a whole number from 1, anything else is the first page. */
export const pageOf = (raw: string | null): number =>
  raw && /^[1-9]\d{0,5}$/.test(raw) ? Number(raw) : 1;

/** The status filter from the address: one of the known states, anything else shows all. */
export const statusOf = (raw: string | null): SubscriberStatus | '' =>
  SUBSCRIBER_STATUSES.find(status => status === raw) ?? '';

export const SUBSCRIBER_STATE_TONES: Record<SubscriberStatus, BadgeTone> = {
  pending: 'warning',
  confirmed: 'success',
  unsubscribed: 'neutral',
  bounced: 'error',
  blocked: 'neutral',
  trash: 'neutral',
};

/** The message key of a refused import: the problem's own rule, else the generic one. */
export function importProblemOf(error: ApiError): string {
  const rule = error.violations[0];
  if (error.status === 413 || rule?.code === 'too_large') return 'tooLarge';
  if (rule?.code === 'email_column_missing') return 'noEmailColumn';
  if (rule?.code === 'too_many_rows') return 'tooManyRows';
  if (rule?.field === 'attestation')
    return rule.code === 'too_long' ? 'attestationTooLong' : 'noAttestation';
  return 'failed';
}

/** The message key (under `admin.newsletter.problem`) of a refused manual action: the rule, else a generic one. */
export function manualProblemOf(error: ApiError): string {
  if (error.violations[0]?.field === 'reason') return 'reasonInvalid';
  const code = error.violations[0]?.code;
  if (code === 'known' || code === 'erased' || code === 'suppressed') return code;
  return error.status === 422 ? 'invalid' : 'failed';
}

/** The largest file the import takes; the server refuses more than this too. */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Subscribers of the newsletter (R-30-20 to R-30-24): list with filters and counts per status, the detail with the
 * consent timeline, CSV import with its report, CSV export, the access export and the erasure behind a confirm step.
 * The page is for administrators; the server answers 403 to everybody else and the navigation hides it.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RecordCustomer,
    AdminPageActions,
    AdminSaveRecovery,
    ActiveFilters,
    ListFilters,
    ListRows,
    ListToolbar,
    ListResultAlert,
    ActionBar,
    DateField,
    AdminKpiTile,
    AdminNewsletterLists,
    Alert,
    Badge,
    Button,
    Checkbox,
    Dialog,
    EmptyState,
    ErrorState,
    FileDrop,
    FormFieldWrapper,
    Input,
    MenuButton,
    Pagination,
    RateLimitNotice,
    RouterLink,
    SearchField,
    Select,
    Skeleton,
    Tab,
    Table,
    Tabs,
    Textarea,
    TranslocoPipe,
  ],
  selector: 'bx-admin-newsletter-subscribers',
  styleUrl: './newsletter-subscribers.scss',
  templateUrl: './newsletter-subscribers.html',
})
export class AdminNewsletterSubscribers {
  protected readonly saveFailure = new AdminSaveFailure();
  protected readonly profile = standardListProfile(25);
  private readonly pagingNames = { page: 'page', size: 'size' };
  private readonly preferences = inject(AdminListPreferences);
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly locale = injectLocale();
  private readonly fromDate = viewChild<DateField>('fromDate');
  private readonly toDate = viewChild<DateField>('toDate');
  private readonly api = inject(NewsletterSubscribersApi);
  private readonly signupApi = inject(NewsletterSignupProtectionApi);
  private readonly listsApi = inject(NewsletterListsApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly transloco = inject(TranslocoService);
  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  private readonly timeZone = inject(TIMEZONE_READER);
  private readonly toast = inject(ToastService);
  private readonly routeParams = toSignal(this.route.paramMap, {
    requireSync: true,
  });
  private readonly lang = toSignal(this.transloco.langChanges$);
  protected readonly params = toSignal(this.route.queryParamMap, {
    requireSync: true,
  });
  protected readonly context = toSignal(this.route.queryParams, {
    requireSync: true,
  });
  protected readonly paging = computed(() =>
    normalizeAdminListRoute(
      this.context(),
      this.pagingNames,
      this.profile,
      this.preferences.read(this.session.me()?.id, 'newsletter-subscribers', this.profile),
    ),
  );
  protected readonly statuses = SUBSCRIBER_STATUSES.filter(status => status !== 'trash');
  protected readonly inTrash = computed(() => this.query().status === 'trash');
  protected readonly trashActions = computed(() => this.actionsFor(this.inTrash()));
  protected readonly trashActionText = trashActionText;
  protected readonly subscriberViews = computed(() => {
    this.lang();
    const counts = this.page.hasValue() ? this.page.value().counts : undefined;
    return [
      {
        value: '',
        label: this.text('tabs.subscribers'),
        count: counts
          ? this.statuses
              .filter(
                status => !this.query().status || this.inTrash() || status === this.query().status,
              )
              .reduce((sum, status) => sum + counts[status], 0)
          : 0,
      },
      {
        value: 'trash',
        label: this.transloco.translate('admin.trash.label'),
        count: counts?.trash ?? 0,
      },
    ];
  });
  protected actionsFor(inTrash: boolean): readonly TrashAction[] {
    return [
      ...trashActions(
        inTrash,
        this.session.can('newsletter.subscribers.write') &&
          (this.modules.active('newsletter') || this.session.can('newsletter.erase')),
      ).filter(action => action !== 'purge'),
      ...(inTrash && this.session.can('newsletter.erase') ? ['purge' as const] : []),
    ];
  }
  protected chooseSubscriberView(index: number): void {
    this.change('status', index === 1 ? 'trash' : '');
  }
  protected readonly lists = rxResource({
    params: () =>
      this.modules.active('newsletter') && (this.selected() || this.tabIndex() === 0)
        ? true
        : undefined,
    stream: () => this.listsApi.overview(),
  });
  protected readonly availableLists = computed(() =>
    this.lists.hasValue() ? this.lists.value().lists : [],
  );
  protected readonly tones = SUBSCRIBER_STATE_TONES;
  protected readonly adding = signal(false);
  protected readonly importing = signal(false);
  protected readonly fileName = signal('');
  protected readonly view = computed(() =>
    this.route.snapshot.data['lists'] === true ? 'lists' : (this.params().get('view') ?? ''),
  );
  protected readonly tabIndex = computed(() =>
    !this.modules.active('newsletter')
      ? 0
      : this.view() === 'lists'
        ? 1
        : this.view() === 'segments'
          ? 2
          : 0,
  );
  protected readonly filtered = computed(() =>
    Object.entries(subscriberFilterParams(this.query())).some(
      ([key, value]) => !!value && !(key === 'status' && value === 'trash'),
    ),
  );
  protected readonly languageOptions = SUPPORTED_LOCALES.map(value => ({
    value,
    label: LANGUAGE_NAMES[value],
  }));
  protected readonly statusOptions = computed(() => {
    this.lang();
    return [
      {
        value: '',
        label: this.transloco.translate('admin.newsletter.allStatuses'),
      },
      ...(this.inTrash()
        ? [{ value: 'trash', label: this.transloco.translate('admin.trash.label') }]
        : this.statuses.map(value => ({
            value,
            label: this.transloco.translate('admin.newsletter.statusLabel.' + value),
          }))),
    ];
  });
  protected readonly listOptions = computed(() => [
    { value: '', label: this.text('allLists') },
    ...this.availableLists().map(list => ({
      value: list.id,
      label: this.listName(list.id),
    })),
  ]);
  protected readonly localeOptions = computed(() => [
    { value: '', label: this.text('allLanguages') },
    ...this.languageOptions,
  ]);
  protected readonly activeFilters = computed<readonly ActiveFilter[]>(() => {
    const { search, status, locale, list, from, to } = this.query();
    const language = this.locale();
    return [
      ...searchChip('search', this.text('search'), search),
      // the trash is a view with its own tab
      ...choiceChip('status', this.text('status'), this.statusOptions(), status, 'trash'),
      ...choiceChip('locale', this.text('locale'), this.localeOptions(), locale),
      ...choiceChip('list', this.text('list'), this.listOptions(), list),
      ...dayChip('from', this.text('from'), from, language),
      ...dayChip('to', this.text('to'), to, language),
    ];
  });
  protected readonly modeOptions = computed(() => [
    { value: 'pending', label: this.text('modePending') },
    ...(this.session.can('newsletter.import.confirmed')
      ? [{ value: 'confirmed', label: this.text('modeConfirmed') }]
      : []),
  ]);
  protected readonly columns = computed<TableColumn[]>(() => [
    ...['email', 'status', 'locale'].map(key => ({
      key,
      label: this.text(key),
    })),
    { key: 'createdAt', label: this.text('signedUp'), type: 'date' },
    {
      key: 'actions',
      label: this.transloco.translate('admin.list.column.actions'),
      type: 'action',
    },
  ]);
  protected readonly rows = computed(() =>
    this.page.hasValue()
      ? this.page.value().items.map(
          row =>
            ({
              selectionId: row.id,
              name: row.email,
              email: row.email,
              subscriberName: row.name ?? '',
              status: row.status,
              locale: this.languageName(row.locale),
              createdAt: row.createdAt,
              href: '/newsletter/subscribers/' + row.id,
            }) satisfies TableEntryRow,
        )
      : [],
  );
  protected readonly groups = computed(() => {
    const counts = this.page.hasValue() ? this.page.value().totals : undefined;
    if (!counts && !this.page.isLoading()) return [{ id: 'subscribers', stats: [] }];
    return [
      {
        id: 'subscribers',
        stats: (['confirmed', 'pending', 'unsubscribed', 'bounced', 'blocked'] as const).map(
          id => ({
            id,
            label: 'admin.newsletter.statusLabel.' + id,
            value: counts?.[id] ?? 0,
            link: {
              commands: ['/newsletter/subscribers'],
              query: resetAdminListPage(this.paging().queryParams, this.pagingNames, this.profile, {
                status: id,
                locale: null,
                from: null,
                to: null,
                search: null,
                list: null,
              }),
              preserveFragment: true,
            },
          }),
        ),
      },
    ];
  });
  protected readonly skippedColumns = computed(() =>
    ['line', 'reason'].map(key => ({ key, label: this.text(key) })),
  );
  protected readonly skippedRows = computed(() => {
    this.lang();
    return (
      this.report()?.skippedRows.map(row => ({
        line: row.line,
        reason: this.text('reasonLabel.' + row.reason),
      })) ?? []
    );
  });
  protected waitFor(error: unknown): number | null {
    const problem = toApiError(error);
    return problem.status === 429 ? (problem.retryAfter ?? 60) : null;
  }
  protected text(key: string, params: Readonly<Record<string, unknown>> = {}): string {
    this.lang();
    return this.transloco.translate('admin.newsletter.' + key, params);
  }
  protected languageName(locale: string): string {
    return isKnownLocale(locale) ? LANGUAGE_NAMES[locale] : '';
  }
  protected listName(id: string): string {
    const list = this.availableLists().find(item => item.id === id);
    return list
      ? (list.names[this.lang() ?? 'en'] ?? Object.values(list.names)[0] ?? list.key)
      : '';
  }
  protected clearFilter(key: string): void {
    if (key === 'from') this.fromDate()?.clear();
    if (key === 'to') this.toDate()?.clear();
    this.change(key, '');
  }
  protected clearFilters(): void {
    this.fromDate()?.clear();
    this.toDate()?.clear();
    this.navigateQuery(
      resetAdminListPage(this.paging().queryParams, this.pagingNames, this.profile, {
        customer: null,
        member: null,
        status: this.inTrash() ? 'trash' : null,
        locale: null,
        from: null,
        to: null,
        search: null,
        list: null,
      }),
    );
  }
  protected chooseTab(index: number): void {
    this.change('view', ['', 'lists', 'segments'][index] ?? '');
  }
  protected startImport(): void {
    this.fileChoice += 1;
    this.report.set(null);
    this.importProblem.set(null);
    this.fileText.set('');
    this.fileName.set('');
    this.retryAfter.set(null);
    this.mode.set('pending');
    this.importing.set(true);
  }
  protected readonly query = computed(
    (): SubscriberQuery => ({
      page: this.paging().state.page,
      limit: this.paging().state.size,
      ...customerFilter(this.params()),
      status: statusOf(this.params().get('status')),
      locale: this.params().get('locale') ?? '',
      from: this.params().get('from') ?? '',
      to: this.params().get('to') ?? '',
      search: (this.params().get('search') ?? '').slice(0, 200),
      list: this.params().get('list') ?? '',
    }),
  );
  protected readonly backQuery = this.context;
  protected readonly gone = computed(
    () => !!this.detail.error() && toApiError(this.detail.error()).status === 404,
  );
  protected back(): void {
    void this.router.navigate(['/newsletter/subscribers'], {
      queryParams: this.backQuery(),
      preserveFragment: true,
    });
  }
  protected readonly selected = computed(() => this.routeParams().get('id') ?? '');
  private readonly bulkAuthorization = computed(
    () => ({
      account: this.session.me()?.id,
      generation: this.session.generation?.(),
      read: this.session.can('newsletter.subscribers.read'),
      write: this.session.can('newsletter.subscribers.write'),
      active: this.modules.active('newsletter'),
      erase: this.session.can('newsletter.erase'),
    }),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  private readonly bulkContext = computed(() => ({
    query: this.query(),
    view: this.view(),
    selected: this.selected(),
    authorization: this.bulkAuthorization(),
  }));
  protected readonly page = listResource(
    {
      params: () =>
        !this.selected() &&
        this.tabIndex() === 0 &&
        !this.paging().needsCanonicalization &&
        !(
          this.query().from &&
          this.query().to &&
          String(this.query().from) > String(this.query().to)
        )
          ? this.bulkContext()
          : undefined,
      stream: ({ params }) =>
        this.api.list(params.query).pipe(map(page => ({ ...page, context: params }))),
    },
    { entries: answer => answer.items.length },
  );
  protected readonly pageState = computed(() =>
    this.paging().needsCanonicalization
      ? 'loading'
      : this.page.status() === 'idle'
        ? 'error'
        : this.page.state(),
  );
  private readonly syncPaging = effect(() => {
    if (this.selected() || this.tabIndex() !== 0) return;
    const resolved = this.paging();
    if (resolved.needsCanonicalization) {
      this.navigateQuery(resolved.queryParams, true);
      return;
    }
    this.preferences.write(
      this.session.me()?.id,
      'newsletter-subscribers',
      this.profile,
      resolved.state.size,
    );
    if (this.pageState() !== 'success' || !this.page.hasValue()) return;
    const result = this.page.value();
    const last = Math.max(1, result.pages);
    if (result.page === resolved.state.page && resolved.state.page > last) {
      this.navigateQuery({ ...resolved.queryParams, page: last }, true);
    }
  });

  protected resize(size: number): void {
    this.navigateQuery(
      changeAdminListSize(this.paging().queryParams, this.pagingNames, this.profile, size),
    );
  }

  private navigateQuery(queryParams: Readonly<Record<string, unknown>>, replaceUrl = false): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      preserveFragment: true,
      replaceUrl,
    });
  }
  protected readonly bulkCap = SUBSCRIBER_BULK_CAP;
  private readonly listed = computed(() => this.page.current() !== undefined);
  /** Ends with the query, the account or the list. A new answer to the same query leaves an open question open. */
  private readonly bulkScope = computed(() => ({
    context: this.bulkContext(),
    listed: this.listed(),
  }));
  /** Survives a reload; `selectedIds` drops what is no longer on the page. */
  protected readonly bulkIds = linkedSignal<readonly string[]>(() => {
    this.bulkScope();
    return [];
  });
  protected readonly allMatching = linkedSignal(() => {
    this.bulkScope();
    return false;
  });
  protected readonly bulkOpen = linkedSignal(() => {
    this.bulkScope();
    return false;
  });
  private readonly bulkSnapshot = linkedSignal<{
    context: ReturnType<AdminNewsletterSubscribers['bulkContext']>;
    ids: readonly string[];
    labels: ReadonlyMap<string, string>;
    matching: boolean;
    count: number;
    filter: Readonly<Record<string, string | number>>;
  } | null>(() => {
    this.bulkScope();
    return null;
  });
  protected readonly bulkResult = linkedSignal<AdminListResult | null>(() => {
    this.bulkContext();
    return null;
  });
  /** The result of the last action on the list. Subscribers of other pages have no name here and share one line. */
  protected readonly bulkReport = computed<AdminListResult | null>(() => {
    const result = this.trashResult() ?? this.bulkResult();
    if (!result) return null;
    const other = result.rows.filter(row => !row.label && row.outcome !== 'changed');
    const [first] = other;
    if (!first) return result;
    const detail = this.text('bulk.unnamed', { count: other.length });
    return {
      ...result,
      rows: [...result.rows.filter(row => !other.includes(row)), { ...first, detail }],
    };
  });
  protected readonly bulkAction = signal<'add' | 'remove'>('add');
  protected readonly bulkList = signal('');
  protected readonly bulkConsent = linkedSignal(() => {
    this.bulkScope();
    return false;
  });
  protected readonly bulkProblem = signal<string | null>(null);
  protected readonly bulkListOptions = computed(() => [
    { value: '', label: this.text('bulk.chooseList') },
    ...this.availableLists().map(list => ({
      value: list.id,
      label: this.listName(list.id),
    })),
  ]);
  protected readonly selectedIds = computed(() =>
    this.allMatching() && this.page.hasValue()
      ? this.page.value().items.map(row => row.id)
      : this.bulkIds().filter(id => this.rows().some(row => row.selectionId === id)),
  );
  protected readonly selectionCount = computed(() =>
    this.allMatching() && this.page.hasValue()
      ? this.page.value().total
      : this.selectedIds().length,
  );
  private readonly toolbar = viewChild<ListToolbar<SubscriberBulkAction>>(ListToolbar);
  protected readonly canSelect = computed(
    () =>
      this.trashActions().length > 0 ||
      (this.modules.active('newsletter') && this.session.can('newsletter.subscribers.write')),
  );
  protected readonly bulkActions = computed((): readonly ListAction<SubscriberBulkAction>[] => {
    const page = this.page.hasValue() ? this.page.value() : undefined;
    const lists = !this.inTrash() && this.modules.active('newsletter');
    const count = page?.total ?? 0;
    return [
      ...(this.canSelect() && lists && count > (page?.items.length ?? 0) && !this.allMatching()
        ? [
            {
              id: 'matching' as const,
              label: this.text('bulk.selectMatching', { count }),
              kind: 'select' as const,
            },
          ]
        : []),
      ...(lists && this.session.can('newsletter.subscribers.write')
        ? [
            { id: 'add' as const, label: this.text('bulk.add') },
            { id: 'remove' as const, label: this.text('bulk.remove') },
          ]
        : []),
      ...this.trashActions().map(action => ({
        id: action,
        label: this.transloco.translate<string>(trashActionText(action)),
        disabled: this.allMatching(),
        ...(action === 'restore' ? {} : REMOVES),
      })),
    ];
  });

  protected actOnSelection(action: SubscriberBulkAction): void {
    if (action === 'matching') this.selectEverything();
    else if (action === 'add' || action === 'remove') this.askBulk(action);
    else this.askTrash(action);
  }

  protected clearSelection(): void {
    this.bulkIds.set([]);
    this.allMatching.set(false);
    this.bulkConsent.set(false);
    this.bulkOpen.set(false);
    this.bulkSnapshot.set(null);
  }

  protected selectRows(ids: readonly string[]): void {
    if (this.busy()) return;
    this.allMatching.set(false);
    const visible = new Set(this.rows().map(row => row.selectionId));
    this.bulkIds.set([...new Set(ids)].filter(id => visible.has(id)).slice(0, this.bulkCap));
    this.bulkSnapshot.set(null);
    this.bulkOpen.set(false);
  }

  protected selectEverything(): void {
    if (!this.busy()) this.allMatching.set(true);
  }

  protected askBulk(action: 'add' | 'remove'): void {
    if (this.busy() || !this.selectionCount() || !this.session.can('newsletter.subscribers.write'))
      return;
    if (this.pageState() !== 'success') return;
    const page = this.page.value();
    if (page?.context !== this.bulkContext()) return;
    this.bulkSnapshot.set({
      context: this.bulkContext(),
      ids: Object.freeze([...this.selectedIds()]),
      labels: new Map(page.items.map(row => [row.id, row.email])),
      matching: this.allMatching(),
      count: this.selectionCount(),
      filter: Object.freeze(subscriberFilterParams(this.query())),
    });
    this.bulkAction.set(action);
    this.bulkList.set('');
    this.bulkConsent.set(false);
    this.bulkProblem.set(null);
    this.bulkOpen.set(true);
  }

  protected async runBulk(): Promise<void> {
    const snapshot = this.bulkSnapshot();
    if (
      this.busy() ||
      !this.bulkOpen() ||
      snapshot?.context !== this.bulkContext() ||
      !this.modules.active('newsletter') ||
      !this.session.can('newsletter.subscribers.write') ||
      !snapshot.count ||
      !this.bulkList() ||
      (this.bulkAction() === 'add' && !this.bulkConsent())
    )
      return;
    if (snapshot.count > this.bulkCap) {
      this.bulkProblem.set('cap');
      return;
    }
    const authorization = this.bulkAuthorization();
    const request: SubscriberBulkRequest = {
      action: this.bulkAction(),
      list: this.bulkList(),
      consentConfirmed: this.bulkConsent(),
      ...(snapshot.matching
        ? { allMatching: true, filter: snapshot.filter }
        : { ids: snapshot.ids }),
    };
    this.toolbar()?.hold(); // Escape closes the dialog before the answer
    this.busy.set(true);
    this.bulkProblem.set(null);
    this.bulkResult.set(null);
    this.retryAfter.set(null);
    try {
      const result = await firstValueFrom(adminMutation(this.api.bulkLists(request), 'outcome'));
      if (authorization !== this.bulkAuthorization()) return;
      this.bulkResult.set({
        counts: {
          changed: result.changed,
          unchanged: result.unchanged,
          skipped: result.skipped,
          failed: result.failed,
          unknown: 0,
        },
        rows: result.rows.map((row, index) => ({
          id: row.id ?? 'unavailable-' + index,
          label: row.id ? (snapshot.labels.get(row.id) ?? '') : '',
          outcome: row.outcome,
          reason:
            row.reason === 'ineligible'
              ? 'skipped'
              : row.reason === 'unavailable'
                ? 'missing'
                : row.reason,
        })),
      });
      this.finishBulk(snapshot.context === this.bulkContext());
    } catch (error) {
      if (authorization !== this.bulkAuthorization()) return;
      const problem = toApiError(error);
      const wait = this.waitFor(error);
      if (wait) this.retryAfter.set(wait);
      else if (problem.status === 0 || problem.status >= 500) {
        this.bulkResult.set({
          counts: {
            changed: 0,
            unchanged: 0,
            skipped: 0,
            failed: 0,
            unknown: snapshot.count,
          },
          rows: Array.from({ length: snapshot.count }, (_, index) => ({
            id: snapshot.ids[index] ?? 'unknown-' + index,
            label: snapshot.labels.get(snapshot.ids[index] ?? '') ?? '',
            outcome: 'unknown',
          })),
        });
        this.finishBulk(snapshot.context === this.bulkContext());
      } else
        this.bulkProblem.set(problem.violations[0]?.code === 'too_many_rows' ? 'cap' : 'failed');
    } finally {
      this.busy.set(false);
    }
  }
  private finishBulk(current: boolean): void {
    this.bulkOpen.set(false);
    this.bulkConsent.set(false);
    if (!current) return;
    this.toolbar()?.returnToSelection();
    this.clearSelection();
    this.bulkSnapshot.set(null);
    this.page.reload();
    this.lists.reload();
  }
  protected readonly signups = rxResource({
    params: () =>
      this.modules.active('newsletter') && !this.selected() && this.tabIndex() === 0
        ? true
        : undefined,
    stream: () => this.signupApi.get(),
  });
  protected readonly signupData = computed(() =>
    this.signups.hasValue() && !this.signups.error() ? this.signups.value() : null,
  );
  /** The sign-up window ends at `resetsAt`: read again then, so an open page never shows last hour's hold. */
  private readonly signupRefresh = effect(onCleanup => {
    const reset = this.signupData()?.resetsAt;
    const view = this.document.defaultView;
    if (!reset || !view) return;
    const wait = Math.min(Math.max(Date.parse(reset) - Date.now(), 0) + 1000, 2_147_483_647);
    const timer = view.setTimeout(() => this.signups.reload(), wait);
    onCleanup(() => view.clearTimeout(timer));
  });
  private readonly signupVisible = (() => {
    const doc = this.document;
    const onVisible = (): void => {
      const reset = this.signupData()?.resetsAt;
      if (doc.visibilityState === 'visible' && reset && Date.now() >= Date.parse(reset)) {
        this.signups.reload();
      }
    };
    doc.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => doc.removeEventListener('visibilitychange', onVisible));
  })();
  protected readonly signupHold = computed(() => {
    const data = this.signupData();
    return !!data && data.mails.limit > 0 && data.mails.used >= data.mails.limit;
  });
  protected readonly signupParams = computed(() => ({
    limit: this.signupData()?.mails.limit ?? 0,
    time: this.signupData()?.resetsAt ? this.timeText(this.signupData()?.resetsAt ?? '') : '',
  }));
  protected readonly signupGroups = computed<readonly KpiGroup[]>(() => {
    const data = this.signupData();
    if (!data && !this.signups.isLoading()) return [];
    return [
      {
        id: 'signups',
        stats: [
          {
            id: 'mails',
            label: 'admin.newsletter.signups.mails',
            labelParams: { limit: data?.mails.limit ?? 0 },
            value: data?.mails.used ?? 0,
            ...(this.signupHold()
              ? {
                  state: {
                    text: 'admin.newsletter.signups.reached',
                    tone: 'warning' as const,
                  },
                }
              : {}),
          },
          {
            id: 'refused',
            label: 'admin.newsletter.signups.refused',
            value: data?.refused ?? 0,
          },
          {
            id: 'waiting',
            label: 'admin.newsletter.signups.waiting',
            value: data?.waiting.rows ?? 0,
          },
          {
            id: 'publicWaiting',
            label: 'admin.newsletter.signups.publicWaiting',
            labelParams: { limit: data?.publicWaiting.limit ?? 0 },
            value: data?.publicWaiting.rows ?? 0,
          },
        ],
      },
    ];
  });
  protected readonly detail = rxResource({
    params: () => this.selected() || undefined,
    stream: ({ params }) => this.api.get(params),
  });
  protected readonly busy = signal(false);
  protected readonly failed = signal<'export' | 'access' | 'import' | null>(null);
  protected readonly blocking = signal(false);
  protected readonly reason = signal('');
  protected readonly manual = signal<string | null>(null);
  protected readonly manualField = signal('');
  protected readonly retryAfter = signal<number | null>(null);
  private readonly emailField = viewChild<Input>('emailField');
  private readonly blockField = viewChild<Input>('blockField');
  private readonly attestationField = viewChild<Textarea>('attestationField');

  protected readonly report = signal<ImportReport | null>(null);
  protected readonly mode = signal<'pending' | 'confirmed'>('pending');
  protected readonly importProblem = signal<string | null>(null);
  protected readonly fileText = signal('');

  protected change(key: string, value: string): void {
    if (key === 'view') {
      void this.router.navigate(
        [value === 'lists' ? '/newsletter/lists' : '/newsletter/subscribers'],
        {
          queryParams: { ...this.context(), view: value === 'segments' ? value : null },
          preserveFragment: true,
        },
      );
      return;
    }
    this.navigateQuery(
      resetAdminListPage(this.paging().queryParams, this.pagingNames, this.profile, {
        [key]: value || null,
      }),
    );
  }

  protected dateText(value: string | null): string {
    if (!value) return '—';
    const lang = this.lang();
    return formatTimestamp(value, isKnownLocale(lang) ? lang : 'en', 'datetime', this.timeZone());
  }

  /** The clock time only: the hour of the sign-up budget ends within the hour. */
  private timeText(value: string): string {
    const lang = this.lang();
    return formatTimestamp(value, isKnownLocale(lang) ? lang : 'en', 'time', this.timeZone());
  }

  protected tone(status: string | number): BadgeTone {
    return SUBSCRIBER_STATE_TONES[statusOf(String(status)) || 'unsubscribed'];
  }

  protected async exportCsv(): Promise<void> {
    if (
      this.inTrash() ||
      !this.modules.active('newsletter') ||
      !this.session.can('newsletter.export')
    )
      return;
    await this.save('export', 'newsletter-subscribers.csv', () =>
      this.api.exportCsv(subscriberFilterParams(this.query())),
    );
  }

  protected async accessExport(id: string): Promise<void> {
    if (!this.session.can('newsletter.export')) return;
    await this.save('access', `subscriber-${id}.json`, () => this.api.accessExport(id));
  }

  protected readonly trashPending = linkedSignal<{
    action: TrashAction;
    rows: readonly { id: string; label: string }[];
    context: ReturnType<AdminNewsletterSubscribers['bulkContext']>;
  } | null>(() => {
    this.bulkContext();
    return null;
  });
  protected readonly trashResult = linkedSignal<AdminListResult | null>(() => {
    this.bulkContext();
    return null;
  });
  protected readonly trashChangedLabel = signal(changedLabelOf('move'));
  private readonly trashFeedback = viewChild<ListResultAlert, ElementRef<HTMLElement>>(
    'trashFeedback',
    { read: ElementRef },
  );
  private readonly focusTrashFeedback = afterRenderEffect(() => {
    if (!this.trashResult() || this.busy()) return;
    if (this.selected()) this.trashFeedback()?.nativeElement.focus();
    else this.toolbar()?.returnToSelection();
  });
  protected readonly trashOpen = computed(() => this.trashPending() !== null);

  protected askTrash(
    action: TrashAction,
    row?: Pick<SubscriberRow, 'id' | 'email' | 'status'>,
  ): void {
    if (
      this.busy() ||
      (!row && this.allMatching()) ||
      !this.actionsFor(row ? row.status === 'trash' : this.inTrash()).includes(action)
    )
      return;
    const rows = row
      ? [{ id: row.id, label: row.email }]
      : this.rows()
          .filter(row => this.selectedIds().includes(row.selectionId))
          .map(row => ({ id: row.selectionId, label: row.email }));
    if (!rows.length) return;
    this.trashPending.set({ action, rows, context: this.bulkContext() });
  }

  protected trashHeading(): string {
    const pending = this.trashPending();
    if (pending && pending.rows.length > 1) {
      const count = pending.rows.length;
      const plural = new Intl.PluralRules(this.transloco.getActiveLang()).select(count);
      return this.transloco.translate('admin.selection.confirmation.' + plural, {
        count,
        action: this.transloco.translate<string>(trashActionText(pending.action)),
      });
    }
    return this.transloco.translate(
      pending?.action === 'move'
        ? 'admin.trash.confirmMoveTitle'
        : pending?.action === 'restore'
          ? 'admin.trash.confirmRestoreTitle'
          : 'admin.trash.confirmPurgeTitle',
      { title: pending?.rows.map(row => row.label).join(', ') ?? '' },
    );
  }

  protected async runTrash(): Promise<void> {
    const pending = this.trashPending();
    if (!pending || this.busy() || pending.context !== this.bulkContext()) return;
    const authorization = this.bulkAuthorization();
    const counts = { changed: 0, unchanged: 0, skipped: 0, failed: 0, unknown: 0 };
    const rows: AdminListResult['rows'][number][] = [];
    let stopped = false;
    this.toolbar()?.hold(); // Escape closes the dialog before the answer
    this.busy.set(true);
    this.trashResult.set(null);
    try {
      for (const row of pending.rows) {
        let outcome: 'changed' | 'skipped' | 'failed' | 'unknown' = 'skipped';
        let reason = 'unattempted';
        if (
          !stopped &&
          pending.context === this.bulkContext() &&
          this.session.can(
            pending.action === 'purge' ? 'newsletter.erase' : 'newsletter.subscribers.write',
          )
        ) {
          try {
            const request =
              pending.action === 'move'
                ? adminMutation(this.api.trash(row.id, { handleForbidden: true }), 'outcome')
                : pending.action === 'restore'
                  ? adminMutation(this.api.restore(row.id, { handleForbidden: true }), 'outcome')
                  : adminMutation(this.api.erase(row.id, { handleForbidden: true }), 'outcome');
            await firstValueFrom(request);
            outcome = 'changed';
            reason = 'changed';
          } catch (error) {
            const problem = toApiError(error);
            stopped = problem.status === 401 || problem.status === 403;
            outcome = problem.status >= 400 && problem.status < 500 ? 'failed' : 'unknown';
            reason =
              problem.status === 404
                ? 'missing'
                : problem.status === 409
                  ? 'conflict'
                  : problem.status === 403
                    ? 'forbidden'
                    : outcome;
          }
        }
        counts[outcome]++;
        rows.push({ ...row, outcome, reason });
      }
      if (authorization !== this.bulkAuthorization()) return;
      this.trashPending.set(null);
      this.trashChangedLabel.set(changedLabelOf(pending.action));
      if (pending.rows.length === 1 && counts.changed === 1) {
        const key =
          pending.action === 'move'
            ? 'moved'
            : pending.action === 'restore'
              ? 'restored'
              : 'purged';
        this.toast.show(
          this.transloco.translate<string>('admin.trash.' + key, {
            title: pending.rows[0]?.label ?? '',
          }),
          { kind: 'success' },
        );
      } else this.trashResult.set({ counts, rows });
      if (pending.context !== this.bulkContext()) return;
      this.clearSelection();
      this.page.reload();
      this.lists.reload();
      if (this.selected()) {
        if (pending.action === 'purge' && counts.changed) this.back();
        else this.detail.reload();
      }
    } finally {
      this.busy.set(false);
    }
  }

  /** The lists the person is on, from the checked boxes of the form. */
  protected listChecked(on: readonly { readonly id: string }[], id: string): boolean {
    return on.some(list => list.id === id);
  }

  protected async saveLists(event: Event, id: string): Promise<void> {
    event.preventDefault();
    if (
      !this.modules.active('newsletter') ||
      !this.session.can('newsletter.subscribers.write') ||
      this.detail.value()?.subscriber.status === 'trash'
    )
      return;
    const form = event.target as HTMLFormElement;
    const ids = [...form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked')].map(
      box => box.name,
    );
    await this.manualAction('lists', () =>
      adminMutation(this.api.setLists(id, ids), {
        failure: this.saveFailure,
        retry: () => this.saveLists(event, id),
      }),
    );
  }

  protected async block(id: string): Promise<void> {
    const reason = this.reason().trim();
    if (!reason) return;
    if (
      !this.modules.active('newsletter') ||
      !this.session.can('newsletter.subscribers.write') ||
      this.detail.value()?.subscriber.status === 'trash'
    )
      return;
    await this.manualAction('blocked', () => adminMutation(this.api.block(id, reason), 'outcome'));
  }

  protected closeBlock(): void {
    this.manual.set(null);
    this.manualField.set('');
    this.retryAfter.set(null);
    if (this.saveFailure.wait() !== null) this.saveFailure.clear();
  }

  protected async add(event: Event): Promise<void> {
    event.preventDefault();
    if (
      this.inTrash() ||
      this.busy() ||
      !this.modules.active('newsletter') ||
      !this.session.can('newsletter.subscribers.write')
    )
      return;
    const form = event.target as HTMLFormElement;
    const email = form.elements.namedItem('email') as HTMLInputElement | null;
    if (!email?.validity.valid) {
      this.saveFailure.clear();
      this.retryAfter.set(null);
      this.manual.set('invalid');
      this.manualField.set('email');
      this.emailField()?.focus();
      return;
    }
    const locale = form.elements.namedItem('locale') as HTMLSelectElement | null;
    const ids = [...form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked')].map(
      box => box.name,
    );
    await this.manualAction('added', async () => {
      const added = await firstValueFrom(
        adminMutation(this.api.add(email.value.trim(), locale?.value.trim() ?? '', ids), {
          failure: this.saveFailure,
          retry: () => this.add(event),
        }),
      );
      form.reset();
      this.adding.set(false);
      return added;
    });
  }

  private fileChoice = 0;

  protected async chooseFile(files: readonly File[]): Promise<void> {
    const choice = ++this.fileChoice;
    const file = files[0];
    this.fileName.set('');
    this.importProblem.set(null);
    this.fileText.set('');
    if (!file) return;
    if (file.size > IMPORT_MAX_BYTES) {
      this.importProblem.set('tooLarge');
      return;
    }
    try {
      const csv = await file.text();
      if (choice !== this.fileChoice) return;
      this.fileName.set(file.name);
      this.fileText.set(csv);
    } catch {
      if (choice === this.fileChoice) this.importProblem.set('failed');
    }
  }

  protected async runImport(event: Event): Promise<void> {
    event.preventDefault();
    if (
      this.inTrash() ||
      !this.modules.active('newsletter') ||
      this.busy() ||
      !this.session.can('newsletter.import')
    )
      return;
    const form = event.target as HTMLFormElement;
    const attestation =
      (form.elements.namedItem('attestation') as HTMLTextAreaElement | null)?.value.trim() ?? '';
    const csv = this.fileText();
    this.saveFailure.clear();
    this.report.set(null);
    this.importProblem.set(null);
    this.retryAfter.set(null);
    if (!csv.trim()) {
      this.importProblem.set('noFile');
      return;
    }
    if (
      this.mode() === 'confirmed' &&
      (!this.session.can('newsletter.import.confirmed') || !attestation)
    ) {
      this.importProblem.set('noAttestation');
      this.attestationField()?.focus();
      return;
    }
    this.busy.set(true);
    this.failed.set(null);
    try {
      this.report.set(
        await firstValueFrom(
          adminMutation(
            this.api.importCsv({
              csv,
              mode: this.mode(),
              ...(this.mode() === 'confirmed' ? { attestation } : {}),
            }),
            { failure: this.saveFailure, retry: () => this.runImport(event) },
          ),
        ),
      );
      this.page.reload();
    } catch (error) {
      if (this.saveFailure.told()) return;
      const problem = toApiError(error);
      this.importProblem.set(importProblemOf(problem));
      if (problem.violations[0]?.field === 'attestation') this.attestationField()?.focus();
    } finally {
      this.busy.set(false);
    }
  }

  private async manualAction(
    done: 'added' | 'lists' | 'blocked',
    work: () => Observable<unknown> | Promise<unknown>,
  ): Promise<void> {
    if (this.busy()) return;
    this.saveFailure.clear();
    this.busy.set(true);
    this.manual.set(null);
    this.manualField.set('');
    this.retryAfter.set(null);
    try {
      const result = work();
      await (result instanceof Promise ? result : firstValueFrom(result));
      this.toast.show(this.text(done === 'lists' ? 'listsSaved' : done), {
        kind: 'success',
      });
      if (done === 'blocked') {
        this.blocking.set(false);
        this.reason.set('');
      }
      this.page.reload();
      this.detail.reload();
    } catch (error: unknown) {
      if (this.saveFailure.capture(error, () => this.manualAction(done, work))) return;
      const problem = toApiError(error);
      this.manual.set(manualProblemOf(problem));
      const field = problem.violations[0]?.field;
      this.manualField.set(
        (done === 'added' && field === 'email') || (done === 'blocked' && field === 'reason')
          ? field
          : '',
      );
      if (this.manualField() === 'email') this.emailField()?.focus();
      if (this.manualField() === 'reason') this.blockField()?.focus();
    } finally {
      this.busy.set(false);
    }
  }

  private async save(
    kind: 'export' | 'access',
    name: string,
    load: () => ReturnType<NewsletterSubscribersApi['exportCsv']>,
  ): Promise<void> {
    if (this.busy()) return;
    this.failed.set(null);
    this.retryAfter.set(null);
    this.busy.set(true);
    try {
      const blob = await firstValueFrom(load());
      const view = this.document.defaultView;
      if (!view) throw new Error('Download requires a browser');
      const url = view.URL.createObjectURL(blob);
      try {
        const link = this.document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
      } finally {
        view.URL.revokeObjectURL(url);
      }
    } catch (error) {
      const wait = this.waitFor(error);
      if (wait) this.retryAfter.set(wait);
      else this.failed.set(kind);
    } finally {
      this.busy.set(false);
    }
  }
}
