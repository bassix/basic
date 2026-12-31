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
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ModuleState } from '@basic/api';
import {
  ActionBar,
  Button,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  injectLocale,
  MenuButton,
  Pagination,
  SearchField,
  Select,
  type SelectOption,
  Tab,
  Table,
  type TableColumn,
  type TableEntryRow,
  type TableRow,
  type TableSort,
  Tabs,
  TIMEZONE_READER,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  REGISTRATION_VIEWS,
  type Registration,
  type RegistrationAction,
  RegistrationsApi,
  type RegistrationView,
} from '@basic/contexts/customers/api';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { formatTimestamp } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { debounceTime, map } from 'rxjs';

import { listResource } from '../../../../features/admin-layout/list-resource';
import { ListRows } from '../../../../features/admin-layout/list-rows/list-rows';
import { ActiveFilters } from '../../../../features/admin-layout/list-toolbar/active-filters/active-filters';
import { searchChip } from '../../../../features/admin-layout/list-toolbar/active-filters/filter-chips';
import { ListFilters } from '../../../../features/admin-layout/list-toolbar/list-filters/list-filters';
import { customerActionLabel } from '../customer-data';
import { CustomerModuleNotice } from '../customer-module-notice/customer-module-notice';
import {
  REGISTRATION_PERMISSION,
  REGISTRATION_SIZES,
  REGISTRATION_TONES,
  registrationActionDisabled,
  registrationActions,
  registrationListState,
  registrationName,
  registrationViewLabel,
} from '../registration-data';
import { RegistrationOperations } from '../registration-operations/registration-operations';

/** Who registered on the website and has not confirmed the mailbox yet (plan 31, sections 6.3 and 8.1). */
@Component({
  selector: 'bx-registration-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ActionBar,
    ActiveFilters,
    AdminPageActions,
    Button,
    CustomerModuleNotice,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    ListFilters,
    ListRows,
    MenuButton,
    NgTemplateOutlet,
    Pagination,
    RegistrationOperations,
    RouterLink,
    SearchField,
    Select,
    Tab,
    Table,
    Tabs,
    TranslocoPipe,
  ],
  templateUrl: './registration-list.html',
  styleUrl: './registration-list.scss',
})
export class RegistrationList {
  protected readonly actionLabel = customerActionLabel;
  protected readonly sizes = REGISTRATION_SIZES;
  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  protected readonly search = signal('');
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(RegistrationsApi);
  private readonly text = inject(TranslocoService);
  private readonly locale = injectLocale();
  private readonly timezone = inject(TIMEZONE_READER);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly state = computed(() => registrationListState(this.params()));
  private readonly debounced = toSignal(toObservable(this.search).pipe(debounceTime(300)), {
    initialValue: this.search(),
  });
  protected readonly page = listResource(
    {
      params: () =>
        this.session.can('customers.read')
          ? { ...this.state().query, search: this.debounced() }
          : undefined,
      // The end of a link is judged at the moment its list arrived.
      stream: ({ params }) =>
        this.api.page(params).pipe(map(page => ({ ...page, loadedAt: Date.now() }))),
    },
    { entries: answer => answer.items.length },
  );
  protected readonly registrations = computed(() =>
    this.page.hasValue() ? this.page.value().items : [],
  );
  protected readonly ready = computed(
    () => this.page.current() !== undefined && this.debounced() === this.search(),
  );
  protected readonly operation = signal<{
    readonly action: RegistrationAction;
    readonly registration: Registration;
  } | null>(null);
  protected readonly confirming = signal(false);
  /** The entry whose menu gets the focus once fresh rows are there; `null` in it stands for the page heading. */
  private readonly focusPending = signal<{ readonly id: string | null } | null>(null);
  private readonly erasable = computed(() => this.session.can(REGISTRATION_PERMISSION));
  protected readonly area = computed(() => this.modules.active('customer_account'));

  protected readonly tabs = computed(() =>
    REGISTRATION_VIEWS.map(view => ({
      view,
      label:
        this.t(registrationViewLabel(view)) +
        (this.page.hasValue() ? ` (${this.page.value().counts[view]})` : ''),
    })),
  );
  protected readonly viewIndex = computed(() => REGISTRATION_VIEWS.indexOf(this.state().view));
  protected readonly activeFilters = computed(() =>
    searchChip('search', this.t('admin.customers.search'), this.search().trim()),
  );
  protected readonly sorts = computed<readonly SelectOption[]>(() => [
    { value: 'created', label: this.t('admin.registrations.since') },
    { value: 'email', label: this.t('admin.users.sort.email') },
  ]);
  protected readonly directions = computed<readonly SelectOption[]>(() =>
    ['asc', 'desc'].map(value => ({ value, label: this.t('admin.users.sort.' + value) })),
  );
  protected readonly sort = computed<TableSort>(() => ({
    // The table marks the sorted column by its key, and the date column is called after what it shows.
    key: this.state().query.sort === 'email' ? 'email' : 'pendingSince',
    direction: this.state().query.direction === 'asc' ? 'ascending' : 'descending',
  }));
  protected readonly matching = computed(
    () =>
      'admin.registrations.matching.' +
      new Intl.PluralRules(this.locale()).select(
        this.page.hasValue() ? this.page.value().total : 0,
      ),
  );
  protected readonly problem = computed(() => ({
    title: this.t('admin.registrations.loadTitle'),
    detail: this.t('admin.customers.loadText'),
  }));
  protected readonly empty = computed<{ readonly heading: string; readonly text?: string }>(() => {
    if (this.search().trim() !== '') return { heading: 'admin.registrations.noMatch' };
    const texts: Readonly<Record<RegistrationView, { heading: string; text?: string }>> = {
      all: { heading: 'admin.registrations.empty.all', text: 'admin.registrations.empty.allText' },
      pending: { heading: 'admin.registrations.empty.pending' },
      expired: {
        heading: 'admin.registrations.empty.expired',
        text: 'admin.registrations.empty.expiredText',
      },
      trash: { heading: 'admin.trash.empty' },
    };
    return texts[this.state().view];
  });
  protected readonly columns = computed<readonly TableColumn[]>(() => [
    {
      key: 'email',
      label: this.t('admin.users.field.email'),
      width: 'name',
      detailKey: 'name',
      sortable: true,
    },
    { key: 'status', label: this.t('admin.users.sort.state'), type: 'badge', toneKey: 'tone' },
    { key: 'locale', label: this.t('admin.users.field.locale') },
    {
      key: 'pendingSince',
      label: this.t('admin.registrations.since'),
      type: 'date',
      sortable: true,
    },
    { key: 'link', label: this.t('admin.registrations.link') },
    {
      key: 'actions',
      label: this.t('admin.customers.actions'),
      type: 'action',
      width: 'menu',
      cardHeading: true,
    },
  ]);
  protected readonly rows = computed<readonly TableEntryRow[]>(() => {
    const languages = new Intl.DisplayNames([this.locale()], { type: 'language' });
    return this.registrations().map(one => ({
      selectionId: one.id,
      id: one.id,
      email: one.email,
      name: registrationName(one),
      status: this.t(registrationViewLabel(one.status)),
      tone: REGISTRATION_TONES[one.status],
      locale: languages.of(one.locale) ?? one.locale,
      pendingSince: one.pendingSince,
      link: this.link(one),
      actions: '',
    }));
  });

  constructor() {
    afterRenderEffect(() => {
      const target = this.focusPending();
      if (!target || !this.ready() || this.page.isLoading() || this.confirming()) return;
      this.focusPending.set(null);
      this.focusEntry(target.id);
    });
    let previous = this.search();
    effect(() => {
      const search = this.search();
      if (search !== previous) untracked(() => this.filter({}));
      previous = search;
    });
    effect(() => {
      const page = this.page.current();
      // The last row of the last page has left the view: show the page that is the last one now.
      const last = page ? Math.max(1, page.pages) : 1;
      if (page && this.state().query.page > last) untracked(() => this.navigate({ page: last }));
    });
  }

  protected t(key: string, params: Record<string, unknown> = {}): string {
    this.locale();
    return this.text.translate(key, params);
  }

  protected registration(row: TableRow): Registration {
    const found = this.registrations().find(one => one.id === row['id']);
    if (!found) throw new Error('The rendered registration is missing.');
    return found;
  }

  protected actions({ status }: Registration): readonly RegistrationAction[] {
    return this.erasable() ? registrationActions(status) : [];
  }

  protected disabled(action: RegistrationAction): boolean {
    return registrationActionDisabled(action, this.area());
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
      sort: sort.key === 'email' ? 'email' : 'created',
      direction: sort.direction === 'ascending' ? 'asc' : 'desc',
    });
  }

  protected confirm(action: RegistrationAction, registration: Registration): void {
    if (!this.ready() || this.disabled(action)) return;
    this.operation.set({ action, registration });
    this.confirming.set(true);
  }

  /** The row leaves the view, so the focus goes to the entry that followed it. */
  protected changed(): void {
    const id = this.operation()?.registration.id;
    const index = this.registrations().findIndex(one => one.id === id);
    this.reload(index < 0 ? null : (this.registrations()[index + 1]?.id ?? null));
  }

  /** After a refusal the same entry keeps the focus, when it is still there. */
  protected refused(): void {
    this.reload(this.operation()?.registration.id ?? null);
  }

  private reload(id: string | null): void {
    this.page.reload();
    this.focusPending.set({ id });
  }

  /** The planned end of the link. It can be refused before, which the list does not know (issue 2856). */
  private link({ linkExpiresAt }: Registration): string {
    const loadedAt = this.page.hasValue() ? this.page.value().loadedAt : 0;
    return linkExpiresAt !== null && Date.parse(linkExpiresAt) > loadedAt
      ? this.t('admin.registrations.linkExpires', {
          date: formatTimestamp(linkExpiresAt, this.locale(), 'datetime', this.timezone()),
        })
      : this.t('admin.registrations.noLink');
  }

  /**
   * To the menu of the entry with this id, never by position, or to the page heading. A person who has gone on, into
   * the search or an open menu, keeps the focus: it moves only while it is lost or rests on a closed row menu.
   */
  private focusEntry(id: string | null): void {
    const document = this.host.ownerDocument;
    const active = document.activeElement;
    const resting =
      active === null ||
      active === document.body ||
      active.matches('bx-registration-list [data-entry] [aria-expanded="false"]');
    if (!resting) return;
    const menus = [...this.host.querySelectorAll<HTMLElement>('[data-entry]')]
      .filter(menu => menu.dataset['entry'] === id)
      .flatMap(menu => [...menu.querySelectorAll<HTMLElement>('[aria-haspopup]')]);
    // The table and its cards are both in the page; the one without boxes is the hidden one.
    const target = menus.find(menu => menu.getClientRects().length > 0) ?? menus[0];
    if (target) {
      target.focus();
      return;
    }
    const heading = document.querySelector<HTMLElement>('h1');
    heading?.setAttribute('tabindex', '-1');
    heading?.focus();
  }
}
