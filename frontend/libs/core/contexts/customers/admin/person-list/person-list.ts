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
  CUSTOMER_KINDS,
  PERSON_VIEWS,
  PeopleApi,
  type PersonAction,
  type PersonCustomer,
  type PersonRevision,
} from '@basic/contexts/customers/api';
import { type AdminListResult, AdminListSelection } from '@basic/features/admin-layout';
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
import { CustomerLanguages } from '../customer-languages';
import { focusCustomerList } from '../customer-list-focus';
import { CustomerModelState } from '../customer-model';
import { CustomerModuleNotice } from '../customer-module-notice/customer-module-notice';
import { CustomerSearch } from '../customer-search';
import { PersonCreateDialog } from '../person-create/person-create';
import {
  accountHolder,
  CUSTOMER_KIND_LABELS,
  directoryId,
  PERSON_ACTIONS,
  PERSON_TONES,
  type PersonOffer,
  personActionDisabled,
  personActionLabel,
  personActions,
  personColumns,
  personInvitation,
  personName,
  personRows,
  personSortOptions,
  personState,
  personStateLabel,
} from '../person-data';
import { PersonInvite } from '../person-invite/person-invite';
import { personListState } from '../person-list-state';
import { PersonOperations } from '../person-operations/person-operations';

const TAB_LABELS: Readonly<Record<(typeof PERSON_VIEWS)[number], string>> = {
  all: 'admin.people.view.all',
  guest: 'admin.people.view.guest',
  account: 'admin.people.view.account',
  trash: 'admin.trash.label',
};

/** The customers of the person model (plan 31): people with or without a sign-in, in the list frame of today. */
@Component({
  selector: 'bx-person-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminPageActions,
    ActionBar,
    Alert,
    Badge,
    Button,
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
    PersonCreateDialog,
    PersonInvite,
    PersonOperations,
    CustomerModuleNotice,
    TranslocoPipe,
    RouterLink,
    NgTemplateOutlet,
  ],
  templateUrl: './person-list.html',
  styleUrl: './person-list.scss',
})
export class PersonList {
  private readonly form = viewChild(PersonCreateDialog);
  public canLeave(): boolean | Promise<boolean> {
    return this.form()?.canLeave() ?? true;
  }
  protected readonly holder = accountHolder;
  protected readonly actionLabel = personActionLabel;
  protected readonly session = inject(AdminSession);
  protected readonly customerModel = inject(CustomerModelState);
  protected readonly modules = inject(ModuleState);
  protected readonly search = inject(CustomerSearch).value;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(PeopleApi);
  private readonly siteApi = inject(SiteApi);
  private readonly text = inject(TranslocoService);
  private readonly lang = toSignal(this.text.langChanges$);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly state = computed(() =>
    personListState(this.params(), this.customerModel.accounts()),
  );
  protected readonly detailParams = computed(() =>
    this.customerModel.accounts()
      ? this.state().params
      : { ...this.state().params, owner: 'record' },
  );
  private readonly debounced = toSignal(toObservable(this.search).pipe(debounceTime(300)), {
    initialValue: this.search(),
  });
  private readonly authorization = computed(() =>
    JSON.stringify([this.session.generation(), this.session.me()?.permissions]),
  );
  private readonly context = computed(() =>
    JSON.stringify([this.state(), this.search(), this.authorization()]),
  );
  /** The customer area is on: only then somebody can be invited, and an account be shut or opened. */
  protected readonly area = computed(
    () =>
      this.customerModel.accounts() &&
      this.modules.active('customers') &&
      this.modules.active('customer_account'),
  );
  private readonly site = rxResource({ stream: () => this.siteApi.get() });
  /** The setting of the site is `off`: the server refuses every invitation. */
  protected readonly closed = computed(
    () => this.site.hasValue() && this.site.value().account?.registration === 'off',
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
  protected readonly people = computed(() => (this.page.hasValue() ? this.page.value().items : []));
  protected readonly selection = new AdminListSelection(
    () =>
      this.ready()
        ? {
            context: this.context(),
            rows: this.people().map(person => ({
              id: directoryId(person),
              label: personName(person),
            })),
          }
        : undefined,
    () => this.context(),
    () => this.authorization(),
  );
  protected readonly ready = computed(
    () => this.page.current() !== undefined && this.debounced() === this.search(),
  );
  protected readonly tones = PERSON_TONES;
  protected readonly name = personName;
  protected readonly stateOf = personState;
  protected readonly stateLabel = personStateLabel;
  protected readonly invitation = personInvitation;
  protected readonly creating = signal(false);
  protected readonly invites = signal(false);
  protected readonly invitee = signal<PersonCustomer | null>(null);
  protected readonly inviting = signal(false);
  /** The list the invitation was asked for in. */
  private asked = '';
  protected readonly operation = signal<{
    context: string;
    action: PersonAction;
    people: readonly PersonCustomer[];
    bulk: boolean;
  } | null>(null);
  protected readonly changedLabel = computed(() => changedLabelOf(this.operation()?.action ?? ''));
  protected readonly confirming = signal(false);
  private readonly toolbar = viewChild<ListToolbar<PersonAction>>(ListToolbar);
  private readonly focusPending = signal(false);
  /** The customer an action was about, then the next one: whoever is still in the list gets the focus. */
  private nextFocus: readonly string[] = [];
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
    personRows(
      this.people(),
      key => this.t(key),
      locale => this.language.name(locale),
    ),
  );
  protected readonly columns = computed(() =>
    personColumns(key => this.t(key)).filter(
      column => this.customerModel.accounts() || column.key !== 'status',
    ),
  );
  protected readonly tabs = computed(() =>
    PERSON_VIEWS.filter(
      view => this.customerModel.accounts() || view === 'all' || view === 'trash',
    ).map(view => ({
      view,
      label:
        this.t(TAB_LABELS[view]) +
        (this.page.hasValue() ? ` (${this.page.value().counts[view]})` : ''),
    })),
  );
  protected readonly viewIndex = computed(() =>
    this.tabs().findIndex(tab => tab.view === this.state().view),
  );
  private readonly language = new CustomerLanguages();
  protected readonly languages = computed<readonly SelectOption[]>(() => [
    { value: '', label: this.t('admin.customers.allLanguages') },
    ...this.language.options(),
  ]);
  protected readonly kinds = computed<readonly SelectOption[]>(() => [
    { value: '', label: this.t('admin.people.kind.all') },
    ...CUSTOMER_KINDS.map(value => ({ value, label: this.t(CUSTOMER_KIND_LABELS[value]) })),
  ]);
  protected readonly activeFilters = computed<readonly ActiveFilter[]>(() => [
    ...searchChip('search', this.t('admin.people.search'), this.search().trim()),
    ...choiceChip('kind', this.t('admin.people.kind.label'), this.kinds(), this.state().query.kind),
    ...choiceChip(
      'locale',
      this.t('admin.users.field.locale'),
      this.languages(),
      this.state().query.locale,
    ),
  ]);
  /** A search or a language is a filter; the tab is where the reader stands. */
  protected readonly filtered = computed(() => this.activeFilters().length > 0);
  /** An empty list says why it is empty: nothing matches the filters, or the tab holds nobody. */
  protected readonly emptyHeading = computed(() => {
    if (this.filtered()) return 'admin.customers.noMatch';
    const view = this.state().view;
    if (view === 'trash') return 'admin.trash.empty';
    return view === 'all' ? 'admin.customers.empty' : 'admin.people.emptyView.' + view;
  });
  /** A new customer has no account, so only the tabs that would show them offer to add one. */
  protected readonly addable = computed(
    () => this.session.can('customers.write') && ['all', 'guest'].includes(this.state().view),
  );
  protected readonly sorts = computed(() =>
    personSortOptions(key => this.t(key)).filter(
      option => this.customerModel.accounts() || option.value !== 'lastLogin',
    ),
  );
  protected readonly directions = computed(() => personSortOptions(key => this.t(key), true));
  protected readonly sort = computed<TableSort>(() => ({
    // The column of the name is called `customer`; the table marks the sorted column by its key.
    key: this.state().query.sort === 'name' ? 'customer' : (this.state().query.sort ?? 'created'),
    direction: this.state().query.direction === 'desc' ? 'descending' : 'ascending',
  }));
  protected readonly problem = computed(() => ({
    title: this.t('admin.customers.loadTitle'),
    detail: this.t('admin.customers.loadText'),
  }));
  private readonly selected = computed(() =>
    this.people().filter(row => this.selection.selectedIds().includes(directoryId(row))),
  );
  protected readonly bulkActions = computed<readonly PersonAction[]>(() =>
    (this.state().view === 'trash'
      ? (['restore', 'delete'] as const)
      : this.area() && this.state().view !== 'guest'
        ? (['deactivate', 'reactivate', 'trash'] as const)
        : (['trash'] as const)
    ).filter(
      action =>
        this.session.can(PERSON_ACTIONS[action]) &&
        (action === 'reactivate' ||
          action === 'deactivate' ||
          this.selected().every(row => !row.actions || row.actions.includes(action))),
    ),
  );
  protected readonly bulkChoices = computed(() =>
    this.bulkActions().map(
      (action): ListAction<PersonAction> => ({
        id: action,
        label: this.t(personActionLabel(action)),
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
    let added = this.customerModel.takeFocus();
    afterRenderEffect(() => {
      if (added && this.ready() && !this.page.isLoading()) {
        focusCustomerList(
          this.host,
          this.people().some(item => directoryId(item) === added) ? added : null,
        );
        added = undefined;
      }
      if (this.focusPending() && this.ready() && !this.page.isLoading() && !this.confirming()) {
        this.focusPending.set(false);
        if (this.result()) this.toolbar()?.focusSelection();
        else {
          const shown = new Set(this.people().map(directoryId));
          focusCustomerList(this.host, this.nextFocus.find(id => shown.has(id)) ?? null);
        }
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
        this.inviting.set(false);
        this.focusPending.set(false);
      });
    });
    effect(() => {
      const page = this.page.current();
      // A page behind the last one, for example after its only row moved to the trash, shows the last page.
      const last = page ? Math.max(1, page.pages) : 1;
      if (page && this.state().query.page > last) untracked(() => this.navigate({ page: last }));
    });
  }
  protected t(key: string): string {
    this.lang();
    return this.text.translate(key);
  }
  protected second(customer: PersonCustomer): string {
    if (customer.kind !== 'company') return '';
    const person = customer.mainPerson;
    return (
      customer.matchedPerson ?? [person?.firstName, person?.lastName].filter(Boolean).join(' ')
    );
  }
  protected person(row: TableRow): PersonCustomer {
    const person = this.people().find(person => directoryId(person) === row['id']);
    if (!person) throw new Error('The rendered customer row is missing.');
    return person;
  }
  protected actions(person: PersonCustomer): readonly PersonOffer[] {
    if (person.owner === 'legacy') {
      if (!this.session.can('customers.delete')) return [];
      const choices: PersonAction[] = person.status === 'trash' ? ['restore', 'delete'] : ['trash'];
      return choices.filter(action => !person.actions || person.actions.includes(action));
    }
    return personActions(person, this.area(), this.customerModel.pages()).filter(
      action =>
        this.session.can(PERSON_ACTIONS[action]) &&
        (action === 'account' ||
          PERSON_ACTIONS[action] !== 'customers.delete' ||
          !person.actions ||
          person.actions.includes(action)) &&
        !(action === 'account' && this.closed()),
    );
  }
  protected disabled(action: PersonOffer): boolean {
    return personActionDisabled(action, this.modules.active('customers'));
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
  /** The button that opened the dialog is gone once the empty list has a row, so the focus goes to the new entry. */
  protected created(person: PersonRevision & { readonly invited?: boolean }): void {
    if (person.invited || person.customerNumber) {
      this.customerModel.focusOnReturn(person.id);
      void this.router.navigate(['/customers', person.id], { queryParams: this.detailParams() });
      return;
    }
    if (this.people().length === 0) {
      this.nextFocus = [person.id];
      this.focusPending.set(true);
    }
    this.page.reload();
  }
  protected clearFilter(key: string): void {
    if (key === 'search') this.search.set('');
    else this.filter({ [key]: '' });
  }
  protected clearFilters(): void {
    this.search.set('');
    this.filter({ kind: '', locale: '', view: 'all' });
  }
  protected create(invite: boolean): void {
    this.invites.set(invite);
    this.creating.set(true);
  }
  protected offer(action: PersonOffer, person: PersonCustomer): void {
    if (action !== 'account') {
      this.confirm(action, person);
      return;
    }
    this.operation.set(null);
    this.asked = this.context();
    this.invitee.set(person);
    this.inviting.set(true);
  }
  protected invited(): void {
    this.page.reload();
    // Somebody who went on to another list keeps the focus where it is.
    if (this.asked !== this.context()) return;
    this.nextFocus = [this.invitee()?.id ?? ''];
    this.focusPending.set(true);
  }
  protected confirm(action: PersonAction, person?: PersonCustomer): void {
    const ids = this.selection.selectedIds();
    const people = person
      ? [person]
      : this.people().filter(person => ids.includes(directoryId(person)));
    if (!this.ready() || people.length === 0) return;
    if (!person && !this.bulkActions().includes(action)) return;
    const index = this.people().findIndex(row => row === person);
    const next = this.people()[index + 1];
    this.nextFocus = [
      ...(person ? [directoryId(person)] : []),
      ...(next ? [directoryId(next)] : []),
    ];
    this.operation.set({ action, people, bulk: person === undefined, context: this.context() });
    this.confirming.set(true);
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
    this.nextFocus = this.operation()?.people.map(directoryId) ?? [];
    this.changed(null);
  }
}
