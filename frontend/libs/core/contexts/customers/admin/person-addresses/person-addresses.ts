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
import { type ApiError, OperatorApi, SiteApi, toApiError } from '@basic/api';
import {
  Alert,
  Badge,
  BusyFields,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  FormFieldWrapper,
  Input,
  Select,
  Skeleton,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { afterAnswer, focusResult } from '@basic/contexts/accounts/forms';
import {
  type AddressRole,
  type CustomerContact,
  PeopleApi,
  type PersonAddress,
  type PersonAddressBook,
  type PersonCustomer,
} from '@basic/contexts/customers/api';
import { type FieldRefusal, ServerRefusals } from '@basic/features/forms/server-refusals';
import { DEFAULT_LOCALE, formatNumber, INTL_LOCALES, isLocale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, combineLatest, firstValueFrom, map, type Observable, of } from 'rxjs';

import {
  adminMutation,
  outcomeUnknown,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import codes from '../../countries.json';
import { CustomerAddress } from '../../public/customer-address/customer-address';
import { countries, countryNames } from '../../public/postal';
import { focusHeadingIfLost } from '../customer-list-focus';
import { contactLine } from '../person-contacts/contact-labels';
import { personName } from '../person-data';

import {
  needsPostalCode,
  POSTAL_KEYS,
  type PostalKey,
  PURPOSES,
  postalDraft,
  postalError,
  postalLimit,
  postalSchema,
  REQUIRED_KEYS,
} from './person-address-form';

/**
 * The address book of one customer of the person model (plan 31, 6.3): add, change, remove, the two defaults and
 * sharing what staff entered. Every write names the revision of the book and reads it again.
 */
@Component({
  selector: 'bx-person-addresses',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Alert,
    Badge,
    BusyFields,
    Button,
    Checkbox,
    CustomerAddress,
    Dialog,
    EmptyState,
    FormField,
    FormFieldWrapper,
    Input,
    NgTemplateOutlet,
    Select,
    Skeleton,
    TranslocoPipe,
  ],
  templateUrl: './person-addresses.html',
  styleUrl: './person-addresses.scss',
})
export class PersonAddresses {
  public readonly discard = input.required<() => Promise<boolean>>();
  public readonly person = input.required<PersonCustomer>();
  /** The contact details of the customer, which the share dialog lists as well. */
  public readonly contacts = input<readonly CustomerContact[]>([]);
  public readonly accounts = input(false);
  public readonly editable = input(false);
  /** A write of the page itself runs: nothing here is sent beside it. */
  public readonly locked = input(false);
  /** The revision the own write left behind, and the customer itself after sharing. */
  public readonly revised = output<number>();
  public readonly shared = output<PersonCustomer>();
  public readonly contactShared = output<string>();
  /** Somebody else changed the customer: the page reads the customer and, with it, the book again. */
  public readonly reload = output();

  private readonly api = inject(PeopleApi);
  /** Wait for the public legal address before defaulting to the site's main language. */
  protected readonly country = toSignal(
    combineLatest([
      inject(OperatorApi)
        .get()
        .pipe(catchError(() => of(null))),
      inject(SiteApi)
        .get()
        .pipe(catchError(() => of(null))),
    ]).pipe(
      map(([operator, site]) => {
        const code = operator?.address?.countryCode;
        return code && codes.includes(code)
          ? code
          : INTL_LOCALES[site?.defaultLocale ?? DEFAULT_LOCALE].slice(-2);
      }),
    ),
  );
  private readonly session = inject(AdminSession);
  private readonly texts = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly lang = toSignal(this.texts.langChanges$, {
    initialValue: this.texts.getActiveLang(),
  });
  protected readonly book = signal<PersonAddressBook | null>(null);
  protected readonly loadFailed = signal(false);
  /** The customer whose write runs: a write for one does not lock the book of the next one. */
  private readonly busyFor = signal<string | null>(null);
  public readonly busy = computed(
    () => this.busyFor() !== null && this.busyFor() === this.person().id,
  );
  protected readonly error = signal<string | null>(null);
  /** `null` is closed, an empty string a new address. */
  protected readonly editing = signal<string | null>(null);
  protected readonly removing = signal<PersonAddress | null>(null);
  protected readonly sharing = signal(false);
  /** The reads of the book that are on their way, and the number of the last one. */
  private readonly loading = signal(0);
  private reads = 0;
  private readonly refused = signal(false);
  /** The revision an open dialog showed; its confirmation names this one and no later one (R-31-105). */
  private opened = 0;
  /**
   * What is shown is older than what is stored: a write was refused for it, or the book and the customer of the page
   * name different revisions. Nothing is written until both are read again.
   */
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
  protected readonly sharePerson = signal(false);
  protected readonly shareCompany = signal(false);
  protected readonly shareContacts = signal<readonly string[]>([]);
  protected readonly shareIds = signal<readonly string[]>([]);
  /** The address the dialog edits, as stored; none for a new one. */
  private stored: PersonAddress | undefined;
  private readonly refusals = new ServerRefusals();
  protected readonly draft = form(signal(postalDraft('')), path => {
    postalSchema(path, () => this.stored);
    this.refusals.rule(path);
  });
  protected readonly keys = POSTAL_KEYS;
  protected readonly purposes = PURPOSES;
  /** The fields that must be filled in; the postal code depends on the chosen country. */
  protected readonly required = computed(() =>
    POSTAL_KEYS.filter(key => {
      if (key === 'lastName') return !this.draft.company().value().trim();
      if (key === 'postalCode')
        return needsPostalCode(
          this.draft.country().value(),
          this.draft.postalCode().value(),
          this.stored,
        );
      return REQUIRED_KEYS.includes(key);
    }),
  );
  protected readonly options = computed(() => countries(this.lang()));
  protected readonly name = computed(() => personName(this.person()));
  protected readonly count = computed(() => {
    const total = this.book()?.total ?? 0;
    const lang = this.lang();
    const locale = isLocale(lang) ? lang : 'en';
    return this.texts.translate<string>(
      'addresses.count.' + new Intl.PluralRules(INTL_LOCALES[locale]).select(total),
      { count: formatNumber(total, locale) },
    );
  });
  /** What the share dialog offers: no more than one share may name. */
  protected readonly hidden = computed(() => {
    const book = this.book();
    return (book?.items ?? []).filter(unshared).slice(0, book?.shareMax);
  });
  protected readonly hiddenPerson = computed(() => {
    const person = this.person().mainPerson;
    return (
      !!person &&
      person.profileSource === 'staff' &&
      person.sharedAt === null &&
      [person.firstName, person.lastName].some(value => value !== null)
    );
  });
  protected readonly hiddenCompany = computed(() => {
    const { source, sharedAt, companyName } = this.person();
    return source === 'staff' && sharedAt === null && companyName !== null;
  });
  protected readonly hiddenContacts = computed(() => this.contacts().filter(unshared));
  protected readonly companyLine = computed(() => {
    const { companyName, vatId } = this.person();
    return [companyName, vatId].filter(Boolean).join(', ');
  });
  protected readonly personLine = computed(() => {
    const person = this.person().mainPerson;
    return [person?.firstName, person?.lastName].filter(Boolean).join(' ');
  });
  /** Something of this customer is hidden from them. */
  public readonly shareable = computed(
    () =>
      this.book() !== null &&
      (this.hidden().length > 0 ||
        this.hiddenContacts().length > 0 ||
        this.hiddenPerson() ||
        this.hiddenCompany()),
  );

  constructor() {
    // The customer changes on the page (a save, the trash): the book follows, the old one stays until it arrived.
    effect(() => {
      const { id, version } = this.person();
      untracked(() => {
        const book = this.book();
        if (book?.version !== version) void this.load(id);
      });
    });
    // The right or the module is gone while a dialog is open: its button could send nothing any more.
    effect(() => {
      if (!this.editable() && !this.busy()) untracked(() => this.dismiss());
    });
  }

  /** What leaving the page would throw away: typed input of an open address, or the report of a running dialog. */
  public unsaved(): boolean {
    const open = this.editing() !== null || this.removing() !== null || this.sharing();
    return open && (this.busy() || (this.editing() !== null && this.draft().dirty()));
  }

  protected async load(id = this.person().id): Promise<void> {
    const generation = this.session.generation();
    const read = ++this.reads;
    this.loading.update(count => count + 1);
    this.loadFailed.set(false);
    try {
      const book = await firstValueFrom(this.api.addresses(id));
      // An older answer that comes late says less than what is here: the higher revision stays.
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
  protected postal(address: PersonAddress): PersonAddress & { name: string; isDefault: boolean } {
    const person = personOf(address);
    // Without a person the company heads the card and is not repeated below.
    return {
      ...address,
      name: person || address.company,
      company: person ? address.company : '',
      isDefault: false,
    };
  }
  protected facts(address: PersonAddress): { name: string; street: string } {
    return { name: fullName(address), street: address.street };
  }
  protected contactLine(contact: CustomerContact): string {
    this.lang();
    return contactLine(this.texts, contact, this.person());
  }
  protected label(address: PersonAddress): string {
    return [
      address.company,
      personOf(address),
      address.street,
      address.line2,
      (address.postalCode + ' ' + address.city).trim(),
      address.region,
      countryNames(this.lang()).of(address.country),
      address.phone,
    ]
      .filter(Boolean)
      .join(', ');
  }
  protected isUnshared(address: PersonAddress): boolean {
    return unshared(address);
  }
  protected open(address?: PersonAddress): void {
    const person = this.person();
    const value = postalDraft(this.country() ?? '', address);
    if (!address) {
      value.company = person.companyName ?? '';
      value.firstName = person.mainPerson?.firstName ?? '';
      value.lastName = person.mainPerson?.lastName ?? '';
    }
    this.error.set(null);
    this.refusals.forget();
    this.opened = this.version();
    this.stored = address;
    this.draft().reset(value);
    this.editing.set(address?.id ?? '');
  }
  protected confirmRemoval(address: PersonAddress): void {
    this.error.set(null);
    this.opened = this.version();
    this.removing.set(address);
  }
  protected readonly guardClose = (): boolean | Promise<boolean> =>
    !this.unsaved() || this.discard()();
  protected async cancel(): Promise<void> {
    if (await this.guardClose()) this.close();
  }
  protected close(): void {
    if (!this.busy()) this.dismiss();
  }
  /** The page reads again and builds the book anew; it asks first where input would be lost. */
  protected readAgain(): void {
    this.reload.emit();
  }
  protected fieldError(key: PostalKey): string | undefined {
    const problem = postalError(this.draft, key);
    return problem ? this.texts.translate<string>(problem, { max: postalLimit(key) }) : undefined;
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
  protected async remove(address: PersonAddress): Promise<void> {
    const index = this.book()?.items.findIndex(item => item.id === address.id) ?? 0;
    await this.write(
      this.opened,
      revision => this.api.removeAddress(revision, address.id),
      'addresses.removed',
      // The next address, or the one before the removed last one.
      items => (items[index] ?? items.at(-1))?.id,
    );
  }
  protected async choose(address: PersonAddress, role: AddressRole): Promise<void> {
    await this.write(
      this.version(),
      revision => this.api.defaultAddress(revision, address.id, role),
      'addresses.changed',
      () => address.id,
    );
  }
  public openShare(): void {
    if (this.blocked() || !this.editable()) return;
    this.error.set(null);
    this.opened = this.version();
    this.sharePerson.set(this.hiddenPerson());
    this.shareCompany.set(this.hiddenCompany());
    this.shareIds.set(this.hidden().map(address => address.id));
    this.shareContacts.set(this.hiddenContacts().map(contact => contact.id));
    this.sharing.set(true);
  }
  protected pick(id: string, chosen: boolean): void {
    this.shareIds.update(ids => (chosen ? [...ids, id] : ids.filter(other => other !== id)));
  }
  protected pickContact(id: string, chosen: boolean): void {
    this.shareContacts.update(ids => (chosen ? [...ids, id] : ids.filter(other => other !== id)));
  }
  protected nothingPicked(): boolean {
    return !(
      this.sharePerson() ||
      this.shareCompany() ||
      this.shareIds().length ||
      this.shareContacts().length
    );
  }
  protected async share(): Promise<void> {
    const hidden = new Set(this.hidden().map(address => address.id));
    const addressIds = this.shareIds().filter(id => hidden.has(id));
    const unsharedContacts = new Set(this.hiddenContacts().map(contact => contact.id));
    const person = this.person().mainPerson;
    const what = {
      personIds: this.sharePerson() && person ? [person.id] : [],
      company: this.shareCompany(),
      addressIds,
      contactIds: this.shareContacts().filter(id => unsharedContacts.has(id)),
    };
    await this.write(
      this.opened,
      revision => this.api.share(revision, what),
      'admin.people.addresses.shared',
      addressIds.length ? () => addressIds[0] : undefined,
      what.contactIds[0],
    );
  }

  private version(): number {
    return this.book()?.version ?? this.person().version;
  }
  private dismiss(): void {
    this.editing.set(null);
    this.removing.set(null);
    this.sharing.set(false);
    this.error.set(null);
  }
  private async send(): Promise<undefined> {
    const id = this.editing();
    if (id === null) return;
    const value = this.draft().value();
    const postal = Object.fromEntries(
      POSTAL_KEYS.map(key => [key, value[key].trim()]),
    ) as ReturnType<typeof postalDraft>;
    const refused = await this.write(
      this.opened,
      revision =>
        id ? this.api.changeAddress(revision, id, postal) : this.api.addAddress(revision, postal),
      id ? 'addresses.edited' : 'addresses.added',
      // The edited address, or the new one, which only the answer of an add names.
      (_, answer) => id || (answer as { id: string }).id,
    );
    if (!refused?.length) return;
    this.refusals.refuse(value, refused);
    focusResult(this.host, this.destroy, '[aria-invalid="true"]');
  }
  /**
   * One write on the revision the user saw. It stays busy until the new book is there; a refusal stays in the dialog,
   * field refusals on their fields. Where the page is gone when the answer arrives, a message says what became of it.
   */
  private async write(
    version: number,
    request: (revision: { id: string; version: number }) => Observable<unknown>,
    message: string,
    focus?: (items: readonly PersonAddress[], answer: unknown) => string | undefined,
    sharedContact?: string,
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
      const sharing = this.sharing();
      this.dismiss();
      await this.load(id);
      if (this.gone(id, generation)) return undefined;
      this.tell(answer, version);
      if (focus) this.focus(focus(this.book()?.items ?? [], answer), sharing);
      else if (sharedContact) this.contactShared.emit(sharedContact);
    } catch (error: unknown) {
      if (generation !== this.session.generation()) return undefined;
      const failure = toApiError(error);
      if (this.gone(id, generation)) {
        const max = this.book()?.max;
        this.toasts.show(this.texts.translate(refusal(failure), { max }), { kind: 'error' });
        return undefined;
      }
      if (failure.status === 422 && !tooMany(failure)) {
        const refused = failure.violations.filter(violation =>
          (POSTAL_KEYS as readonly string[]).includes(violation.field),
        );
        if (refused.length) return refused;
      }
      // The old data stays on the screen and keeps its revision: only "Reload" goes on from here.
      if (outdatedBy(failure)) this.refused.set(true);
      this.error.set(refusal(failure));
      focusResult(this.host, this.destroy, '[role="alert"]');
    } finally {
      if (this.busyFor() === id) this.busyFor.set(null);
    }
    return undefined;
  }
  /**
   * The page takes over the revision only when it is the one this write left: the answer names it, a removal (204)
   * raised the sent one by one. A book that is further on was also changed by somebody else; the page then keeps its
   * revision, so the notice with "Reload" appears and what is typed into the customer form stays.
   */
  private tell(answer: unknown, sent: number): void {
    const own = (answer as { version?: number } | null)?.version ?? sent + 1;
    const book = this.book();
    if (book !== null && book.version !== own) return;
    if (answer && typeof answer === 'object' && 'model' in answer)
      this.shared.emit(answer as PersonCustomer);
    else this.revised.emit(own);
  }
  private focus(addressId: string | undefined, preventScroll: boolean): void {
    afterAnswer(this.destroy, () => {
      const heading = addressId
        ? this.host.querySelector<HTMLElement>(`[data-id="${addressId}"] [role=heading]`)
        : null;
      if (heading) heading.tabIndex = -1;
      (heading ?? this.host.querySelector<HTMLElement>('.add button'))?.focus({ preventScroll });
      focusHeadingIfLost(this.host);
    });
  }
  private gone(id: string, generation: number): boolean {
    return (
      this.destroy.destroyed || generation !== this.session.generation() || id !== this.person().id
    );
  }
}

function tooMany(failure: ApiError): boolean {
  return failure.violations.some(v => v.field === 'addresses' && v.code === 'too_many');
}
/** What is shown is older than what is stored, or the result of the write is not known. */
function outdatedBy(failure: ApiError): boolean {
  return failure.status === 409 || failure.status === 404 || outcomeUnknown(failure);
}
function refusal(failure: ApiError): string {
  if (tooMany(failure)) return 'addresses.limit';
  if (outcomeUnknown(failure)) return 'admin.selection.reason.unknown';
  return outdatedBy(failure) ? 'admin.people.addresses.conflict' : 'admin.users.failed';
}
function personOf(address: PersonAddress): string {
  return [address.firstName, address.lastName].filter(Boolean).join(' ');
}
/** Company and person, both when both are there (R-31-137). */
function fullName(address: PersonAddress): string {
  return [address.company, personOf(address)].filter(Boolean).join(', ');
}
/** Staff entered it and the customer does not see it. */
function unshared(entry: {
  readonly source: 'customer' | 'staff';
  readonly sharedAt: string | null;
}): boolean {
  return entry.source === 'staff' && entry.sharedAt === null;
}
