import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  ApiError,
  type DeliverabilityState,
  MailDeliverabilityApi,
  type MailSuppressionEntry,
  ModuleState,
  OutboxApi,
} from '@basic/api';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Pagination,
  type PaginationChange,
  SectionNav,
  type SettingsSection,
  Skeleton,
  Table,
  type TableColumn,
  type TableEntryRow,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  AdminHint,
  AdminListPreferences,
  type AdminListResult,
  AdminListSelection,
  adminListPageSize,
  changeAdminListSize,
  normalizeAdminListRoute,
  standardListProfile,
} from '@basic/features/admin-layout';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, map } from 'rxjs';

import { adminMutation } from '../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { listResource } from '../../../features/admin-layout/list-resource';
import { ListRows } from '../../../features/admin-layout/list-rows/list-rows';
import {
  type ListAction,
  ListToolbar,
} from '../../../features/admin-layout/list-toolbar/list-toolbar';
import { moduleName } from '../../../features/admin-modules/modules-data';

import { kindLabelKey } from './mail-status';

const PROFILE = standardListProfile(25);
// Stable account/list preference identity; never store suppression data.
const LIST_ID = 'mail-suppressions';
const ROUTE_NAMES = { page: 'page', size: 'size' };

/** Mail delivery: DNS diagnostics of the sending domain and the blocked addresses (R-33-31, R-33-35, R-30-02). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SectionNav,
    AdminHint,
    ListRows,
    ListToolbar,
    Alert,
    Badge,
    Button,
    Dialog,
    Pagination,
    Skeleton,
    Table,
    TranslocoPipe,
  ],
  selector: 'bx-admin-mail-deliverability',
  styleUrl: './mail-deliverability.scss',
  templateUrl: './mail-deliverability.html',
})
export class AdminMailDeliverability {
  private readonly toolbar = viewChild(ListToolbar);
  protected readonly modules = inject(ModuleState);
  private readonly api = inject(MailDeliverabilityApi);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);
  protected readonly session = inject(AdminSession);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly preferences = inject(AdminListPreferences);
  private readonly params = toSignal(this.route.queryParams, { requireSync: true });
  private readonly resolution = computed(() => {
    const resolved = normalizeAdminListRoute(
      this.params(),
      ROUTE_NAMES,
      PROFILE,
      this.preferences.read(this.session.me()?.id, LIST_ID, PROFILE),
    );
    const page = Math.min(100000, resolved.state.page);
    return {
      ...resolved,
      state: { ...resolved.state, page },
      queryParams: { ...resolved.queryParams, page: String(page) },
      needsCanonicalization: resolved.needsCanonicalization || page !== resolved.state.page,
    };
  });
  protected readonly query = computed(
    () => {
      const { page, size } = this.resolution().state;
      return { page, size };
    },
    { equal: (a, b) => a.page === b.page && a.size === b.size },
  );
  protected readonly sizes = PROFILE.options;
  protected readonly diagnostics = rxResource({ stream: () => this.api.diagnostics() });
  private readonly outbox = inject(OutboxApi);
  protected readonly canReadKinds = computed(() => this.session.can('mail.outbox.read'));
  protected readonly sections = computed(() => {
    this.lang();
    const section = (id: string, key: string): SettingsSection => ({
      id,
      title: this.transloco.translate<string>(`mail.deliverability.${key}`),
      changes: 0,
    });
    return [
      section('diagnostics-title', 'title'),
      section('blocked-title', 'suppressions.title'),
      ...(this.canReadKinds() ? [section('kinds-title', 'kinds')] : []),
    ];
  });
  protected readonly groups = rxResource({
    params: () => (this.canReadKinds() ? (this.session.me() ?? undefined) : undefined),
    stream: () =>
      this.outbox
        .list({ limit: 1 })
        .pipe(
          map(page =>
            Object.entries(page.kindGroups ?? {}).filter(([, kinds]) => kinds.length > 0),
          ),
        ),
  });
  protected readonly kindLabelKey = kindLabelKey;
  protected moduleLabel(id: string): string {
    return moduleName(id, key => this.transloco.translate(key) !== key);
  }

  private readonly bulkAuthorization = computed(() => ({
    account: this.session.me()?.id,
    read: this.session.can('mail.accounts.read'),
    write: this.session.can('mail.accounts.write'),
  }));
  private readonly context = computed(() => ({
    query: this.query(),
    authorization: this.bulkAuthorization(),
  }));
  protected readonly blocked = listResource(
    {
      params: () => this.context(),
      stream: ({ params }) =>
        this.api.suppressions(params.query).pipe(map(list => ({ ...list, context: params }))),
    },
    { entries: answer => answer.items.length },
  );
  protected readonly list = computed(() =>
    this.blocked.current()?.context === this.context() ? this.blocked.current() : undefined,
  );
  protected readonly newsletterHeld = signal(false);
  protected readonly lifting = signal<ReadonlySet<string>>(new Set());
  protected readonly liftTarget = linkedSignal<MailSuppressionEntry | null>(() => {
    this.context();
    this.list();
    return null;
  });
  protected readonly selection = new AdminListSelection(
    () => {
      const list = this.list();
      return list?.page === this.query().page &&
        list.size === this.query().size &&
        list.page <= Math.max(1, list.pages) &&
        this.session.can('mail.accounts.write')
        ? {
            context: JSON.stringify(this.context()),
            rows: list.items.map(row => ({
              id: row.id,
              label: row.address ?? this.text('erased'),
            })),
          }
        : undefined;
    },
    () => this.context(),
    () => this.bulkAuthorization(),
  );
  protected readonly bulkResult = linkedSignal<AdminListResult | null>(() => {
    this.context();
    return null;
  });

  protected readonly total = computed(() =>
    this.blocked.hasValue() ? this.blocked.value().total : 0,
  );
  protected readonly totalKey = computed(
    () =>
      'mail.deliverability.suppressions.count.' +
      new Intl.PluralRules(this.lang() ?? 'en').select(this.total()),
  );
  protected countKey(count: number): string {
    return (
      'admin.selection.confirmation.' + new Intl.PluralRules(this.lang() ?? 'en').select(count)
    );
  }
  protected focusSelection(): void {
    this.toolbar()?.focusSelection();
  }
  protected readonly bulkActions = computed((): readonly ListAction[] =>
    this.session.can('mail.accounts.write')
      ? [{ id: 'lift', label: this.text('lift'), disabled: this.lifting().size > 0 }]
      : [],
  );
  protected prepareBulk(): void {
    if (this.lifting().size > 0) return;
    this.liftTarget.set(null);
    this.selection.prepare(row => !this.lifting().has(row.id));
  }
  protected async liftSelected(): Promise<void> {
    const consent = this.selection.pending();
    if (!consent) return;
    this.focusSelection();
    const context = this.context();
    const authorization = this.bulkAuthorization();
    const result = await this.selection.execute(
      consent,
      row => this.session.can('mail.accounts.write') && !this.lifting().has(row.id),
      async row => {
        try {
          await firstValueFrom(adminMutation(this.api.lift(row.id), 'outcome'));
          return 'changed';
        } catch (error) {
          const status = error instanceof ApiError ? error.status : 0;
          const reason = [401, 403].includes(status)
            ? 'forbidden'
            : status === 409
              ? 'conflict'
              : status === 404
                ? 'missing'
                : undefined;
          if (reason) return { outcome: 'skipped' as const, reason };
          return error instanceof ApiError && [401, 403, 404, 409, 422].includes(error.status)
            ? 'skipped'
            : error instanceof ApiError && error.status >= 400 && error.status < 500
              ? 'failed'
              : 'unknown';
        }
      },
    );
    if (result && authorization === this.bulkAuthorization()) {
      this.bulkResult.set(result);
      if (this.context() === context) this.blocked.reload();
    }
  }
  protected readonly liftFailed = signal(false);
  protected readonly columns = computed((): TableColumn[] => [
    { key: 'address', label: this.text('address'), type: 'address' },
    { key: 'reason', label: this.text('reason'), wide: true },
    { key: 'statusCode', label: this.text('status'), wide: true },
    { key: 'createdAt', label: this.text('since'), wide: true },
    ...(this.session.can('mail.accounts.write')
      ? [{ key: 'action', label: this.text('lift'), type: 'action' as const }]
      : []),
  ]);
  protected readonly rows = computed((): TableEntryRow[] =>
    (this.blocked.hasValue() ? this.blocked.value().items : []).map(entry => ({
      id: entry.id,
      selectionId: entry.id,
      name: entry.address ?? this.text('erased'),
      address: entry.address ?? this.text('erased'),
      reason: this.reasonText(entry.reason),
      statusCode: entry.statusCode,
      createdAt: this.dateText(entry.createdAt),
    })),
  );

  constructor() {
    effect(() => {
      const resolved = this.resolution();
      if (resolved.needsCanonicalization) {
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: resolved.queryParams,
          preserveFragment: true,
          replaceUrl: true,
        });
      }
    });
    effect(() => {
      const list = this.list();
      if (!list) return;
      this.newsletterHeld.set(list.newsletterHeld);
      if (
        this.resolution().needsCanonicalization ||
        list.page !== this.query().page ||
        list.size !== this.query().size
      )
        return;
      const page = Math.max(1, list.pages);
      if (list.page > page) {
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { ...this.params(), page, size: list.size },
          preserveFragment: true,
          replaceUrl: true,
        });
      }
    });
  }

  protected resize(change: PaginationChange): void {
    const size = adminListPageSize(change.size, PROFILE);
    if (size === undefined || size === this.query().size) return;
    this.preferences.write(this.session.me()?.id, LIST_ID, PROFILE, size);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: changeAdminListSize(this.params(), ROUTE_NAMES, PROFILE, size),
      preserveFragment: true,
    });
  }

  protected async resume(): Promise<void> {
    if (!this.modules.active('newsletter') || this.selection.busy()) return;
    this.liftFailed.set(false);
    try {
      await firstValueFrom(adminMutation(this.api.resumeNewsletter(), 'outcome'));
      this.blocked.reload();
    } catch {
      this.liftFailed.set(true);
    }
  }

  protected requestLift(id: string): void {
    if (!this.session.can('mail.accounts.write') || this.lifting().has(id) || this.selection.busy())
      return;
    this.selection.cancel();
    this.liftTarget.set(this.list()?.items.find(entry => entry.id === id) ?? null);
  }

  protected async lift(): Promise<void> {
    const target = this.liftTarget();
    if (
      !target ||
      !this.list()?.items.some(row => row.id === target.id) ||
      !this.session.can('mail.accounts.write') ||
      this.lifting().has(target.id) ||
      this.selection.busy()
    )
      return;
    const id = target.id;
    const context = this.context();
    this.liftTarget.set(null);
    this.lifting.update(ids => new Set([...ids, id]));
    this.liftFailed.set(false);
    try {
      await firstValueFrom(adminMutation(this.api.lift(id), 'outcome'));
      if (this.context() === context) this.blocked.reload();
    } catch {
      if (this.context() === context) this.liftFailed.set(true);
    } finally {
      this.lifting.update(ids => new Set([...ids].filter(value => value !== id)));
    }
  }

  protected tone(state: DeliverabilityState): 'success' | 'warning' | 'error' | 'neutral' {
    return state === 'present'
      ? 'success'
      : state === 'missing'
        ? 'error'
        : state === 'syntax_error'
          ? 'warning'
          : 'neutral';
  }

  protected dateText(value: string): string {
    return new Intl.DateTimeFormat(this.lang() ?? 'en', { dateStyle: 'medium' }).format(
      new Date(value),
    );
  }

  private reasonText(reason: string): string {
    this.lang();
    return reason === 'hard_bounce' || reason === 'manual'
      ? this.text(`reasonCode.${reason}`)
      : this.transloco.translate<string>('mail.reason.other');
  }

  private text(key: string): string {
    this.lang();
    return this.transloco.translate<string>(`mail.deliverability.suppressions.${key}`);
  }
}
