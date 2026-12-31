import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { FormField, form, submit, type ValidationError } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { toApiError } from '@basic/api';
import {
  Alert,
  Badge,
  BusyFields,
  Button,
  Dialog,
  EmptyState,
  FormFieldWrapper,
  Input,
  MenuButton,
  RateLimitNotice,
  Select,
  Skeleton,
  Table,
  type TableColumn,
  type TableEntryRow,
  type TableRow,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { afterAnswer, focusResult } from '@basic/contexts/accounts/forms';
import {
  type CompanyPerson,
  type CompanyPersonResult,
  PeopleApi,
  type PersonCustomer,
} from '@basic/contexts/customers/api';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, type Observable } from 'rxjs';

import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { CustomerLanguages } from '../customer-languages';
import { PersonContacts } from '../person-contacts/person-contacts';
import { personFailure, personName, personOutdated } from '../person-data';
import { PersonExport } from '../person-export/person-export';
import {
  EMPTY_PERSON,
  type PersonDraft,
  type PersonField,
  personFieldError,
  personFields,
  personSchema,
  personTaken,
  personViolations,
  type TakenAddress,
} from '../person-form';
import { PersonRemove } from '../person-remove/person-remove';

function draftOf(company: PersonCustomer, person?: CompanyPerson): PersonDraft {
  return {
    ...EMPTY_PERSON,
    kind: 'company',
    companyName: company.companyName ?? '',
    firstName: person?.firstName ?? '',
    lastName: person?.lastName ?? '',
    email: person?.email ?? '',
    locale: person?.locale ?? '',
    function: person?.function ?? '',
  };
}

@Component({
  selector: 'bx-company-people',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    Alert,
    Badge,
    BusyFields,
    Button,
    Dialog,
    EmptyState,
    FormField,
    FormFieldWrapper,
    Input,
    MenuButton,
    PersonContacts,
    PersonExport,
    PersonRemove,
    RateLimitNotice,
    RouterLink,
    Select,
    Skeleton,
    Table,
    TranslocoPipe,
  ],
  templateUrl: './company-people.html',
  styleUrl: './company-people.scss',
})
export class CompanyPeople {
  public readonly customer = input.required<PersonCustomer>();
  public readonly editable = input(false);
  /** With Customers off a person can still be exported, and nothing else. */
  public readonly active = input(true);
  public readonly accounts = input(false);
  public readonly locked = input(false);
  public readonly discard = input.required<() => Promise<boolean>>();
  public readonly changed = output<PersonCustomer>();
  public readonly revised = output<number>();
  public readonly reload = output();
  /** Somebody asked for the file of one person, and the company is a private customer by now. */
  public readonly exportTurned = output();
  private readonly session = inject(AdminSession);
  private readonly api = inject(PeopleApi);
  private readonly text = inject(TranslocoService);
  private readonly lang = toSignal(this.text.langChanges$);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly toasts = inject(ToastService);
  private readonly contacts = viewChild(PersonContacts);
  protected readonly language = new CustomerLanguages();
  protected readonly directory = rxResource({
    params: () => this.customer().id,
    stream: ({ params }) => this.api.persons(params),
  });
  public readonly book = computed(() =>
    this.directory.hasValue() ? this.directory.value() : null,
  );
  protected readonly current = computed(
    () => !!this.book() && this.book()?.version === this.customer().version,
  );
  public readonly entries = computed(() => (this.current() ? (this.book()?.items ?? []) : []));
  protected readonly columns = computed<readonly TableColumn[]>(() => {
    this.lang();
    const label = (key: string): string => this.text.translate(key);
    return [
      { key: 'name', label: label('admin.people.contactPerson.label'), width: 'name' },
      {
        key: 'function',
        label: label('admin.people.contactPerson.function'),
        hideEmptyOnCard: true,
      },
      { key: 'email', wide: true, label: label('admin.users.field.email'), hideEmptyOnCard: true },
      {
        key: 'actions',
        label: label('admin.customers.actions'),
        type: 'action',
        width: 'menu',
        cardHeading: true,
      },
    ];
  });
  protected readonly rows = computed<readonly TableEntryRow[]>(
    () =>
      this.book()?.items.map(person => ({
        selectionId: person.id,
        name: this.name(person),
        function: person.function ?? '',
        email: person.email ?? '',
        actions: '',
      })) ?? [],
  );
  protected readonly selected = signal<CompanyPerson | null>(null);
  protected readonly heading = computed(() => {
    const person = this.selected();
    this.lang();
    return person
      ? this.name(person)
      : this.text.translate<string>('admin.people.contactPerson.add');
  });
  protected readonly removing = signal(false);
  protected readonly exporting = signal(false);
  protected readonly readable = computed(() => this.session.can('customers.read'));
  /** The question about a person is about the row staff chose, also when the page is read again behind it. */
  private readonly asked = signal<PersonCustomer | null>(null);
  protected readonly target = computed(() => this.asked() ?? this.customer());
  protected readonly open = signal(false);
  protected readonly saving = signal(false);
  public readonly busy = computed(
    () => this.saving() || !!this.contacts()?.busy() || this.removing(),
  );
  protected readonly failure = signal<string | null>(null);
  protected readonly outdated = signal(false);
  protected readonly retryAfter = signal<number | null>(null);
  protected readonly taken = signal<TakenAddress | null>(null);
  protected readonly blocked = computed(
    () => this.locked() || this.busy() || !this.current() || this.outdated(),
  );
  protected readonly accepted = computed(
    () => !!this.selected()?.account && this.selected()?.account !== 'invited',
  );
  protected readonly draft = form(signal({ ...EMPTY_PERSON }), path =>
    personSchema(
      path,
      () => !!this.selected()?.account,
      () => true,
    ),
  );
  protected readonly guardClose = (): boolean | Promise<boolean> =>
    !this.unsaved() || this.discard()();
  private focusId: string | null = null;
  private focusIndex: number | null = null;

  constructor() {
    let version = 0;
    effect(() => {
      const next = this.customer().version;
      if (version && version !== next) this.directory.reload();
      version = next;
    });
    effect(() => {
      if (!this.session.can('customers.delete')) this.removing.set(false);
      if (!this.editable() && !this.selected()) this.open.set(false);
    });
    effect(() => {
      const entries = this.entries();
      if (!this.current() || (this.focusIndex === null && this.focusId === null)) return;
      const target =
        this.focusId ?? entries[Math.min(this.focusIndex ?? 0, entries.length - 1)]?.id;
      const customer = this.customer().id;
      this.focusId = null;
      this.focusIndex = null;
      afterAnswer(this.destroy, () => {
        if (this.customer().id !== customer || this.open()) return;
        const buttons = [...this.host.querySelectorAll<HTMLElement>('[data-person] button')].filter(
          button => button.closest<HTMLElement>('[data-person]')?.dataset['person'] === target,
        );
        (
          buttons.find(button => button.getClientRects().length > 0) ??
          buttons[0] ??
          this.host.querySelector<HTMLElement>('.add button') ??
          this.host.querySelector<HTMLElement>('h2')
        )?.focus();
      });
    });
  }
  public unsaved(): boolean {
    return this.saving() || (this.open() && (this.draft().dirty() || !!this.contacts()?.unsaved()));
  }
  protected name(person: CompanyPerson): string {
    return personName({ mainPerson: person });
  }
  protected entry(row: TableRow): CompanyPerson {
    const person = this.book()?.items.find(item => item.id === row['selectionId']);
    if (!person) throw new Error('Missing contact person.');
    return person;
  }
  protected canDelete(person: CompanyPerson): boolean {
    return (
      this.active() && person.actions.includes('delete') && this.session.can('customers.delete')
    );
  }
  protected edit(person?: CompanyPerson): void {
    this.clear();
    this.selected.set(person ?? null);
    this.draft().reset(draftOf(this.customer(), person));
    this.open.set(true);
  }
  protected async cancel(): Promise<void> {
    if (await this.guardClose()) this.open.set(false);
  }
  private ask(person: CompanyPerson): void {
    // Only while the list is of the version of the page: kind, person and version belong together.
    this.selected.set(person);
    this.asked.set({ ...this.customer(), mainPerson: person });
  }
  protected remove(person: CompanyPerson): void {
    this.ask(person);
    this.removing.set(true);
  }
  protected export(person: CompanyPerson): void {
    this.ask(person);
    this.exporting.set(true);
  }
  protected removed(): void {
    this.focusIndex = this.entries().findIndex(person => person.id === this.selected()?.id);
    void this.refresh();
  }
  protected promote(person: CompanyPerson): void {
    if (this.blocked() || !this.editable()) return;
    void this.write(
      this.api.makeMain(this.customer(), person.id),
      'admin.people.contactPerson.changed',
    );
  }
  protected fieldError(field: PersonField): string | undefined {
    const key = personFieldError(this.draft, field, this.accounts());
    return key ? this.text.translate(key) : undefined;
  }
  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.blocked() || !this.editable()) return;
    await submit(this.draft, {
      action: async () => {
        const customer = this.customer();
        const person = this.selected();
        const before = personFields(draftOf(customer, person ?? undefined)).mainPerson;
        const fields = personFields(this.draft().value()).mainPerson ?? {};
        const changes = Object.fromEntries(
          Object.entries(fields).filter(
            ([key, value]) => value !== before?.[key as keyof typeof fields],
          ),
        );
        if (person && !Object.keys(changes).length) {
          this.open.set(false);
          return undefined;
        }
        return await this.write(
          person
            ? this.api.editPerson(customer, person.id, changes)
            : this.api.addPerson(customer, fields),
          'admin.customers.saved',
        );
      },
      onInvalid: () => focusResult(this.host, this.destroy, '[aria-invalid="true"]'),
    });
  }
  private clear(): void {
    this.failure.set(null);
    this.taken.set(null);
    this.retryAfter.set(null);
    this.outdated.set(false);
  }
  private async write(
    request: Observable<CompanyPersonResult>,
    success: string,
  ): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    this.clear();
    this.saving.set(true);
    const generation = this.session.generation();
    try {
      const result = await firstValueFrom(adminMutation(request, 'outcome'));
      if (this.destroy.destroyed || generation !== this.session.generation()) return;
      this.focusId = result.person.id;
      this.open.set(false);
      this.toasts.show(this.text.translate(success), { kind: 'success', snackbar: true });
      await this.refresh();
    } catch (error: unknown) {
      if (this.destroy.destroyed || generation !== this.session.generation()) return;
      const refusal = toApiError(error);
      if (refusal.status === 429) this.retryAfter.set(refusal.retryAfter ?? 60);
      else if (personTaken(refusal)) this.taken.set(personTaken(refusal));
      else if (refusal.violations.some(item => item.code === 'limit'))
        this.failure.set('admin.people.contactPerson.limit');
      else {
        const errors = personViolations(refusal, this.draft);
        if (errors.length) {
          focusResult(this.host, this.destroy, '[aria-invalid="true"]');
          return errors;
        }
        this.failure.set(personFailure(error));
        this.outdated.set(personOutdated(error));
      }
      focusResult(this.host, this.destroy, '[role="alert"]');
    } finally {
      this.saving.set(false);
    }
    return undefined;
  }
  protected async refresh(): Promise<void> {
    this.saving.set(true);
    try {
      const customer = await firstValueFrom(this.api.one(this.customer().id));
      if (this.destroy.destroyed || customer.id !== this.customer().id) return;
      this.changed.emit(customer);
    } catch {
      this.focusId = null;
      this.outdated.set(true);
      this.failure.set('admin.customers.loadTitle');
    } finally {
      this.saving.set(false);
    }
  }
}
