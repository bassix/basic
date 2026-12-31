import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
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
import { ApiError, ModuleState } from '@basic/api';
import {
  ActionBar,
  Alert,
  Button,
  Chip,
  DateField,
  Dialog,
  EmptyState,
  ErrorState,
  FormatDate,
  FormFieldWrapper,
  IconButton,
  injectLocale,
  Pagination,
  type PaginationChange,
  SearchField,
  Select,
  Tab,
  Table,
  type TableColumn,
  type TableEntryRow,
  type TableSort,
  Tabs,
  TIMEZONE_READER,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  AdminListPreferences,
  type AdminListResult,
  AdminNavBadges,
  type AdminSelectionRow,
  adminListPageSize,
  changeAdminListSize,
  normalizeAdminListRoute,
  resetAdminListPage,
  type TrashAction,
  trashActionText,
  trashViewText,
} from '@basic/features/admin-layout';
import { changedLabelOf } from '@basic/features/admin-layout/admin-list-result.pipe';
import { adminMutation } from '@basic/features/admin-layout/admin-save-recovery/admin-save-failure';
import { customerFilter } from '@basic/features/admin-layout/customer-filter';
import { listResource } from '@basic/features/admin-layout/list-resource';
import { ListRows } from '@basic/features/admin-layout/list-rows/list-rows';
import {
  type ActiveFilter,
  ActiveFilters,
} from '@basic/features/admin-layout/list-toolbar/active-filters/active-filters';
import {
  choiceChip,
  dayChip,
  searchChip,
} from '@basic/features/admin-layout/list-toolbar/active-filters/filter-chips';
import { ListFilters } from '@basic/features/admin-layout/list-toolbar/list-filters/list-filters';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '@basic/features/admin-layout/list-toolbar/list-toolbar';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  catchError,
  EMPTY,
  firstValueFrom,
  from,
  map,
  mergeMap,
  type Observable,
  of,
  switchMap,
  throwError,
  toArray,
} from 'rxjs';

import {
  type ContactImportStatus,
  type ContactRequestCounts,
  type ContactRequestPage,
  type ContactRequestQuery,
  type ContactRequestSummary,
  ContactRequestsApi,
  contactTopic,
} from '../../api';
import {
  assignmentOf,
  CONTACT_INBOX_LIST_ID,
  CONTACT_INBOX_PROFILE,
  CONTACT_INBOX_VIEWS,
  contactCountKey,
  inboxContext,
  inboxProblem,
  requestState,
  statusOf,
  unmatchedAnswers,
} from '../contact-data';

type InboxPage = Omit<ContactRequestPage, 'counts'> & { counts: ContactRequestCounts | undefined };

type BulkAction = TrashAction | 'spam' | 'assign' | 'done' | 'read';

interface BulkRow
  extends AdminSelectionRow,
    Pick<ContactRequestSummary, 'status' | 'restorationStatus' | 'replyUpdatedAt'> {
  readonly assigneeId: string | null;
}

const PAGING = { page: 'page', size: 'size' } as const;
/** Inbox width in rem from which the desktop controls show (_cards-switch.scss) and up to which it is compact. */
const CONTROLS_FROM_REM = 51;
const FULL_TABLE_REM = 60;

/** The open worklist, with explicit views, URL filters and page-scoped bulk actions. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ActionBar,
    Alert,
    Chip,
    FormFieldWrapper,
    DateField,
    Select,
    IconButton,
    FormatDate,
    ActiveFilters,
    ListFilters,
    ListRows,
    ListToolbar,

    Button,
    Dialog,
    EmptyState,
    ErrorState,
    Pagination,
    RouterLink,
    SearchField,
    NgTemplateOutlet,
    Tab,
    Table,
    Tabs,
    TranslocoPipe,
  ],
  selector: 'bx-admin-contact-inbox',
  styleUrl: './admin-contact-inbox.scss',
  templateUrl: './admin-contact-inbox.html',
})
export class AdminContactInbox {
  private readonly toolbar = viewChild<ListToolbar<BulkAction>>(ListToolbar);
  private readonly fromDate = viewChild<DateField>('fromDate');
  private readonly toDate = viewChild<DateField>('toDate');
  private readonly locale = injectLocale();
  private readonly badges = inject(AdminNavBadges);
  private readonly toasts = inject(ToastService);
  protected readonly views = CONTACT_INBOX_VIEWS;
  private readonly api = inject(ContactRequestsApi);
  private readonly modules = inject(ModuleState);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  protected readonly session = inject(AdminSession);
  protected readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly unmatched = computed(
    () => this.modules.active('contact') && unmatchedAnswers(this.query()),
  );
  private readonly timeZone = inject(TIMEZONE_READER);
  protected checkStyle(checked: string): 'time' | 'datetime' {
    const timestamp = Date.parse(checked);
    if (!Number.isFinite(timestamp)) return 'datetime';
    const day = new Intl.DateTimeFormat('en', { timeZone: this.timeZone() });
    return day.format(timestamp) === day.format(Date.now()) ? 'time' : 'datetime';
  }
  private readonly preferences = inject(AdminListPreferences);
  protected readonly profile = CONTACT_INBOX_PROFILE;
  private readonly listRoute = computed(() => {
    const query = this.query();
    const value = (key: string): unknown =>
      query.getAll(key).length > 1 ? query.getAll(key) : query.get(key);
    const context = { ...inboxContext(query) };
    if (!this.unmatched()) delete context['answers'];
    // Paging normalization must leave existing field/server validation in charge of invalid filters.
    for (const key of ['search', 'from', 'to']) {
      const raw = this.unmatched() ? null : query.get(key);
      if (raw !== null) context[key] = raw;
    }
    return normalizeAdminListRoute(
      { ...context, page: value('page'), size: value('size') },
      PAGING,
      this.profile,
      this.preferences.read(this.session.me()?.id, CONTACT_INBOX_LIST_ID, this.profile),
    );
  });
  protected readonly size = computed(() => this.listRoute().state.size);
  protected readonly inboxParams = computed(() => ({
    ...inboxContext(this.query()),
    page: this.listRoute().state.page,
    size: this.size(),
  }));
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly bulkKey = computed(() => String(this.canSelect()) + this.contextKey());
  /** The query and the account, not the answer: a new one to the same query ends nothing, leaving the query does. */
  private readonly bulkScope = computed(() => ({ key: this.bulkKey() }));
  private readonly listed = computed(() => this.currentPage() !== undefined);
  protected readonly selectedIds = linkedSignal<readonly string[]>(() => {
    this.bulkScope();
    this.listed();
    return [];
  });
  private readonly consent = linkedSignal<{
    readonly action: BulkAction;
    readonly rows: readonly BulkRow[];
  } | null>(() => {
    this.bulkScope();
    this.listed();
    return null;
  });
  protected readonly confirming = computed(() => this.consent()?.action ?? null);
  protected readonly confirmationCount = computed(() => this.consent()?.rows.length ?? 0);
  protected readonly restorationCounts = computed(() => {
    const counts = new Map<NonNullable<ContactRequestSummary['restorationStatus']>, number>();
    for (const row of this.consent()?.rows ?? []) {
      if (row.restorationStatus)
        counts.set(row.restorationStatus, (counts.get(row.restorationStatus) ?? 0) + 1);
    }
    return Array.from(counts, ([state, count]) => ({
      state,
      count: new Intl.NumberFormat(this.lang() ?? 'en').format(count),
    }));
  });
  protected readonly restoresSpam = computed(() =>
    this.restorationCounts().some(row => row.state === 'spam'),
  );
  protected readonly bulkBusy = signal(false);
  protected readonly bulkResult = signal<AdminListResult | null>(null);
  protected readonly changedLabel = signal(changedLabelOf('move'));
  private lastQueryKey: string | null = null;
  private recoveredKey: string | null = null;
  /** Only the table between its switch width and the room of the full columns is compact; cards keep all facts. */
  private readonly compactTable = signal(false);

  constructor() {
    const view = inject(DOCUMENT).defaultView;
    const destroyRef = inject(DestroyRef);

    // the width of the inbox itself, in rem (the table follows it, not the viewport), tells the compact table: from the
    // table width up to the room the full columns need
    afterNextRender(() => {
      if (!view || typeof view.ResizeObserver !== 'function') return;
      const observer = new view.ResizeObserver(entries => {
        const width = entries.at(-1)?.contentRect.width ?? 0;
        const rem = Number.parseFloat(
          view.getComputedStyle(view.document.documentElement).fontSize,
        );
        const inRem = rem > 0 ? width / rem : 0;

        this.compactTable.set(inRem >= CONTROLS_FROM_REM && inRem < FULL_TABLE_REM);
      });

      observer.observe(this.host.nativeElement);
      destroyRef.onDestroy(() => observer.disconnect());
    });

    effect(() => {
      const route = this.listRoute();
      if (route.needsCanonicalization) {
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: route.queryParams,
          preserveFragment: true,
          replaceUrl: true,
        });
      }
    });
    effect(() => {
      const key = this.bulkKey();
      if (this.lastQueryKey !== null && key !== this.lastQueryKey) {
        this.clearSelection();
        this.bulkResult.set(null);
      }
      this.lastQueryKey = key;
    });
    effect(() => {
      const list = this.currentResponse();
      if (!list) return;
      const lastPage = Math.max(1, list.pages);
      if (list.page > lastPage) {
        if (this.recoveredKey === list.contextKey) return;
        this.recoveredKey = list.contextKey;
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { ...this.inboxParams(), page: lastPage },
          preserveFragment: true,
          replaceUrl: true,
        });
        return;
      }
      this.recoveredKey = null;
      const visible = new Set(list.items.map(item => item.id));
      const selected = this.selectedIds();
      const retained = selected.filter(id => visible.has(id));
      if (retained.length !== selected.length) this.selectedIds.set(retained);
    });
  }

  protected readonly status = computed(() =>
    this.unmatched() ? 'open' : statusOf(this.query().get('status')),
  );
  protected readonly selected = computed(() =>
    Math.max(
      0,
      this.views.findIndex(view => view === this.status()),
    ),
  );
  protected readonly canSelect = computed(
    () =>
      this.session.can('contact.delete') ||
      (this.status() !== 'spam' && this.status() !== 'trash' && this.session.can('contact.status')),
  );
  protected readonly assignment = computed(() =>
    this.unmatched() ? 'team' : assignmentOf(this.query().get('assignment')),
  );
  protected readonly sortKey = computed((): ContactRequestQuery['sort'] => {
    const key = this.query().get('sort');
    return key === 'name' || key === 'email' || key === 'subject' || key === 'received'
      ? key
      : undefined;
  });
  protected readonly sortDirection = computed((): 'asc' | 'desc' =>
    this.query().get('direction') === 'asc' ? 'asc' : 'desc',
  );
  protected readonly tableSort = computed((): TableSort => {
    const key = this.sortKey() ?? 'received';
    const direction = this.sortDirection() === 'asc' ? 'ascending' : 'descending';
    return { key: key === 'subject' ? 'topic' : key, direction };
  });
  private readonly criteria = computed(
    (): ContactRequestQuery | undefined => {
      const query = this.query();
      if (this.unmatched())
        return {
          page: this.listRoute().state.page,
          limit: this.size(),
          sort: this.sortKey(),
          direction: this.sortDirection(),
        };
      const search = query.get('search');
      const from = query.get('from');
      const to = query.get('to');
      if (from && to && from > to) return undefined;
      return {
        status: this.status(),
        ...customerFilter(query),
        ...(this.assignment() !== 'team' ? { assignment: this.assignment() } : {}),
        page: this.listRoute().state.page,
        limit: this.size(),
        ...(this.sortKey() ? { sort: this.sortKey(), direction: this.sortDirection() } : {}),
        ...(search ? { search } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      };
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  private readonly contextKey = computed(() =>
    JSON.stringify([this.session.me()?.id, this.criteria()]),
  );
  protected readonly requests = listResource(
    {
      params: () => {
        const query = this.criteria();
        return query
          ? {
              query,
              unmatched: this.unmatched(),
              contextKey: this.contextKey(),
              revision: this.api.revision(),
            }
          : undefined;
      },
      stream: ({ params }) => {
        const page: Observable<InboxPage> = params.unmatched
          ? this.unmatchedPage(params.query)
          : this.api.list(params.query);
        return page.pipe(map(list => ({ ...list, contextKey: params.contextKey })));
      },
    },
    { entries: answer => answer.items.length, query: params => params.contextKey },
  );
  /** Only fetch ID windows intersecting this inbox page. Preserve server order on slow reads. */
  private unmatchedPage({
    page = 1,
    limit: size = 20,
    sort,
    direction,
  }: ContactRequestQuery): Observable<InboxPage> {
    const read = (index: number): Observable<ContactImportStatus> =>
      sort ? this.api.importStatus(index, sort, direction) : this.api.importStatus(index);
    const start = (page - 1) * size;
    const window = Math.floor(start / 50) + 1;
    const offset = start % 50;
    return read(window).pipe(
      switchMap(first => {
        const next: Observable<ContactImportStatus | null> =
          offset + size > 50 && window < first.pages ? read(window + 1) : of(null);
        return next.pipe(
          switchMap(second => {
            const ids = [
              ...new Set(
                [...first.requestIds, ...(second?.requestIds ?? [])].slice(offset, offset + size),
              ),
            ];
            return from(ids).pipe(
              mergeMap(
                id =>
                  this.api
                    .get(id)
                    .pipe(
                      catchError((error: unknown) =>
                        error instanceof ApiError && error.status === 404
                          ? EMPTY
                          : throwError(() => error),
                      ),
                    ),
                4,
              ),
              toArray(),
              map(items => ({
                items: items.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)),
                total: first.unmatchedCount,
                page,
                pages: Math.max(1, Math.ceil(first.unmatchedCount / size)),
                counts: undefined,
              })),
            );
          }),
        );
      }),
    );
  }

  protected showUnmatched(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { answers: 'unmatched', page: 1, size: this.size() },
      preserveFragment: true,
    });
  }

  /** Old rows never authorize selection, mutation, recovery or footer navigation. */
  private readonly currentResponse = computed(() => {
    const list = this.requests.current();
    return list?.contextKey === this.contextKey() && list.page === this.listRoute().state.page
      ? list
      : undefined;
  });
  protected readonly currentPage = computed(() => {
    const list = this.currentResponse();
    return list && list.page <= Math.max(1, list.pages) ? list : undefined;
  });
  protected readonly footerState = computed(() =>
    this.requests.error() ? 'error' : this.currentPage() ? 'success' : 'loading',
  );
  protected readonly footerTotal = computed(() => this.currentPage()?.total ?? null);
  protected readonly footerPages = computed(() => this.currentPage()?.pages ?? 0);
  protected readonly importStatus = rxResource({
    params: () => (this.modules.active('contact') ? true : undefined),
    stream: () => this.api.importStatus(),
  });

  /** The counts of the last answer, kept while the next tab loads so the tab labels stay still, but for nobody else. */
  private readonly counts = linkedSignal<
    {
      readonly counts: ContactRequestCounts | undefined;
      readonly permissions: ReadonlySet<string>;
    },
    ContactRequestCounts | undefined
  >({
    source: () => ({
      counts: this.requests.hasValue() ? this.requests.value().counts : undefined,
      permissions: this.session.permissions(),
    }),
    computation: ({ counts, permissions }, previous) =>
      counts ?? (previous?.source.permissions === permissions ? previous.value : undefined),
  });

  protected readonly tabs = computed(() => {
    this.lang();
    const counts = this.counts();

    return this.views.map(status => {
      const name = this.transloco.translate<string>(
        trashViewText(status) ?? `admin.contact.view.${status}`,
      );

      return {
        status,
        label:
          counts === undefined
            ? name
            : `${name} (${String(status === 'open' ? (counts.open ?? counts.new + counts.read) : counts[status])})`,
      };
    });
  });

  protected readonly columns = computed((): TableColumn[] => {
    this.lang();

    const columns: TableColumn[] = [
      {
        key: 'topic',
        label: this.text('admin.contact.field.request'),
        detailKey: this.compactTable() ? 'requestDetail' : 'snippet',
        detailSpokenKey: this.compactTable() ? 'requestSpoken' : undefined,
        sortable: true,
      },
      {
        key: 'name',
        label: this.text('admin.contact.field.from'),
        detailKey: 'email',
        sortable: true,
      },
      {
        key: 'assignee',
        label: this.text('admin.contact.team.assignee'),
        mutedKey: 'unassigned',
        cardLabel: row => (row['unassigned'] ? '' : this.text('admin.contact.team.assignee')),
      },
      {
        key: 'state',
        label: this.text('admin.contact.field.state'),
        type: 'badge',
        toneKey: 'tone',
      },
      {
        key: 'received',
        label: this.text('admin.contact.field.received'),
        type: 'date',
        sortable: true,
      },
    ];

    return this.compactTable() ? columns.filter(column => column.key !== 'assignee') : columns;
  });

  protected readonly rows = computed((): TableEntryRow[] => {
    this.lang();
    return this.requests.hasValue()
      ? this.requests.value().items.map(request => {
          const snippet = request.subject?.trim()
            ? (request.message.trim().split(/\r?\n/)[0] ?? '')
            : '';
          return {
            snippet,
            requestDetail: [request.assignee ? `→ ${request.assignee.label}` : '', snippet]
              .filter(Boolean)
              .join(' · '),
            requestSpoken: request.assignee
              ? [`${this.text('admin.contact.team.assignee')} ${request.assignee.label}`, snippet]
                  .filter(Boolean)
                  .join('. ')
              : '',
            assignee: request.assignee?.label ?? this.text('admin.contact.team.unassigned'),
            unassigned: request.assignee ? 0 : 1,
            state: this.text(requestState(request).key),
            tone: requestState(request).tone,
            unread: request.status === 'new' ? 1 : 0,
            name: request.name,
            email: request.email,
            subject: request.subject?.trim() ?? '',
            topic: contactTopic(request),
            received: request.createdAt,
            selectionId: request.id,
            href: `/contact/requests/${encodeURIComponent(request.id)}`,
          };
        })
      : [];
  });

  protected readonly problem = computed(() => {
    this.lang();

    return inboxProblem(this.requests.error(), key => this.text(key));
  });

  private transition(changes: Readonly<Record<string, unknown>>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: resetAdminListPage(
        this.listRoute().queryParams,
        PAGING,
        this.profile,
        this.unmatched() && !('sort' in changes) ? { answers: null, ...changes } : changes,
      ),
      preserveFragment: true,
    });
  }

  protected resize(change: PaginationChange): void {
    const size = adminListPageSize(change.size, this.profile);
    if (size === undefined || size === this.size() || this.footerState() !== 'success') return;
    this.preferences.write(this.session.me()?.id, CONTACT_INBOX_LIST_ID, this.profile, size);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: changeAdminListSize(this.inboxParams(), PAGING, this.profile, size),
      preserveFragment: true,
    });
  }

  protected chooseAssignment(assignment: string): void {
    if (assignment !== 'team' && assignment !== 'mine' && assignment !== 'unassigned') return;
    this.transition({ assignment: assignment === 'team' ? null : assignment });
  }

  protected filterDate(field: 'from' | 'to', value: string): void {
    this.transition({ [field]: value || null });
  }

  protected search(value: string): void {
    this.transition({ search: value.trim() || null });
  }

  protected sortBy(sort: TableSort): void {
    const key = sort.key === 'topic' ? 'subject' : sort.key;
    const direction = sort.direction === 'ascending' ? 'asc' : 'desc';
    this.transition({ sort: key, direction });
  }

  /** "Only in progress" comes from the dashboard and has no tab of its own. */
  protected readonly chip = computed(() => (this.status() === 'read' ? 'read' : null));
  protected readonly activeFilters = computed<readonly ActiveFilter[]>(() => {
    const locale = this.locale();
    if (this.unmatched())
      return [{ key: 'answers', name: '', label: this.text('admin.contact.chip.unmatched') }];
    const query = this.query();
    return [
      // counted and cleared like the others; its chip stands beside the number of requests
      ...(this.chip() === null ? [] : [{ key: 'status', name: '', label: '' }]),
      ...searchChip('search', this.text('admin.contact.search'), query.get('search')),
      ...choiceChip(
        'assignment',
        this.text('admin.contact.team.filter'),
        this.assignmentOptions(),
        this.assignment(),
        'team',
      ),
      ...dayChip('from', this.text('admin.contact.dateFrom'), query.get('from'), locale),
      ...dayChip('to', this.text('admin.contact.dateTo'), query.get('to'), locale),
    ];
  });
  protected readonly hasFilters = computed(() => this.activeFilters().length > 0);
  protected readonly assignmentOptions = computed(() => {
    this.lang();
    return ['team', 'mine', 'unassigned'].map(value => ({
      value,
      label: this.text('admin.contact.team.' + value),
    }));
  });
  protected readonly sortOptions = computed(() => {
    this.lang();
    return ['newest', 'oldest', 'sender', 'subject'].map(value => ({
      value,
      label: this.text('admin.contact.sort.' + value),
    }));
  });
  protected readonly mobileSort = computed(() =>
    this.sortKey() === 'name'
      ? 'sender'
      : this.sortKey() === 'subject'
        ? 'subject'
        : this.sortDirection() === 'asc'
          ? 'oldest'
          : 'newest',
  );

  protected reset(): void {
    this.fromDate()?.clear();
    this.toDate()?.clear();
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { status: this.views[this.selected()], page: 1, size: this.size() },
      preserveFragment: true,
    });
  }

  protected clearFilter(key: string): void {
    if (key === 'from') this.fromDate()?.clear();
    if (key === 'to') this.toDate()?.clear();
    this.transition({ [key]: null });
  }

  protected removeChip(): void {
    this.choose(0);
  }

  protected chooseSort(value: string): void {
    this.sortBy({
      key: value === 'sender' ? 'name' : value === 'subject' ? 'topic' : 'received',
      direction: value === 'newest' ? 'descending' : 'ascending',
    });
  }

  /** A tab was chosen: its first page. */
  protected choose(index: number): void {
    this.transition({ status: this.views[index] ?? 'open' });
  }

  protected refresh(): void {
    this.requests.reload();
    this.importStatus.reload();
  }

  protected setSelection(ids: readonly string[]): void {
    if (!this.canSelect() || !this.currentPage() || this.bulkBusy()) return;
    const visible = new Set(this.currentPage()?.items.map(item => item.id));
    this.selectedIds.set([...new Set(ids)].filter(id => visible.has(id)).slice(0, this.size()));
    this.consent.set(null);
  }

  protected focusSelection(): void {
    this.toolbar()?.focusSelection();
  }

  protected clearSelection(): void {
    this.selectedIds.set([]);
    this.cancelBulk();
  }

  protected cancelBulk(): void {
    this.consent.set(null);
  }

  protected readonly bulkActions = computed((): readonly ListAction<BulkAction>[] => {
    this.lang();
    const reply: BulkAction[] = ['assign', this.status() === 'done' ? 'read' : 'done', 'spam'];
    const last: BulkAction[] = this.status() === 'trash' ? ['restore', 'purge'] : ['move'];
    return [...reply, ...last]
      .filter(action => this.allowed(action))
      .map(action => ({
        id: action,
        label: this.actionLabel(action),
        ...(action === 'move' || action === 'purge' ? REMOVES : {}),
      }));
  });

  protected actionLabel(action: BulkAction | null): string {
    if (action === 'move' || action === 'restore' || action === 'purge')
      return this.text(trashActionText(action));
    return this.text(
      `admin.contact.bulk.${action === 'assign' ? 'assignMe' : action === 'read' ? 'reopen' : (action ?? 'done')}`,
    );
  }

  protected confirm(action: BulkAction): void {
    const page = this.currentPage();
    if (!page || this.bulkBusy() || !this.allowed(action)) return;
    const selected = new Set(this.selectedIds());
    const rows = page.items
      .filter(row => selected.has(row.id))
      .map(row =>
        Object.freeze({
          id: row.id,
          label: `${row.name}: ${contactTopic(row)}`,
          status: row.status,
          replyUpdatedAt: row.replyUpdatedAt,
          restorationStatus: row.restorationStatus,
          assigneeId: row.assignee?.id ?? null,
        }),
      );
    if (rows.length) this.consent.set(Object.freeze({ action, rows: Object.freeze(rows) }));
  }

  private allowed(action: BulkAction): boolean {
    if (action === 'move' || action === 'restore' || action === 'purge') {
      return (
        this.session.can('contact.delete') &&
        (this.status() === 'trash' ? action !== 'move' : action === 'move')
      );
    }
    return (
      this.session.can('contact.status') && this.status() !== 'spam' && this.status() !== 'trash'
    );
  }

  protected async applyBulk(): Promise<void> {
    const consent = this.consent();
    if (!consent || this.bulkBusy() || !this.currentPage() || !this.allowed(consent.action)) return;
    const scope = this.bulkScope();
    const current = (): boolean => this.bulkScope() === scope;
    const { action, rows } = consent;
    this.focusSelection();
    this.cancelBulk();
    this.selectedIds.set([]);
    this.bulkResult.set(null);
    this.changedLabel.set(changedLabelOf(action));
    this.bulkBusy.set(true);
    let marked = 0;
    const counts = { changed: 0, unchanged: 0, skipped: 0, failed: 0, unknown: 0 };
    const outcomes: AdminListResult['rows'][number][] = [];
    try {
      for (const row of rows) {
        if (!current()) return;
        let outcome: AdminListResult['rows'][number]['outcome'] = 'skipped';
        let reason: string | undefined = 'forbidden';
        let detail: string | undefined;
        if (this.allowed(action)) {
          try {
            if (action === 'spam')
              await firstValueFrom(
                adminMutation(this.api.markSpam(row.id, { handleForbidden: true }), 'outcome'),
              );
            else if (action === 'purge')
              await firstValueFrom(
                adminMutation(this.api.remove(row.id, { handleForbidden: true }), 'outcome'),
              );
            else if (action === 'move')
              await firstValueFrom(
                adminMutation(this.api.trash(row.id, { handleForbidden: true }), 'outcome'),
              );
            else if (action === 'restore')
              await firstValueFrom(
                adminMutation(this.api.restore(row.id, { handleForbidden: true }), 'outcome'),
              );
            else if (action === 'assign')
              await firstValueFrom(
                adminMutation(
                  this.api.assign(row.id, this.session.me()?.id ?? null, { handleForbidden: true }),
                  'outcome',
                ),
              );
            else {
              const updated = await firstValueFrom(
                adminMutation(
                  this.api.setStatus(row.id, action, {
                    handleForbidden: true,
                    seenAt: row.replyUpdatedAt,
                  }),
                  'outcome',
                ),
              );
              if (updated.unreadReply || updated.replyWarning) {
                marked++;
                detail = `${row.label}: ${this.text('admin.contact.incoming.newer')}`;
              }
            }
            reason = undefined;
            outcome =
              (action === 'assign' && row.assigneeId === this.session.me()?.id) ||
              ((action === 'done' || action === 'read') && row.status === action)
                ? 'unchanged'
                : 'changed';
          } catch (error) {
            const status = error instanceof ApiError ? error.status : 0;
            reason = [401, 403].includes(status)
              ? 'forbidden'
              : status === 409
                ? 'conflict'
                : status === 404
                  ? 'missing'
                  : undefined;
            outcome =
              error instanceof ApiError && [401, 403, 404, 409, 422].includes(error.status)
                ? 'skipped'
                : error instanceof ApiError && error.status >= 400 && error.status < 500
                  ? 'failed'
                  : 'unknown';
          }
        }
        if (!current()) return;
        counts[outcome]++;
        outcomes.push({
          ...row,
          outcome,
          ...(reason ? { reason } : {}),
          ...(detail ? { detail } : {}),
        });
      }
      const told = counts.changed > 0 && !['move', 'restore', 'purge'].includes(action);
      const message = [
        ...(told ? [this.counted(`admin.contact.bulk.${action}Result`, counts.changed)] : []),
        ...(marked > 0 ? [this.counted('admin.contact.incoming.marked', marked)] : []),
      ].join(' ');
      this.bulkResult.set({ counts, rows: outcomes, ...(message ? { message } : {}) });
      this.requests.reload();
      this.importStatus.reload();
      void this.badges.refresh(true);
    } finally {
      this.bulkBusy.set(false);
    }
  }

  private text(key: string): string {
    return this.transloco.translate<string>(key);
  }

  protected countKey(key: string, count: number): string {
    return contactCountKey(key, count, this.transloco.getActiveLang());
  }

  private counted(key: string, count: number): string {
    return this.transloco.translate<string>(this.countKey(key, count), {
      count,
      assignee: this.assigneeName(),
    });
  }

  private assigneeName(): string {
    const name = this.session.me()?.displayName.trim();

    return name === undefined || name === '' ? this.text('admin.contact.bulk.you') : name;
  }
}
