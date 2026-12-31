import { NgTemplateOutlet } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ModuleState, SiteApi } from '@basic/api';
import {
  ActionBar,
  Alert,
  Badge,
  Button,
  Chip,
  EmptyState,
  ErrorState,
  FormatDate,
  FormFieldWrapper,
  MenuButton,
  Pagination,
  SearchField,
  Select,
  type SelectOption,
  Tab,
  Table,
  type TableRow,
  type TableSort,
  Tabs,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type CustomerAccount,
  type CustomerAction,
  CustomersApi,
} from '@basic/contexts/customers/api';
import {
  type AdminListResult,
  AdminListSelection,
  PersonWatch,
} from '@basic/features/admin-layout';
import { changedLabelOf } from '@basic/features/admin-layout/admin-list-result.pipe';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { debounceTime } from 'rxjs';

import { DirectoryQuery } from '../../../../features/admin-layout/command-palette/directory-query';
import { listResource } from '../../../../features/admin-layout/list-resource';
import { ListRows } from '../../../../features/admin-layout/list-rows/list-rows';
import {
  type ActiveFilter,
  ActiveFilters,
} from '../../../../features/admin-layout/list-toolbar/active-filters/active-filters';
import {
  choiceChip,
  searchChip,
} from '../../../../features/admin-layout/list-toolbar/active-filters/filter-chips';
import { ListFilters } from '../../../../features/admin-layout/list-toolbar/list-filters/list-filters';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '../../../../features/admin-layout/list-toolbar/list-toolbar';
import {
  alsoStaff,
  CUSTOMER_ACTIONS,
  CUSTOMER_TONES,
  CUSTOMER_VIEWS,
  customerActionDisabled,
  customerActionLabel,
  customerActions,
  customerColumns,
  customerName,
  customerRows,
  customerSortOptions,
} from '../customer-data';
import { CustomerInviteDialog } from '../customer-invite/customer-invite';
import { CustomerLanguages } from '../customer-languages';
import { focusCustomerList } from '../customer-list-focus';
import { customerListState } from '../customer-list-state';
import { CustomerModuleNotice } from '../customer-module-notice/customer-module-notice';
import { CustomerOperations } from '../customer-operations/customer-operations';
import { CustomerSearch } from '../customer-search';

@Component({
  selector: 'bx-customer-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminPageActions,
    ActionBar,
    Alert,
    Badge,
    Button,
    Chip,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    FormatDate,
    MenuButton,
    Pagination,
    SearchField,
    Select,
    Tab,
    Table,
    Tabs,
    ActiveFilters,
    ListFilters,
    ListRows,
    ListToolbar,
    CustomerInviteDialog,
    CustomerOperations,
    CustomerModuleNotice,
    TranslocoPipe,
    RouterLink,
    NgTemplateOutlet,
  ],
  templateUrl: './customer-list.html',
  styleUrl: './customer-list.scss',
})
export class CustomerList {
  private readonly form = viewChild(CustomerInviteDialog);
  public canLeave(): boolean | Promise<boolean> {
    return this.form()?.canLeave() ?? true;
  }
  protected readonly actionLabel = customerActionLabel;
  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  protected readonly search = inject(CustomerSearch).value;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(CustomersApi);
  private readonly siteApi = inject(SiteApi);
  private readonly text = inject(TranslocoService);
  private readonly lang = toSignal(this.text.langChanges$);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly state = computed(() => customerListState(this.params()));
  private readonly debounced = toSignal(toObservable(this.search).pipe(debounceTime(300)), {
    initialValue: this.search(),
  });
  private readonly authorization = computed(() =>
    JSON.stringify([this.session.generation(), this.session.me()?.permissions]),
  );
  private readonly context = computed(() =>
    JSON.stringify([this.state(), this.search(), this.authorization()]),
  );
  protected readonly site = rxResource({ stream: () => this.siteApi.get() });
  protected readonly invitationsAllowed = computed(
    () =>
      this.modules.active('customers') &&
      this.site.hasValue() &&
      this.site.value().account?.registration !== 'off',
  );
  protected readonly page = listResource(
    {
      params: () =>
        this.session.can('customers.read')
          ? { ...this.state().query, search: this.debounced(), authorization: this.authorization() }
          : undefined,
      stream: ({ params }) => this.api.page(params),
    },
    { entries: answer => answer.items.length },
  );
  protected readonly accounts = computed(() =>
    this.page.hasValue() ? this.page.value().items : [],
  );
  protected readonly selection = new AdminListSelection(
    () =>
      this.ready()
        ? {
            context: this.context(),
            rows: this.accounts().map(account => ({
              id: account.id,
              label: customerName(account),
            })),
          }
        : undefined,
    () => this.context(),
    () => this.authorization(),
  );
  protected readonly ready = computed(
    () => this.page.current() !== undefined && this.debounced() === this.search(),
  );
  protected readonly tones = CUSTOMER_TONES;
  protected readonly name = customerName;
  protected readonly staff = alsoStaff;
  protected readonly inviting = signal(false);
  protected readonly operation = signal<{
    context: string;
    action: CustomerAction;
    accounts: readonly CustomerAccount[];
    bulk: boolean;
  } | null>(null);
  protected readonly changedLabel = computed(() => changedLabelOf(this.operation()?.action ?? ''));
  protected readonly confirming = signal(false);
  private readonly toolbar = viewChild<ListToolbar<CustomerAction>>(ListToolbar);
  private readonly focusPending = signal(false);
  private readonly person = new PersonWatch();
  private nextFocus: string | null = null;
  protected readonly result = signal<AdminListResult | null>(null);
  protected readonly sizes = [20, 25, 50, 100];
  protected readonly matching = computed(() => {
    this.lang();
    const total = this.page.hasValue() ? this.page.value().total : 0;
    return (
      'admin.customers.matching.' + new Intl.PluralRules(this.text.getActiveLang()).select(total)
    );
  });
  protected readonly rows = computed(() =>
    customerRows(
      this.accounts(),
      key => this.t(key),
      locale => this.language.name(locale),
    ),
  );
  protected readonly columns = computed(() => customerColumns(key => this.t(key)));
  protected readonly tabs = computed(() =>
    CUSTOMER_VIEWS.map(view => ({
      view,
      label:
        this.t(
          view === 'trash'
            ? 'admin.trash.label'
            : view === 'pending'
              ? 'admin.users.state.pending'
              : 'admin.users.view.' + view,
        ) + (this.page.hasValue() ? ` (${this.page.value().counts[view]})` : ''),
    })),
  );
  protected readonly viewIndex = computed(() => CUSTOMER_VIEWS.indexOf(this.state().view));
  private readonly language = new CustomerLanguages();
  protected readonly languages = computed<readonly SelectOption[]>(() => [
    { value: '', label: this.t('admin.customers.allLanguages') },
    ...this.language.options(),
  ]);
  protected readonly activeFilters = computed<readonly ActiveFilter[]>(() => [
    ...searchChip('search', this.t('admin.customers.search'), this.search().trim()),
    ...choiceChip(
      'locale',
      this.t('admin.users.field.locale'),
      this.languages(),
      this.state().query.locale,
    ),
  ]);
  protected readonly sorts = computed(() => customerSortOptions(key => this.t(key)));
  protected readonly directions = computed(() => customerSortOptions(key => this.t(key), true));
  protected readonly sort = computed<TableSort>(() => ({
    key: this.state().query.sort ?? 'created',
    direction: this.state().query.direction === 'desc' ? 'descending' : 'ascending',
  }));
  protected readonly problem = computed(() => ({
    title: this.t('admin.customers.loadTitle'),
    detail: this.t('admin.customers.loadText'),
  }));
  protected readonly bulkActions = computed<readonly CustomerAction[]>(() =>
    (this.state().view === 'trash'
      ? (['restore', 'delete'] as const)
      : this.state().view === 'deactivated'
        ? (['deactivate', 'reactivate', 'trash'] as const)
        : (['deactivate', 'trash'] as const)
    ).filter(action => this.session.can(CUSTOMER_ACTIONS[action])),
  );
  protected readonly bulkChoices = computed(() =>
    this.bulkActions().map(
      (action): ListAction<CustomerAction> => ({
        id: action,
        label: this.t(customerActionLabel(action)),
        disabled: this.disabled(action),
        ...(action === 'trash' || action === 'delete' ? REMOVES : {}),
        ...(this.disabled(action) ? { describedBy: 'customer-module-off' } : {}),
      }),
    ),
  );

  constructor() {
    inject(DirectoryQuery).receive(
      () => this.session.me()?.id,
      query => this.search.set(query),
    );
    afterRenderEffect(() => {
      if (this.focusPending() && this.ready() && !this.page.isLoading() && !this.confirming()) {
        this.focusPending.set(false);
        if (this.person.goneOn()) return;
        if (this.result()) this.toolbar()?.focusSelection();
        else focusCustomerList(this.host, this.nextFocus);
      }
    });
    let previous = this.search();
    effect(() => {
      const search = this.search();
      if (search !== previous) untracked(() => this.filter({}));
      previous = search;
    });
    effect(() => {
      this.context();
      untracked(() => {
        this.result.set(null);
        this.confirming.set(false);
        this.focusPending.set(false);
      });
    });
    effect(() => {
      const page = this.page.current();
      if (page && page.page < this.state().query.page)
        untracked(() => this.navigate({ page: page.page }));
    });
  }
  protected t(key: string): string {
    this.lang();
    return this.text.translate(key);
  }
  protected account(row: TableRow): CustomerAccount {
    const account = this.accounts().find(account => account.id === row['id']);
    if (!account) throw new Error('The rendered customer row is missing.');
    return account;
  }
  protected actions(account: CustomerAccount): readonly CustomerAction[] {
    return customerActions(account).filter(action => this.session.can(CUSTOMER_ACTIONS[action]));
  }
  protected disabled(action: CustomerAction): boolean {
    return customerActionDisabled(action, this.modules.active('customers'));
  }
  protected filter(params: Record<string, unknown>): void {
    this.navigate({ ...params, page: 1 });
  }
  protected navigate(params: Record<string, unknown>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { ...this.state().params, ...params },
    });
  }
  protected changeSort(sort: TableSort): void {
    this.filter({
      sort: sort.key === 'customer' ? 'name' : sort.key,
      direction: sort.direction === 'descending' ? 'desc' : 'asc',
    });
  }
  protected clearFilter(key: string): void {
    if (key === 'search') this.search.set('');
    else this.filter({ [key]: '' });
  }
  protected clearFilters(): void {
    this.search.set('');
    this.filter({ locale: '', view: 'all' });
  }
  protected confirm(action: CustomerAction, account?: CustomerAccount): void {
    const ids = this.selection.selectedIds();
    const accounts = account
      ? [account]
      : this.accounts().filter(account => ids.includes(account.id));
    if (!this.ready() || accounts.length === 0) return;
    const index = this.accounts().findIndex(row => row.id === account?.id);
    this.nextFocus = this.accounts()[index + 1]?.id ?? null;
    this.operation.set({ action, accounts, bulk: account === undefined, context: this.context() });
    this.confirming.set(true);
  }
  /** Escape closes the dialog also while the request still runs. Another dialog goes on with the watch of the first. */
  protected confirmationClosed(): void {
    this.confirming.set(false);
    if (!this.focusPending()) this.person.start();
  }
  protected changed(result: AdminListResult | null): void {
    if (this.operation()?.context !== this.context()) {
      this.page.reload();
      return;
    }
    this.result.set(result);
    this.selection.clear();
    this.page.reload();
    this.focusPending.set(true);
  }
  protected reload(): void {
    this.nextFocus = this.operation()?.accounts[0]?.id ?? null;
    this.changed(null);
  }
}
