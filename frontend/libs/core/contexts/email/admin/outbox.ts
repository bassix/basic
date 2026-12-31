import { DOCUMENT, Location } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  effect,
  inject,
  linkedSignal,
  resource,
  signal,
  untracked,
  ViewContainerRef,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import {
  ModuleState,
  OutboxApi,
  type OutboxQuery,
  type OutboxRow,
  type OutboxView,
  toApiError,
} from '@basic/api';
import * as UI from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  ADMIN_LIST_IDS,
  AdminHint,
  AdminListPreferences,
  type AdminListResult,
  AdminListSelection,
  adminListPageSize,
  changeAdminListSize,
  normalizeAdminListRoute,
  standardListProfile,
} from '@basic/features/admin-layout';
import { AdminListResultPipe } from '@basic/features/admin-layout/admin-list-result.pipe';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, map } from 'rxjs';

import { adminMutation } from '../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { listResource } from '../../../features/admin-layout/list-resource';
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
} from '../../../features/admin-layout/list-toolbar/list-toolbar';

import { addressParts, canRetryCopy, kindLabelKey, mailState, SENDING_TONES } from './mail-status';
import { OUTBOX_INSPECTOR, type OutboxInspector } from './outbox-inspector';

const PROFILE = standardListProfile(25);
const LIST_ID = ADMIN_LIST_IDS.mailOutbox;
const ROUTE_NAMES = { page: 'page', size: 'size' };
const VIEWS: readonly OutboxView[] = ['all', 'problems', 'waiting', 'sent', 'copy'];

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    UI.ActionBar,
    AdminHint,
    UI.Alert,
    UI.Badge,
    ActiveFilters,
    UI.Button,
    ListFilters,
    ListRows,
    ListToolbar,
    UI.DateField,
    UI.Dialog,
    UI.EmptyState,
    UI.ErrorState,
    UI.FormFieldWrapper,
    UI.IconButton,
    UI.Pagination,
    UI.SearchField,
    UI.Select,
    UI.Skeleton,
    UI.Tab,
    UI.Table,
    UI.Tabs,
    TranslocoPipe,
  ],
  selector: 'bx-admin-outbox',
  styleUrl: './outbox.scss',
  templateUrl: './outbox.html',
})
export class AdminOutbox {
  protected readonly addressParts = addressParts;
  protected readonly inspectionOpen = signal(false);
  protected readonly inspectionCampaign = signal<OutboxRow | null>(null);
  protected readonly inspectionContext = computed(
    () =>
      this.result()?.items.find(row => row.id === this.inspectionCampaign()?.id) ??
      this.inspectionCampaign(),
  );
  protected readonly inspectionSending = signal<'' | 'failed'>('');
  protected readonly inspector = inject(OUTBOX_INSPECTOR, { optional: true });
  private readonly location = inject(Location);
  private readonly mountInspector = resource({
    params: () =>
      this.inspector &&
      (this.inspectionCampaign() || this.inspector.hasReturn(this.location.getState()))
        ? this.inspector
        : undefined,
    loader: ({ params }) => params.load(),
  });
  private readonly inspectionHost = viewChild('inspectionHost', { read: ViewContainerRef });
  private readonly inspection = signal<ReturnType<OutboxInspector> | null>(null);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private opener: HTMLElement | null = null;
  protected readonly modules = inject(ModuleState);
  private readonly api = inject(OutboxApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  protected readonly session = inject(AdminSession);
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly toolbar = viewChild(ListToolbar);
  private readonly searchField = viewChild.required(UI.SearchField);
  private readonly fromDate = viewChild<UI.DateField>('fromDate');
  private readonly toDate = viewChild<UI.DateField>('toDate');
  private readonly locale = UI.injectLocale();
  private readonly preferences = inject(AdminListPreferences);
  private readonly params = toSignal(this.route.queryParams, {
    requireSync: true,
  });
  private readonly resolution = computed(() => {
    const resolved = normalizeAdminListRoute(
      this.params(),
      ROUTE_NAMES,
      PROFILE,
      this.preferences.read(this.session.me()?.id, LIST_ID, PROFILE),
    );
    const page = Math.min(100000, resolved.state.page);
    const queryParams: Record<string, unknown> = { ...resolved.queryParams, page: String(page) };
    const empty = ['kind', 'from', 'to', 'q'].filter(key => queryParams[key] === '');
    for (const key of empty) delete queryParams[key];
    return {
      ...resolved,
      state: { ...resolved.state, page },
      queryParams,
      needsCanonicalization:
        resolved.needsCanonicalization || page !== resolved.state.page || empty.length > 0,
    };
  });
  protected readonly sizes = PROFILE.options;
  protected readonly query = computed(
    (): OutboxQuery => {
      const params = convertToParamMap(this.params());
      return {
        page: this.resolution().state.page,
        limit: this.resolution().state.size,
        view:
          VIEWS.find(view => view === params.get('view')) ??
          (params.get('sending') === 'failed' ? 'problems' : 'all'),
        kind: params.get('kind') ?? '',
        from: params.get('from') ?? '',
        to: params.get('to') ?? '',
        q: (params.get('q') ?? '').slice(0, 120),
      };
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  private readonly bulkAuthorization = computed(
    () => ({
      account: this.session.me()?.id,
      generation: this.session.generation?.(),
      read: this.session.can('mail.outbox.read'),
      manage: this.session.can('mail.outbox.manage'),
    }),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  private readonly bulkContext = computed(() => ({
    query: this.query(),
    authorization: this.bulkAuthorization(),
  }));
  protected readonly page = listResource(
    {
      params: () =>
        this.query().from && this.query().to && String(this.query().from) > String(this.query().to)
          ? undefined
          : this.bulkContext(),
      stream: ({ params }) =>
        this.api.list(params.query).pipe(map(page => ({ ...page, context: params }))),
    },
    { entries: answer => answer.items.length },
  );
  /** The answer to the query of the page; `shown` also holds the rows that stay while the next one loads. */
  protected readonly result = computed(() =>
    this.page.current()?.context === this.bulkContext() ? this.page.current() : undefined,
  );
  private readonly shown = computed(() => (this.page.hasValue() ? this.page.value() : undefined));
  protected readonly selection = new AdminListSelection(
    () =>
      this.result() &&
      this.result()?.page === this.query().page &&
      this.session.can('mail.outbox.manage')
        ? {
            context: JSON.stringify(this.bulkContext()),
            rows: this.rows().map(row => ({
              id: String(row.selectionId),
              label: String(row['name']),
            })),
          }
        : undefined,
    () => this.bulkContext(),
    () => this.bulkAuthorization(),
  );
  protected readonly bulkResult = linkedSignal<AdminListResult | null>(() => {
    this.bulkContext();
    return null;
  });
  private readonly bulkFocus = afterRenderEffect(() => {
    if (this.bulkResult() && !this.selection.busy()) this.toolbar()?.returnToSelection();
  });
  protected countKey(count: number): string {
    return (
      'admin.selection.confirmation.' + new Intl.PluralRules(this.lang() ?? 'en').select(count)
    );
  }
  protected focusSelection(): void {
    this.toolbar()?.focusSelection();
  }
  protected readonly bulkActions = computed((): readonly ListAction[] =>
    this.session.can('mail.outbox.manage')
      ? [{ id: 'retry', label: this.text('mail.detail.archiveRetry') }]
      : [],
  );
  private readonly sentence = new AdminListResultPipe();
  protected prepareBulk(): void {
    this.selection.prepare(row => {
      const item = this.result()?.items.find(item => item.id === row.id);
      return item !== undefined && canRetryCopy(item);
    });
  }
  protected async retrySelected(): Promise<void> {
    const consent = this.selection.pending();
    if (!consent) return;
    this.focusSelection();
    const context = this.bulkContext();
    let stopped = false;
    const result = await this.selection.execute(
      consent,
      () => this.session.can('mail.outbox.manage'),
      async (row, current) => {
        if (stopped) return { outcome: 'skipped', reason: 'unattempted' };
        try {
          const detail = await firstValueFrom(this.api.get(row.id, { handleForbidden: true }));
          if (!current() || !canRetryCopy(detail) || !this.session.can('mail.outbox.manage'))
            return 'skipped';
          const answer = await firstValueFrom(
            adminMutation(this.api.archiveRetry(row.id, { handleForbidden: true }), 'outcome'),
          );
          return answer.status === 'pending' ? 'changed' : 'unknown';
        } catch (error) {
          const status = toApiError(error).status;
          if (status === 401 || status === 403) stopped = true;
          if (status === 403) return { outcome: 'skipped', reason: 'forbidden' };
          return [401, 403, 404, 409, 422].includes(status)
            ? 'skipped'
            : status >= 400 && status < 500
              ? 'failed'
              : 'unknown';
        }
      },
    );
    if (result) {
      const queued = this.sentence.transform(result.counts, 'queued');
      this.bulkResult.set({
        ...result,
        // a queued copy is not a stored one
        ...(result.counts.changed > 0
          ? { message: `${queued} ${this.text('mail.bulkCopyResult')}` }
          : {}),
      });
      if (!stopped && context === this.bulkContext()) this.page.reload();
    }
  }
  protected readonly activeFilters = computed<readonly ActiveFilter[]>(() => {
    const { q, kind, from, to } = this.query();
    const locale = this.locale();
    return [
      ...searchChip('q', this.searchLabel(), q),
      ...choiceChip('kind', this.text('mail.kind'), this.kinds(), kind),
      ...dayChip('from', this.text('mail.from'), from, locale),
      ...dayChip('to', this.text('mail.to'), to, locale),
    ];
  });
  protected readonly hasFilters = computed(() => this.activeFilters().length > 0);
  protected readonly searchLabel = computed(() =>
    this.text(this.session.can('mail.outbox.manage') ? 'mail.search' : 'mail.searchStaff'),
  );
  protected readonly kinds = computed(() => [
    { value: '', label: this.text('mail.all') },
    ...(this.shown()?.kinds ?? []).map(kind => ({
      value: kind,
      label: this.text(kindLabelKey(kind)),
    })),
  ]);
  protected readonly counts = computed(() => {
    const counts = this.shown()?.counts;
    return counts && VIEWS.every(view => Number.isFinite(counts[view]) && counts[view] >= 0)
      ? counts
      : undefined;
  });
  protected readonly tabs = computed(() =>
    VIEWS.filter(view => view !== 'copy' || (this.counts()?.copy ?? 0) > 0).map(view => {
      const count = this.counts()?.[view];
      return {
        view,
        label: this.text(`mail.view.${view}`) + (count === undefined ? '' : ` (${count})`),
      };
    }),
  );
  protected readonly selected = computed(() =>
    Math.max(
      0,
      this.tabs().findIndex(tab => tab.view === this.query().view),
    ),
  );
  protected readonly columns = computed((): UI.TableColumn[] => [
    { key: 'subject', label: this.text('mail.subject'), detailKey: 'detail', wide: true },
    ...(this.session.can('mail.outbox.manage') || this.shown()?.items.some(row => row.aggregate)
      ? [
          {
            key: 'recipient',
            type: 'address' as const,
            label: this.text('mail.recipient'),
            cardLabel: () => '',
          },
        ]
      : []),
    {
      key: 'state',
      label: this.text('mail.stateLabel'),
      type: 'badge',
      toneKey: 'tone',
      detailKey: 'copy',
      cardLabel: () => '',
    },
    {
      key: 'createdAt',
      label: this.text('mail.created'),
      type: 'date',
      cardLabel: () => '',
    },
  ]);
  protected readonly rows = computed((): UI.TableEntryRow[] =>
    (this.shown()?.items ?? []).map(row => {
      const state = mailState(row);
      return {
        id: row.id,
        selectionId: row.id,
        name: row.subject?.trim() ? row.subject : this.text(kindLabelKey(row.kind)),
        subject: row.subject?.trim() ? row.subject : this.text(kindLabelKey(row.kind)),
        detail: row.aggregate
          ? this.transloco.translate<string>('mail.aggregate', row.aggregate)
          : row.subject?.trim()
            ? this.text(kindLabelKey(row.kind))
            : '',
        recipient:
          row.recipientCount !== undefined
            ? this.transloco.translate<string>(
                `mail.recipients.${new Intl.PluralRules(this.lang() ?? 'en').select(row.recipientCount)}`,
                { count: row.recipientCount },
              )
            : !this.session.can('mail.outbox.manage')
              ? ''
              : row.recipientRole === 'internal'
                ? this.text('mail.recipientInternal')
                : row.recipientName && row.recipient
                  ? `${row.recipientName} <${row.recipient}>`
                  : (row.recipient ?? ''),
        recipientDisclosure: row.recipientCount !== undefined ? 1 : 0,
        campaignProblem:
          row.aggregate && (row.aggregate.failed > 0 || (row.aggregate.unknown ?? 0) > 0) ? 1 : 0,
        state: this.text(`mail.state.${state}`),
        tone: SENDING_TONES[state] ?? 'neutral',
        copy: ['failed', 'unknown'].includes(row.filing) ? this.text('mail.copyNotSaved') : '',
        createdAt: row.createdAt,
        ...(row.kind === 'newsletter' && !this.modules.active('newsletter')
          ? {}
          : {
              href: `/${row.kind === 'newsletter' ? 'newsletter/campaigns' : 'email/outbox'}/${encodeURIComponent(row.id)}`,
            }),
      };
    }),
  );
  protected readonly context = computed(() => {
    const { limit, page, view, q } = this.query();
    return { ...this.resolution().queryParams, page, view, size: limit, ...(q ? { q } : {}) };
  });
  protected readonly emptyKey = computed(() =>
    this.hasFilters()
      ? 'mail.noMatch'
      : {
          problems: 'mail.emptyProblems',
          waiting: 'mail.emptyWaiting',
          sent: 'mail.emptySent',
          copy: 'mail.emptyCopy',
          all: 'mail.empty',
        }[this.query().view ?? 'all'],
  );
  protected readonly matchingKey = computed(() => {
    const locale = this.lang() ?? 'en';
    return `mail.matching.${new Intl.PluralRules(locale).select(this.shown()?.total ?? 0)}`;
  });

  constructor() {
    let account: string | undefined;
    effect(() => {
      const current = this.session.me()?.id;
      if (account !== undefined && current !== account) this.inspectionOpen.set(false);
      account = current;
    });
    effect(() => {
      const host = this.inspectionHost();
      if (!host || !this.mountInspector.hasValue()) return;
      const mount = this.mountInspector.value();
      this.inspection.set(
        untracked(() =>
          mount(host, {
            campaign: this.inspectionContext,
            sending: this.inspectionSending,
            open: this.inspectionOpen,
            changed: () => this.page.reload(),
            closed: () => this.inspectionClosed(),
          }),
        ),
      );
    });
    afterRenderEffect(() => {
      const dialog = this.inspection();
      if (!dialog) return;
      const saved = dialog.inspectionToRestore();
      if (saved?.entry !== 'outbox' || this.inspectionOpen()) return;
      const campaign = this.result()?.items.find(
        row => row.id === saved.campaignId && row.aggregate,
      );
      if (!campaign || !this.session.can('mail.outbox.manage')) return;
      if (this.inspectionCampaign()?.id !== campaign.id) this.inspectionCampaign.set(campaign);
      else dialog.restoreInspection();
    });
    let pending = '';
    effect(() => {
      const resolved = this.resolution();
      const result = this.result();
      let target: Readonly<Record<string, unknown>> | undefined;
      if (resolved.needsCanonicalization) target = resolved.queryParams;
      else if (result && result.page === this.query().page) {
        if (this.query().view === 'copy' && !this.counts()?.copy)
          target = {
            ...this.context(),
            view: 'all',
            sending: null,
            filing: null,
            page: 1,
          };
        else if (result.page > Math.max(1, result.pages))
          target = { ...this.context(), page: Math.max(1, result.pages) };
      }
      const key = target ? JSON.stringify(target) : '';
      if (!target || key === pending) {
        if (!target) pending = '';
        return;
      }
      pending = key;
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: target,
        preserveFragment: true,
        replaceUrl: true,
      });
    });
  }

  protected resize(change: UI.PaginationChange): void {
    const size = adminListPageSize(change.size, PROFILE);
    if (size === undefined || size === this.query().limit) return;
    this.preferences.write(this.session.me()?.id, LIST_ID, PROFILE, size);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: changeAdminListSize(this.context(), ROUTE_NAMES, PROFILE, size),
      preserveFragment: true,
    });
  }

  protected change(key: keyof OutboxQuery | 'reset', value: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        ...this.context(),
        view: this.query().view,
        ...(key === 'reset'
          ? { q: null, kind: null, from: null, to: null }
          : { [key]: value || null }),
        sending: null,
        filing: null,
        page: 1,
      },
      preserveFragment: true,
    });
  }
  protected choose(index: number): void {
    this.change('view', this.tabs()[index]?.view ?? 'all');
  }
  protected search(value: string): void {
    this.change('q', value.trim().slice(0, 120));
  }
  protected clearFilter(key: string): void {
    if (key === 'from') this.fromDate()?.clear();
    if (key === 'to') this.toDate()?.clear();
    if (key === 'q') this.searchField().value.set('');
    this.change(key as keyof OutboxQuery, '');
  }
  protected reset(): void {
    this.fromDate()?.clear();
    this.toDate()?.clear();
    this.change('reset', '');
    this.searchField().value.set('');
    this.searchField().focus();
  }
  protected inspect(id: string, sending: '' | 'failed', event: Event): void {
    event.stopPropagation();
    if (!this.session.can('mail.outbox.manage')) return;
    const campaign = this.result()?.items.find(row => row.id === id && row.aggregate);
    if (!campaign) return;
    const element = this.document.defaultView?.HTMLElement;
    this.opener =
      element && event.target instanceof element ? event.target.closest('button') : null;
    this.inspectionCampaign.set(campaign);
    this.inspectionSending.set(sending);
    this.inspectionOpen.set(true);
    if (this.mountInspector.error()) this.mountInspector.reload();
  }

  protected inspectionClosed(): void {
    if (this.opener?.isConnected) this.opener.focus();
    else {
      const heading = this.host.nativeElement
        .closest('bx-admin-layout')
        ?.querySelector<HTMLElement>('h1');
      if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus();
      }
    }
    this.opener = null;
  }

  private text(key: string): string {
    this.lang();
    return this.transloco.translate<string>(key);
  }
}
