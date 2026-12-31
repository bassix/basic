import { NgTemplateOutlet } from '@angular/common';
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
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import {
  ADMIN_PROFILES,
  type AdminProfile,
  ModuleState,
  type StaffAccount,
  type StaffAccountPage,
  toApiError,
  UsersAdminApi,
} from '@basic/api';
import {
  ActionBar,
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog,
  EmptyState,
  ErrorState,
  FormatDate,
  FormFieldWrapper,
  Pagination,
  SearchField,
  Select,
  type SelectOption,
  Tab,
  Tabs,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AccountConfirm } from '@basic/contexts/accounts/shared';
import {
  ADMIN_LIST_IDS,
  AdminListPreferences,
  type AdminListResult,
  AdminListSelection,
  changeAdminListSize,
  normalizeAdminListRoute,
  standardListProfile,
  type TrashAction,
  trashActions,
  trashActionText,
  trashViewText,
} from '@basic/features/admin-layout';
import { changedLabelOf } from '@basic/features/admin-layout/admin-list-result.pipe';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { listResource } from '@basic/features/admin-layout/list-resource';
import { ListRows } from '@basic/features/admin-layout/list-rows/list-rows';
import {
  type ActiveFilter,
  ActiveFilters,
} from '@basic/features/admin-layout/list-toolbar/active-filters/active-filters';
import {
  choiceChip,
  searchChip,
} from '@basic/features/admin-layout/list-toolbar/active-filters/filter-chips';
import { ListFilters } from '@basic/features/admin-layout/list-toolbar/list-filters/list-filters';
import { ListSelectAll } from '@basic/features/admin-layout/list-toolbar/list-select-all/list-select-all';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '@basic/features/admin-layout/list-toolbar/list-toolbar';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { debounceTime, defer, firstValueFrom, map, type Observable, of } from 'rxjs';

import {
  adminMutation,
  outcomeUnknown,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { DirectoryQuery } from '../../../../features/admin-layout/command-palette/directory-query';
import { listResultToast } from '../../../../features/admin-layout/list-result-toast';

import { InviteDialog } from './invite-dialog';
import { ProfilesDialog } from './profiles-dialog';
import {
  accountName,
  accountAt,
  accountState,
  deliveryStuck,
  expiryNotice,
  offers,
  outdated,
  type Standing,
  standing,
  STATE_TONES,
  type StatusAction,
  USER_VIEWS,
  type UserSort,
  type UserView,
} from './users-data';

/** The actions of the user list (R-32-32); each button appears only for accounts that hold its action. */
export const USER_ACTIONS = {
  invite: 'users.invite',
  revoke: 'users.revoke',
  profiles: 'users.profiles',
  deactivate: 'users.deactivate',
  delete: 'users.delete',
} as const;

/** Why the server refused the confirmed change: the dialog stays open and says so. */
type Refusal = 'lastAdmin' | 'ownAccount';

/** The success toast of each confirmed change. */
type AccountAction = StatusAction | TrashAction;
type BulkAction = Exclude<AccountAction, 'revoke' | 'endSessions'>;

/** The confirmation that is open: what it does and to whom. */
interface Confirmation {
  readonly kind: AccountAction;
  readonly account: StaffAccount;
}

/**
 * The user list of the administrators (R-32-34): every account with its state as a text badge, its profiles, the last
 * sign-in and, while it is `pending`, the expiry and mail delivery of its invitation, with a hint when the mail waits
 * because no mail transport works (R-32-31 step 4). From here the admin invites, invites again, revokes an invitation,
 * changes profiles, deactivates and deletes, each change after a dialog that names the person; a refused change
 * leaves the list as it was (409 `last_admin`, R-32-35; deleting oneself, 409 `own_account`). The layout renders the
 * page heading.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    AdminPageActions,
    ActionBar,
    Alert,
    Badge,
    Button,
    Card,
    Chip,
    AccountConfirm,
    Checkbox,
    Dialog,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    FormatDate,
    InviteDialog,
    ListSelectAll,
    ActiveFilters,
    ListFilters,
    ListRows,
    ListToolbar,
    NgTemplateOutlet,
    ProfilesDialog,
    Pagination,
    SearchField,
    Select,
    Tab,
    Tabs,
    TranslocoPipe,
  ],
  selector: 'bx-admin-users',
  styleUrl: './users.scss',
  templateUrl: './users.html',
})
export class AdminUsers {
  private readonly invitation = viewChild(InviteDialog);
  private readonly profilesForm = viewChild(ProfilesDialog);
  protected readonly leaving = signal(false);
  private decide: ((answer: boolean) => void) | null = null;
  /** An open dialog with input, or whose request runs, is not thrown away without a question. */
  private unsaved(): boolean {
    return this.invitation()?.unsaved() === true || this.profilesForm()?.unsaved() === true;
  }
  protected unload(event: BeforeUnloadEvent): void {
    if (this.unsaved()) event.preventDefault();
  }
  public canLeave(): boolean | Promise<boolean> {
    return this.unsaved() ? this.ask() : true;
  }
  /** The question before unsaved input is thrown away: on leaving and on the way to the other dialog. */
  protected readonly ask = (): Promise<boolean> => {
    this.decide?.(false);
    this.leaving.set(true);
    return new Promise(resolve => {
      this.decide = resolve;
    });
  };
  protected answer(answer: boolean): void {
    this.decide?.(answer);
    this.decide = null;
    this.leaving.set(false);
  }
  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly preferences = inject(AdminListPreferences);
  protected readonly listProfile = standardListProfile(20);
  private readonly pagingNames = { page: 'page', size: 'size' };
  private readonly routeParams = toSignal(this.route.queryParamMap ?? of(convertToParamMap({})), {
    initialValue: convertToParamMap({}),
  });
  private readonly listRoute = computed(() => {
    const params = this.routeParams();
    const raw = (key: string): unknown =>
      params.getAll(key).length > 1 ? params.getAll(key) : params.get(key);
    return normalizeAdminListRoute(
      {
        ...params.keys.reduce<Record<string, unknown>>(
          (all, key) => ({ ...all, [key]: params.get(key) }),
          {},
        ),
        page: raw('page'),
        size: raw('size'),
      },
      this.pagingNames,
      this.listProfile,
      this.preferences.read(this.session.me()?.id, ADMIN_LIST_IDS.users, this.listProfile),
    );
  });
  protected readonly page = computed(() => this.listRoute().state.page);
  protected readonly pageSize = computed(() => this.listRoute().state.size);
  protected readonly total = computed(() =>
    this.accounts.hasValue() ? this.accounts.value().total : 0,
  );
  protected readonly actions = USER_ACTIONS;
  protected readonly trashActions = computed(() =>
    trashActions(this.view() === 'trash', this.session.can(USER_ACTIONS.delete)),
  );
  protected readonly canSelect = computed(
    () =>
      (this.view() !== 'trash' && this.session.can(USER_ACTIONS.deactivate)) ||
      this.session.can(USER_ACTIONS.delete),
  );
  protected readonly bulkAction = signal<BulkAction>('deactivate');
  protected readonly changedLabel = computed(() => changedLabelOf(this.bulkAction()));
  protected readonly reactivationTargets = computed(() => {
    const ids = new Set(this.selection.pending()?.rows.map(row => row.id) ?? []);
    return this.all()
      .filter(
        account => ids.has(account.id) && account.status === 'deactivated' && !this.self(account),
      )
      .map(account => ({
        id: account.id,
        label: accountName(account),
        state: account.reactivationStatus ?? 'active',
      }));
  });
  protected readonly tones = STATE_TONES;
  /** What the visitor typed; the list asks the server once the typing pauses. */
  protected readonly searchDraft = signal('');
  protected readonly profile = signal<AdminProfile | ''>('');
  protected readonly view = computed<UserView>(
    () => USER_VIEWS.find(view => view === this.routeParams().get('view')) ?? 'all',
  );
  protected readonly views = USER_VIEWS;
  /** The clock of the invitation warnings; it moves every minute so they age while the page stays open. */
  private readonly now = signal(Date.now());
  private checking = false;
  /** Counts the readings of the list; only the newest may change what is shown. */
  private readings = 0;
  protected readonly sort = signal<UserSort>({ key: 'created', direction: 'asc' });
  private readonly filtered = computed(
    () => this.search() !== '' || this.profile() !== '' || this.view() !== 'all',
  );
  private readonly bulkAuthorization = computed(
    () => ({
      account: this.session.me()?.id,
      generation: this.session.generation(),
      read: this.session.can('users.read'),
      deactivate: this.session.can(USER_ACTIONS.deactivate),
      delete: this.session.can(USER_ACTIONS.delete),
    }),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  private readonly linked = toSignal(this.route.paramMap ?? of(convertToParamMap({})));
  private readonly query = computed(() => ({
    linkedId: this.filtered() ? null : this.linked()?.get('id'),
    search: this.search(),
    profile: this.profile(),
    view: this.view(),
    sort: this.sort(),
    page: this.page(),
    size: this.pageSize(),
    authorization: this.bulkAuthorization(),
  }));
  protected readonly accounts = listResource(
    { params: () => this.query(), stream: ({ params }) => this.read(params) },
    { entries: answer => answer.items.length },
  );
  private readonly all = computed(() =>
    this.accounts.hasValue() ? this.accounts.value().items : [],
  );
  private readonly counts = computed(() =>
    this.accounts.hasValue()
      ? this.accounts.value().counts
      : { all: 0, active: 0, pending: 0, deactivated: 0, trash: 0 },
  );
  protected readonly tabs = computed(() => {
    const counts = this.counts();

    this.lang();

    return USER_VIEWS.map(view => {
      const name = this.transloco.translate<string>(
        trashViewText(view) ?? `admin.users.view.${view}`,
      );

      return { view, label: this.accounts.hasValue() ? `${name} (${String(counts[view])})` : name };
    });
  });
  protected readonly selectedView = computed(() => USER_VIEWS.indexOf(this.view()));
  protected readonly rows = computed(() => {
    const now = this.now();
    const readAt = this.accounts.hasValue() ? this.accounts.value().readAt : now;
    return this.all().map(read => {
      const account = accountAt(read, now);
      const { invitation } = account;
      return {
        account,
        name: accountName(account),
        state: accountState(account),
        // What the list knew when it was read: a mail may have left since, so the clock alone proves nothing.
        stuck: invitation !== null && deliveryStuck(invitation, readAt),
        expiry: invitation === null ? null : expiryNotice(invitation, now),
      };
    });
  });

  protected readonly inviting = signal(false);
  protected readonly editing = signal<StaffAccount | null>(null);
  /** The invitation of the account whose profiles are being changed, as the list shows it now. */
  protected readonly editedInvitation = computed(() => {
    const account = this.editing();

    return account === null ? null : this.standing(account).account.invitation;
  });
  protected readonly editOpen = signal(false);
  protected readonly confirmation = signal<Confirmation | null>(null);
  protected readonly confirmOpen = signal(false);
  private focusAfterConfirmation = false;
  protected readonly refusal = signal<Refusal | null>(null);
  protected readonly offers = offers;
  private readonly rowBusy = signal(false);

  private readonly api = inject(UsersAdminApi);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly search = toSignal(
    toObservable(this.searchDraft).pipe(
      debounceTime(300),
      map(text => text.trim()),
    ),
    { initialValue: '' },
  );

  protected readonly profileOptions = computed<readonly SelectOption[]>(() => {
    this.lang();

    return [
      { value: '', label: this.transloco.translate<string>('admin.users.filter.all') },
      ...ADMIN_PROFILES.map(value => ({
        value,
        label: this.transloco.translate<string>(`admin.users.profile.${value}`),
      })),
    ];
  });

  protected readonly activeFilters = computed<readonly ActiveFilter[]>(() => {
    this.lang();
    const name = (key: string): string => this.transloco.translate<string>(`admin.users.${key}`);

    return [
      ...searchChip('search', name('search'), this.search()),
      ...choiceChip('profile', name('profiles'), this.profileOptions(), this.profile()),
    ];
  });

  protected readonly sortOptions = computed<readonly SelectOption[]>(() => {
    this.lang();

    return (['created', 'name', 'email', 'state', 'lastLogin'] as const).map(value => ({
      value,
      label: this.transloco.translate<string>(`admin.users.sort.${value}`),
    }));
  });

  protected readonly directionOptions = computed<readonly SelectOption[]>(() => {
    this.lang();

    return (['asc', 'desc'] as const).map(value => ({
      value,
      label: this.transloco.translate<string>(`admin.users.sort.${value}`),
    }));
  });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly destroy = inject(DestroyRef);
  private readonly report = listResultToast();
  private readonly bulkContext = computed(() => ({
    linkedId: this.linked()?.get('id'),
    authorization: this.bulkAuthorization(),
    draft: this.searchDraft(),
    search: this.search(),
    profile: this.profile(),
    view: this.view(),
    sort: this.sort(),
    page: this.page(),
    size: this.pageSize(),
  }));
  protected readonly selection = new AdminListSelection(
    () =>
      this.accounts.current()?.authorization === this.bulkAuthorization() &&
      this.searchDraft().trim() === this.search() &&
      this.canSelect()
        ? {
            context: JSON.stringify(this.bulkContext()),
            rows: this.rows().map(row => ({ id: row.account.id, label: row.name })),
          }
        : undefined,
    () => this.bulkContext(),
    () => this.bulkAuthorization(),
  );
  protected readonly busy = computed(() => this.rowBusy() || this.selection.busy());
  protected readonly matchingKey = computed(
    () => 'admin.users.matching.' + new Intl.PluralRules(this.lang() ?? 'en').select(this.total()),
  );
  protected readonly bulkResult = linkedSignal<AdminListResult | null>(() => {
    this.bulkContext();
    return null;
  });
  protected countKey(count: number): string {
    return (
      'admin.selection.confirmation.' + new Intl.PluralRules(this.lang() ?? 'en').select(count)
    );
  }
  private readonly toolbar = viewChild<ListToolbar<BulkAction>>(ListToolbar);
  protected focusSelection(): void {
    this.toolbar()?.focusSelection();
  }
  protected clearSelection(): void {
    this.selection.clear();
  }
  protected selectAccount(id: string, checked: boolean): void {
    this.selection.select(
      checked
        ? [...this.selection.selectedIds(), id]
        : this.selection.selectedIds().filter(value => value !== id),
    );
  }
  protected selectPage(checked: boolean): void {
    this.selection.select(checked ? this.rows().map(row => row.account.id) : []);
  }
  protected readonly bulkActions = computed((): readonly ListAction<BulkAction>[] => {
    this.lang();
    const state: BulkAction[] =
      this.view() !== 'trash' && this.session.can(USER_ACTIONS.deactivate)
        ? ['reactivate', 'deactivate']
        : [];
    return [...state, ...this.trashActions()].map(action => ({
      id: action,
      label: this.transloco.translate<string>(
        action === 'deactivate' || action === 'reactivate'
          ? 'admin.selection.' + action
          : this.actionLabel(action),
      ),
      ...(action === 'move' || action === 'purge' ? REMOVES : {}),
      ...(action === 'deactivate' ? { kind: 'danger' as const } : {}),
    }));
  });
  protected prepareBulk(action: BulkAction): void {
    if (this.busy() || this.inviting() || this.editOpen() || this.confirmOpen()) return;
    if (
      action === 'deactivate' || action === 'reactivate'
        ? !this.session.can(USER_ACTIONS.deactivate) || this.view() === 'trash'
        : !this.trashActions().includes(action)
    )
      return;
    this.bulkAction.set(action);
    this.selection.prepare(() => true);
  }
  protected async changeSelected(notify = false): Promise<void> {
    const consent = this.selection.pending();
    if (!consent || this.busy()) return;
    this.focusSelection();
    const context = this.bulkContext();
    const action = this.bulkAction();
    const permission =
      action === 'deactivate' || action === 'reactivate'
        ? USER_ACTIONS.deactivate
        : USER_ACTIONS.delete;
    let stopped = false;
    const result = await this.selection.execute(
      consent,
      () => true,
      async (row, current) => {
        if (row.id === this.session.me()?.id) return { outcome: 'skipped', reason: 'ownAccount' };
        if (stopped || this.destroy.destroyed || !this.session.can(permission))
          return { outcome: 'skipped', reason: 'unattempted' };
        const account = this.all().find(account => account.id === row.id);
        if (
          !account ||
          (action === 'deactivate' && account.status === 'deactivated') ||
          (action === 'reactivate' && account?.status !== 'deactivated')
        )
          return 'skipped';
        try {
          const updated = await firstValueFrom(this.call(action, account, true, notify));
          if (current() && !this.destroy.destroyed) {
            if (updated) this.replace(updated);
            else
              this.accounts.update(list =>
                list ? { ...list, items: list.items.filter(item => item.id !== row.id) } : list,
              );
          }
          const changed =
            action === 'purge'
              ? updated === null
              : action === 'restore'
                ? updated !== null && updated.status !== 'trash'
                : action === 'reactivate'
                  ? updated?.status === 'active' || updated?.status === 'pending'
                  : updated?.status === (action === 'move' ? 'trash' : 'deactivated');
          return changed ? 'changed' : 'unknown';
        } catch (error) {
          const failure = toApiError(error);
          if (failure.status === 401 || failure.status === 403) stopped = true;
          return {
            outcome: ['last_admin', 'own_account'].includes(failure.code ?? '')
              ? 'skipped'
              : failure.status >= 400 && failure.status < 500
                ? 'failed'
                : 'unknown',
            reason:
              failure.code === 'last_admin'
                ? 'lastAdmin'
                : failure.code === 'own_account'
                  ? 'ownAccount'
                  : failure.status === 403
                    ? 'forbidden'
                    : failure.status === 409
                      ? 'conflict'
                      : failure.status === 404
                        ? 'missing'
                        : failure.status >= 400 && failure.status < 500
                          ? 'failed'
                          : 'unknown',
          };
        }
      },
    );
    if (result && this.destroy.destroyed) this.report(result, changedLabelOf(action));
    else if (result) {
      if (!stopped && context === this.bulkContext()) this.accounts.reload();
      this.bulkResult.set(result);
      afterNextRender(
        () => {
          if (context === this.bulkContext()) this.toolbar()?.returnToSelection();
        },
        { injector: this.injector },
      );
    }
  }

  constructor() {
    inject(DirectoryQuery).receive(
      () => this.session.me()?.id,
      query => {
        this.profile.set('');
        this.searchDraft.set(query.slice(0, 100));
      },
    );
    effect(() => {
      if (this.routeParams().get('invite') === '1' && this.session.can(USER_ACTIONS.invite)) {
        this.inviting.set(true);
        void this.router.navigate([], {
          queryParams: { invite: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      }
    });
    effect(() => {
      const route = this.listRoute();
      if (route.needsCanonicalization)
        void this.router.navigate([], {
          queryParams: route.queryParams,
          replaceUrl: true,
          preserveFragment: true,
        });
    });
    let previous: string | null = null;
    effect(() => {
      const filters = JSON.stringify([this.search(), this.profile(), this.sort()]);
      if (previous !== null && filters !== previous) untracked(() => this.movePage(1));
      previous = filters;
    });
    effect(() => {
      const result = this.accounts.current();
      if (result?.page === this.page() && result.page > result.pages)
        untracked(() => this.movePage(result.pages));
    });
    effect(() => {
      const confirmation = this.confirmation();
      if (confirmation === null || !this.confirmOpen() || this.busy()) return;
      if (this.lapsed(confirmation)) untracked(() => this.withdraw(confirmation));
    });
    const clock = setInterval(() => {
      this.now.set(Date.now());
      void this.check();
    }, 60_000);

    inject(DestroyRef).onDestroy(() => clearInterval(clock));
  }

  protected readonly problem = computed(() => {
    this.lang();

    return {
      title: this.transloco.translate<string>('admin.users.unavailable.title'),
      detail: this.transloco.translate<string>('admin.users.unavailable.text'),
    };
  });

  private read(params: ReturnType<AdminUsers['query']>): Observable<
    StaffAccountPage & {
      readonly authorization: ReturnType<AdminUsers['bulkAuthorization']>;
      readonly readAt: number;
    }
  > {
    return defer(() => {
      // The start, not the arrival: an answer may be slow, and it only knows what was true when it was asked.
      const readAt = Date.now();
      this.readings += 1;
      return this.api
        .page({
          ...(params.linkedId ? { linkedId: params.linkedId } : {}),
          page: params.page,
          size: params.size,
          sort: params.sort.key,
          direction: params.sort.direction,
          search: params.search,
          ...(params.profile === '' ? {} : { profile: params.profile }),
          ...(params.view === 'all' ? {} : { status: params.view }),
        })
        .pipe(map(result => ({ ...result, authorization: params.authorization, readAt })));
    });
  }

  /**
   * One read when an invitation on screen reaches its time (issue 3014), and none while nothing changes. The list,
   * its filters and the selection stay as they are; a failed read says nothing and is repeated with the next minute.
   */
  private async check(): Promise<void> {
    const shown = this.accounts.current();
    if (
      this.checking ||
      shown === undefined ||
      this.accounts.isLoading() ||
      !shown.items.some(account => outdated(account, shown.readAt, this.now()))
    )
      return;
    this.checking = true;
    try {
      const answering = firstValueFrom(this.read(this.query()));
      const reading = this.readings;
      const answer = await answering;
      // Somebody filtered, changed an account, had the list read again or left meanwhile: that is newer.
      if (!this.destroy.destroyed && reading === this.readings && this.accounts.current() === shown)
        this.accounts.update(() => answer);
    } catch {
      // The rows stay. An expired invitation is expired without the server, and nobody calls a mail stuck unasked.
    } finally {
      this.checking = false;
    }
  }

  private movePage(page: number): void {
    void this.router.navigate([], {
      queryParams: { ...this.listRoute().queryParams, page },
      preserveFragment: true,
    });
  }
  protected resize(size: number): void {
    if (size === this.pageSize()) return;
    const next = changeAdminListSize(
      this.listRoute().queryParams,
      this.pagingNames,
      this.listProfile,
      size,
    );
    if (next === this.listRoute().queryParams) return;
    this.preferences.write(this.session.me()?.id, ADMIN_LIST_IDS.users, this.listProfile, size);
    void this.router.navigate([], { queryParams: next, preserveFragment: true });
  }

  protected sortBy(key: string): void {
    this.sort.update(sort => ({ ...sort, key: key as UserSort['key'] }));
  }

  protected sortOrder(direction: string): void {
    this.sort.update(sort => ({ ...sort, direction: direction === 'desc' ? 'desc' : 'asc' }));
  }

  protected clearFilter(key: string): void {
    if (key === 'search') this.searchDraft.set('');
    else this.profile.set('');
  }

  protected setProfile(value: string): void {
    this.profile.set(ADMIN_PROFILES.find(profile => profile === value) ?? '');
  }

  protected chooseView(index: number): Promise<boolean> {
    const view = USER_VIEWS[index] ?? 'all';
    return this.router.navigate([], {
      queryParams: { ...this.listRoute().queryParams, view: view === 'all' ? null : view, page: 1 },
      preserveFragment: true,
    });
  }

  protected async resetFilters(): Promise<void> {
    await this.chooseView(0);
    this.searchDraft.set('');
    this.profile.set('');
  }

  protected self(account: StaffAccount): boolean {
    return account.id === this.session.me()?.id;
  }

  protected editProfiles(account: StaffAccount): void {
    if (this.selection.busy()) return;
    this.selection.cancel();
    this.editing.set(account);
    this.editOpen.set(true);
  }

  protected confirm(kind: Confirmation['kind'], account: StaffAccount): void {
    if (this.selection.busy()) return;
    this.selection.cancel();
    this.confirmation.set({ kind, account });
    this.refusal.set(null);
    this.confirmOpen.set(true);
  }

  protected reinvite(account: StaffAccount): void {
    if (this.busy()) return;
    void this.run(
      adminMutation(this.api.reinvite(account.id), 'outcome'),
      'admin.users.toast.reinvited',
      account,
    );
  }

  private standing(opened: StaffAccount): Standing {
    return standing(opened, this.accounts.hasValue() ? this.all() : null, this.now());
  }

  /** Whether the open question is about something that is not there any more. */
  private lapsed({ kind, account: opened }: Confirmation): boolean {
    const { account, gone, sameInvitation } = this.standing(opened);
    if (gone || (kind === 'revoke' && !sameInvitation)) return true;

    return kind !== 'move' && kind !== 'restore' && kind !== 'purge' && !offers(kind, account);
  }

  /** Closes a question that has answered itself, and says why (issue 3014). */
  private withdraw({ kind, account: opened }: Confirmation): void {
    const { account, sameInvitation } = this.standing(opened);
    this.focusAfterConfirmation = true;
    this.confirmOpen.set(false);
    this.toast(
      kind === 'revoke' && sameInvitation && accountState(account) === 'expired'
        ? 'admin.users.toast.expired'
        : 'admin.users.toast.changed',
      'warning',
      account,
    );
  }

  /**
   * Runs the confirmed change; a 409 `last_admin` or `own_account` keeps the dialog open with the explanation. An
   * answer that arrives after this confirmation was closed or replaced by another one updates the list but leaves the
   * dialog alone.
   */
  protected async confirmed(notify = false): Promise<void> {
    const confirmation = this.confirmation();

    if (confirmation === null || this.busy()) {
      return;
    }

    // The page looks at the clock once a minute, the question may be answered in between.
    this.now.set(Date.now());
    if (this.lapsed(confirmation)) {
      this.withdraw(confirmation);
      return;
    }

    const { kind, account } = confirmation;
    const outcome = await this.run(
      this.call(kind, account, false, notify),
      kind === 'endSessions'
        ? 'auth.devices.ended'
        : kind === 'deactivate' || kind === 'reactivate' || kind === 'revoke'
          ? `admin.users.toast.${kind === 'deactivate' ? 'deactivated' : kind === 'reactivate' ? 'reactivated' : 'revoked'}`
          : `admin.trash.${kind === 'move' ? 'moved' : kind === 'restore' ? 'restored' : 'purged'}`,
      account,
    );

    if (this.confirmation() !== confirmation || !this.confirmOpen()) {
      if (outcome === 'lastAdmin' || outcome === 'ownAccount') {
        this.toast(`admin.users.${outcome}.title`, 'error');
      }

      return;
    }

    const refused = outcome === 'lastAdmin' || outcome === 'ownAccount';

    this.focusAfterConfirmation = outcome === 'done';
    this.refusal.set(refused ? outcome : null);
    this.confirmOpen.set(refused);
  }

  /** An account came back from the server: it takes its place in the list, a new one goes to the end. */
  protected replace(account: StaffAccount): void {
    this.accounts.update(list => {
      if (!list) return list;
      const items = list.items;

      return {
        ...list,
        items: items.some(item => item.id === account.id)
          ? items.map(item => (item.id === account.id ? account : item))
          : [...items, account],
      };
    });
  }

  protected invited(account: StaffAccount): void {
    this.replace(account);
    this.accounts.reload();
    this.toast('admin.users.toast.invited', 'success', account);
  }

  protected accountChanged(account: StaffAccount, done: 'profiles' | 'reinvited'): void {
    this.replace(account);
    this.accounts.reload();
    this.toast('admin.users.toast.' + done, 'success', account);
  }

  /** Nobody knows whether the change was saved: the list is read again and shows how the account is. */
  protected unknownOutcome(account: StaffAccount): void {
    this.toasts.show(
      accountName(account) +
        ': ' +
        this.transloco.translate<string>('admin.selection.reason.unknown'),
      { kind: 'warning' },
    );
    this.accounts.reload();
  }

  protected stale(): void {
    // Nothing is reloaded for a person who has left the list.
    if (this.destroy.destroyed) return this.toast('admin.users.toast.failed', 'error');
    this.toast('admin.users.toast.changed', 'warning');
    this.accounts.reload();
  }

  protected actionLabel(kind: AccountAction): string {
    return kind === 'endSessions'
      ? 'admin.devices.endAll'
      : kind === 'deactivate' || kind === 'reactivate' || kind === 'revoke'
        ? `admin.users.action.${kind}`
        : trashActionText(kind);
  }

  protected restoreListFocus(): void {
    if (!this.focusAfterConfirmation) return;
    this.focusAfterConfirmation = false;
    this.host.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }

  protected confirmHeading(pending: Confirmation): string {
    return this.transloco.translate(
      pending.kind === 'endSessions'
        ? 'admin.devices.endAllFor'
        : pending.kind === 'deactivate' ||
            pending.kind === 'reactivate' ||
            pending.kind === 'revoke'
          ? `admin.users.${pending.kind}.title`
          : `admin.trash.confirm${pending.kind === 'move' ? 'Move' : pending.kind === 'restore' ? 'Restore' : 'Purge'}Title`,
      { name: accountName(pending.account), title: accountName(pending.account) },
    );
  }

  protected confirmText(kind: AccountAction): string {
    return kind === 'endSessions'
      ? 'admin.devices.endAllHint'
      : kind === 'move'
        ? 'admin.users.trash.moveHint'
        : kind === 'restore'
          ? 'admin.users.trash.restoreHint'
          : kind === 'purge'
            ? 'admin.users.delete.text'
            : `admin.users.${kind}.text`;
  }

  private call(
    kind: AccountAction,
    account: StaffAccount,
    handleForbidden = false,
    notify = false,
  ): Observable<StaffAccount | null> {
    const options = { handleForbidden };
    switch (kind) {
      case 'endSessions':
        return adminMutation(this.api.endSessions(account.id), 'outcome');
      case 'reactivate':
        return adminMutation(this.api.reactivate(account.id, options, notify), 'outcome');
      case 'deactivate':
        return adminMutation(this.api.deactivate(account.id, options), 'outcome');
      case 'revoke':
        return adminMutation(this.api.revokeInvitation(account.id), 'outcome');
      case 'move':
        return adminMutation(this.api.trash(account.id, options), 'outcome');
      case 'restore':
        return adminMutation(this.api.restore(account.id, options), 'outcome');
      case 'purge':
        return adminMutation(this.api.remove(account.id, options), 'outcome').pipe(map(() => null));
    }
  }

  private async run(
    call: Observable<StaffAccount | null>,
    success: string,
    target: StaffAccount,
  ): Promise<'done' | Refusal | 'refused'> {
    if (this.busy()) return 'refused';
    this.selection.cancel();
    this.rowBusy.set(true);

    try {
      const account = await firstValueFrom(call);

      if (account === null) {
        this.accounts.update(list =>
          list ? { ...list, items: list.items.filter(item => item.id !== target.id) } : list,
        );
      } else {
        this.replace(account);
      }

      this.accounts.reload();
      this.toast(success, 'success', target);

      return 'done';
    } catch (error: unknown) {
      const { status, code } = toApiError(error);

      if (code === 'last_admin') {
        return 'lastAdmin';
      }

      if (code === 'own_account') {
        return 'ownAccount';
      }

      if (status === 404 || status === 409 || status === 422) {
        this.stale();
      } else if (outcomeUnknown(error)) {
        this.unknownOutcome(target);
      } else if (status !== 401 && status !== 403) {
        this.toast('admin.users.toast.failed', 'error');
      }

      return 'refused';
    } finally {
      this.rowBusy.set(false);
    }
  }

  private toast(key: string, kind: 'success' | 'warning' | 'error', account?: StaffAccount): void {
    const name = account === undefined ? '' : accountName(account);

    this.toasts.show(this.transloco.translate<string>(key, { name, title: name }), {
      kind,
      snackbar: kind === 'success',
    });
  }
}
