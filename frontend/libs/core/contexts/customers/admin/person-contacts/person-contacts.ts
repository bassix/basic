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
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormField, form, submit } from '@angular/forms/signals';
import { type ApiError, toApiError } from '@basic/api';
import {
  Alert,
  Badge,
  BusyFields,
  Button,
  Dialog,
  EmptyState,
  FormFieldWrapper,
  Input,
  Select,
  MenuButton,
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
  CONTACT_KINDS,
  type ContactBook,
  type CompanyPerson,
  type CustomerContact,
  PeopleApi,
  type PersonCustomer,
  type PersonRevision,
} from '@basic/contexts/customers/api';
import { type FieldRefusal, ServerRefusals } from '@basic/features/forms/server-refusals';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, type Observable } from 'rxjs';

import {
  adminMutation,
  outcomeUnknown,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { focusHeadingIfLost } from '../customer-list-focus';
import { personName } from '../person-data';

import { CONTACT_KIND_LABELS } from './contact-labels';
import { contactProblem, contactSchema, EMPTY_CONTACT } from './person-contact-form';

/**
 * The contact details of one customer (plan 31, 25.7): add, change and remove, in the frame of the address book. Every
 * write names the revision of the list and reads it again. Sharing is one dialog for the whole customer, which the
 * address book holds.
 */
@Component({
  selector: 'bx-person-contacts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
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
    NgTemplateOutlet,
    Select,
    Skeleton,
    Table,
    TranslocoPipe,
  ],
  templateUrl: './person-contacts.html',
  styleUrl: './person-contacts.scss',
})
export class PersonContacts {
  public readonly person = input.required<PersonCustomer>();
  public readonly personal = input<CompanyPerson | null>(null);
  public readonly persons = input<readonly CompanyPerson[]>([]);
  protected readonly headingId = computed(
    () => 'person-contacts-title-' + (this.personal()?.id ?? 'all'),
  );
  public readonly discard = input.required<() => Promise<boolean>>();
  public readonly accounts = input(false);
  public readonly editable = input(false);
  /** A write of the page itself runs: nothing here is sent beside it. */
  public readonly locked = input(false);
  public readonly revised = output<number>();
  public readonly reload = output();

  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly texts = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly lang = toSignal(this.texts.langChanges$, {
    initialValue: this.texts.getActiveLang(),
  });
  protected readonly book = signal<ContactBook | null>(null);
  public readonly entries = computed<readonly CustomerContact[]>(() => this.book()?.items ?? []);
  protected readonly title = computed(() => {
    this.lang();
    const person = this.personal();
    return person
      ? this.texts.translate<string>('admin.people.contactPerson.personalDetails', {
          name: personName({ mainPerson: person }),
        })
      : this.texts.translate<string>(
          this.person().kind === 'company'
            ? 'admin.people.contactPerson.companyDetails'
            : 'admin.people.contacts.title',
        );
  });
  protected readonly columns = computed<readonly TableColumn[]>(() => {
    this.lang();
    const text = (key: string): string => this.texts.translate<string>(key);
    return [
      // The value leads: it is what staff look for, and the title of the card on a phone.
      { key: 'value', label: text('admin.people.contacts.value'), width: 'name' },
      { key: 'kind', label: text('admin.people.contacts.kind.label'), width: 'type' },
      ...(this.person().kind === 'company'
        ? [{ key: 'owner', label: text('admin.people.contacts.owner.label') }]
        : []),
      ...(this.accounts()
        ? [{ key: 'visible', label: text('admin.people.contacts.visible'), type: 'badge' as const }]
        : []),
      {
        key: 'actions',
        label: text('admin.customers.actions'),
        type: 'action',
        width: 'menu',
        cardHeading: true,
      },
    ];
  });
  protected readonly rows = computed<readonly TableEntryRow[]>(() => {
    this.lang();
    const text = (key: string): string => this.texts.translate<string>(key);
    return this.entries()
      .filter(
        contact =>
          this.person().kind !== 'company' || contact.personId === (this.personal()?.id ?? null),
      )
      .map(contact => ({
        selectionId: contact.id,
        kind: text(CONTACT_KIND_LABELS[contact.kind]),
        value: contact.value,
        owner: this.personal()
          ? personName({ mainPerson: this.personal() })
          : text('admin.people.contacts.owner.customer'),
        visible: '',
        actions: '',
      }));
  });
  protected readonly loadFailed = signal(false);
  /** The customer whose write runs: a write for one does not lock the list of the next one. */
  private readonly busyFor = signal<string | null>(null);
  public readonly busy = computed(
    () => this.busyFor() !== null && this.busyFor() === this.person().id,
  );
  protected readonly error = signal<string | null>(null);
  /** `null` is closed, an empty string a new contact detail. */
  protected readonly editing = signal<string | null>(null);
  protected readonly removing = signal<CustomerContact | null>(null);
  private readonly loading = signal(0);
  private reads = 0;
  private readonly refused = signal(false);
  /** The revision an open dialog showed. */
  private opened = 0;
  /** What is shown is older than what is stored: nothing is written until it is read again. */
  protected readonly outdated = computed(() => {
    const book = this.book();
    return (
      this.refused() ||
      (!this.busy() &&
        this.loading() === 0 &&
        book !== null &&
        book.version !== this.person().version)
    );
  });
  protected readonly blocked = computed(
    () => this.locked() || this.busy() || this.loading() > 0 || this.outdated(),
  );
  private readonly refusals = new ServerRefusals();
  protected readonly draft = form(signal({ ...EMPTY_CONTACT }), path => {
    contactSchema(path);
    this.refusals.rule(path);
  });
  protected readonly labels = CONTACT_KIND_LABELS;
  protected readonly kinds = computed(() => {
    this.lang();
    return CONTACT_KINDS.map(value => ({
      value,
      label: this.texts.translate<string>(CONTACT_KIND_LABELS[value]),
    }));
  });
  protected readonly owners = computed(() => {
    this.lang();
    const people = this.persons().map(person => ({
      value: person.id,
      name: personName({ mainPerson: person }),
      detail: person.email ?? person.function,
    }));
    return [
      {
        value: 'customer',
        label: this.texts.translate<string>('admin.people.contacts.owner.customer'),
      },
      ...people.map(({ value, name, detail }) => {
        const matches = people.filter(other => other.name === name);
        if (matches.length === 1) return { value, label: name };
        const label = detail ? name + ' · ' + detail : name;
        const same = matches.filter(other => other.detail === detail);
        if (same.length === 1) return { value, label };
        const position =
          same
            .map(other => other.value)
            .sort()
            .indexOf(value) + 1;
        return { value, label: label + ' (' + position + ')' };
      }),
    ];
  });
  /** A company with a contact person asks whose a new detail is; otherwise there is nothing to choose. */
  protected readonly owned = computed(() => !this.personal() && this.persons().length > 0);

  constructor() {
    effect(() => {
      const { id, version } = this.person();
      untracked(() => {
        if (this.book()?.version !== version) void this.load(id);
      });
    });
    effect(() => {
      if (!this.editable() && !this.busy()) untracked(() => this.dismiss());
    });
  }

  public focusContact(contact: string | null): void {
    const id = this.person().id;
    afterAnswer(this.destroy, () => {
      if (this.person().id !== id) return;
      const buttons = [...this.host.querySelectorAll<HTMLElement>('[data-contact] button')].filter(
        button => button.closest<HTMLElement>('[data-contact]')?.dataset['contact'] === contact,
      );
      const row = buttons.find(button => button.getClientRects().length > 0) ?? buttons[0];
      (row ?? this.host.querySelector<HTMLElement>('.add button'))?.focus({ preventScroll: true });
      focusHeadingIfLost(this.host);
    });
  }

  /** What leaving the page would throw away. */
  public unsaved(): boolean {
    const open = this.editing() !== null || this.removing() !== null;
    return open && (this.busy() || (this.editing() !== null && this.draft().dirty()));
  }

  protected async load(id = this.person().id): Promise<void> {
    const generation = this.session.generation();
    const read = ++this.reads;
    this.loading.update(count => count + 1);
    this.loadFailed.set(false);
    try {
      const book = await firstValueFrom(this.api.contacts(id));
      if (this.gone(id, generation) || book.version < (this.book()?.version ?? 0)) return;
      this.book.set(book);
    } catch {
      if (this.gone(id, generation) || read !== this.reads) return;
      this.book.set(null);
      this.loadFailed.set(true);
    } finally {
      this.loading.update(count => count - 1);
    }
  }
  /** The contact detail of a row: the table only shows rows made from the list. */
  protected entry(row: TableRow): CustomerContact {
    const found = this.entries().find(contact => contact.id === row['selectionId']);
    if (!found) throw new Error('No contact detail for this row.');
    return found;
  }
  protected facts(contact: CustomerContact): { value: string } {
    return { value: contact.value };
  }
  protected open(contact?: CustomerContact): void {
    this.error.set(null);
    this.refusals.forget();
    this.opened = this.version();
    this.draft().reset(
      contact
        ? {
            kind: contact.kind,
            value: contact.value,
            label: contact.label ?? '',
            owner: contact.personId ?? 'customer',
          }
        : { ...EMPTY_CONTACT },
    );
    this.editing.set(contact?.id ?? '');
  }
  protected confirmRemoval(contact: CustomerContact): void {
    this.error.set(null);
    this.opened = this.version();
    this.removing.set(contact);
  }
  protected readonly guardClose = (): boolean | Promise<boolean> =>
    !this.unsaved() || this.discard()();
  protected async cancel(): Promise<void> {
    if (await this.guardClose()) this.close();
  }
  protected close(): void {
    if (!this.busy()) this.dismiss();
  }
  protected readAgain(): void {
    this.reload.emit();
  }
  protected fieldError(field: 'value' | 'label'): string | undefined {
    const state = this.draft[field]();
    if (!state.touched() || !state.invalid()) return undefined;
    const kind = this.draft.kind().value();
    return this.texts.translate<string>(contactProblem(state.errors(), field, kind), {
      max: field === 'label' ? 60 : kind === 'email' ? 254 : 30,
    });
  }
  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.refusals.forget();
    await submit(this.draft, {
      action: () => this.send(),
      onInvalid: () => focusResult(this.host, this.destroy, '[aria-invalid="true"]'),
    });
  }
  protected async remove(contact: CustomerContact): Promise<void> {
    await this.write(
      this.opened,
      revision => this.api.removeContact(revision, contact.id),
      'admin.people.contacts.removed',
    );
  }

  private version(): number {
    return this.book()?.version ?? this.person().version;
  }
  private dismiss(): void {
    this.editing.set(null);
    this.removing.set(null);
    this.error.set(null);
  }
  private async send(): Promise<undefined> {
    const id = this.editing();
    if (id === null) return;
    const value = this.draft().value();
    const contact = { kind: value.kind, value: value.value.trim(), label: value.label.trim() };
    const person = this.person().mainPerson;
    // A private customer's details are those of the person; a company's belong to whom staff chose.
    const personId =
      this.person().kind === 'person'
        ? (person?.id ?? null)
        : (this.personal()?.id ?? (value.owner === 'customer' ? null : value.owner));
    const refused = await this.write(
      this.opened,
      revision =>
        id
          ? this.api.changeContact(revision, id, contact)
          : this.api.addContact(revision, personId, contact),
      id ? 'admin.people.contacts.changed' : 'admin.people.contacts.added',
    );
    if (!refused?.length) return;
    this.refusals.refuse(value, refused);
    focusResult(this.host, this.destroy, '[aria-invalid="true"]');
  }
  /** One write on the revision the user saw, as in the address book. */
  private async write(
    version: number,
    request: (revision: PersonRevision) => Observable<unknown>,
    message: string,
  ): Promise<readonly FieldRefusal[] | undefined> {
    if (this.blocked() || !this.editable()) return undefined;
    const id = this.person().id;
    const generation = this.session.generation();
    this.busyFor.set(id);
    this.error.set(null);
    try {
      const answer = await firstValueFrom(adminMutation(request({ id, version }), 'outcome'));
      if (generation !== this.session.generation()) return undefined;
      this.toasts.show(this.texts.translate(message), { kind: 'success', snackbar: true });
      if (this.gone(id, generation)) return undefined;
      const edited = this.editing();
      this.dismiss();
      await this.load(id);
      if (this.gone(id, generation)) return undefined;
      // The page takes over the revision only when it is the one this write left.
      const own = (answer as { version?: number } | null)?.version ?? version + 1;
      if (this.book()?.version === own) this.revised.emit(own);
      this.focusContact(edited);
    } catch (error: unknown) {
      if (generation !== this.session.generation()) return undefined;
      const failure = toApiError(error);
      if (this.gone(id, generation)) {
        this.toasts.show(this.texts.translate(refusal(failure), { max: this.book()?.max }), {
          kind: 'error',
        });
        return undefined;
      }
      if (failure.status === 422 && !overLimit(failure)) {
        const refused = failure.violations.filter(violation =>
          ['value', 'label'].includes(violation.field),
        );
        if (refused.length) return refused;
      }
      if (outdatedBy(failure)) this.refused.set(true);
      this.error.set(refusal(failure));
      focusResult(this.host, this.destroy, '[role="alert"]');
    } finally {
      if (this.busyFor() === id) this.busyFor.set(null);
    }
    return undefined;
  }
  private gone(id: string, generation: number): boolean {
    return (
      this.destroy.destroyed || generation !== this.session.generation() || id !== this.person().id
    );
  }
}

function overLimit(failure: ApiError): boolean {
  return failure.violations.some(violation => violation.code === 'limit');
}
function outdatedBy(failure: ApiError): boolean {
  return failure.status === 409 || failure.status === 404 || outcomeUnknown(failure);
}
function refusal(failure: ApiError): string {
  if (overLimit(failure)) return 'admin.people.contacts.limit';
  if (outcomeUnknown(failure)) return 'admin.selection.reason.unknown';
  return outdatedBy(failure) ? 'admin.people.addresses.conflict' : 'admin.users.failed';
}
