import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  ElementRef,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { FormField, form, submit, type ValidationError } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiError, ModuleState, toApiError } from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Badge,
  BusyFields,
  Button,
  Dialog,
  FormatDate,
  FormFieldWrapper,
  Input,
  RateLimitNotice,
  Select,
  Skeleton,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { afterAnswer, focusResult } from '@basic/contexts/accounts/forms';
import {
  PeopleApi,
  type PersonAction,
  type PersonCustomer,
  type PersonFields,
} from '@basic/contexts/customers/api';
import { AdminPageActions, AdminPageLabel } from '@basic/features/admin-layout/admin-page-label';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, take } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { CompanyPeople } from '../company-people/company-people';
import { EXPORT_RETRY_SECONDS, type LeftOut, leftOut, saveExport } from '../customer-data';
import { CustomerLanguages } from '../customer-languages';
import { focusHeadingIfLost } from '../customer-list-focus';
import { CustomerModelState } from '../customer-model';
import { CustomerModuleNotice } from '../customer-module-notice/customer-module-notice';
import { CustomerNumber } from '../customer-number/customer-number';
import { PersonAddresses } from '../person-addresses/person-addresses';
import { PersonContacts } from '../person-contacts/person-contacts';
import {
  accountHolder,
  CUSTOMER_KIND_LABELS,
  isAccountAction,
  isInvitation,
  PERSON_ACTIONS,
  PERSON_TONES,
  type PersonOffer,
  customerWithPersons,
  personActionDisabled,
  personActionLabel,
  personActions,
  personInvitation,
  personInvitedAt,
  personKindOptions,
  personName,
  personOutdated,
  personRefusal,
  personState,
  personStateLabel,
} from '../person-data';
import { PersonEndSessions } from '../person-end-sessions/person-end-sessions';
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
import { PersonInvite } from '../person-invite/person-invite';
import { personListState } from '../person-list-state';
import {
  type PersonOperationOutcome,
  PersonOperations,
} from '../person-operations/person-operations';
import { PersonRelated } from '../person-related/person-related';

function draftOf(customer: PersonCustomer): PersonDraft {
  const person = customer.mainPerson;
  return {
    kind: customer.kind,
    companyName: customer.companyName ?? '',
    vatId: customer.vatId ?? '',
    email: person?.email ?? '',
    firstName: person?.firstName ?? '',
    lastName: person?.lastName ?? '',
    locale: person?.locale ?? '',
    phone: '',
    function: person?.function ?? '',
  };
}

/** The members of the form that differ from the stored customer, so an untouched field keeps who entered it. */
function changedFields(before: PersonFields, after: PersonFields): PersonFields {
  // Function belongs to the contact dialog. A change of type never changes it.
  const { function: _job, ...person } = changedMembers(before.mainPerson, after.mainPerson);
  const { mainPerson: _, ...own } = after;
  return {
    ...changedMembers(before, own),
    ...(Object.keys(person).length === 0 ? {} : { mainPerson: person }),
  };
}

function changedMembers<T extends object>(before: T | undefined, after: T | undefined): Partial<T> {
  const members = Object.entries(after ?? {}) as [keyof T, T[keyof T]][];
  return Object.fromEntries(
    members.filter(([key, value]) => key !== 'mainPerson' && value !== before?.[key]),
  ) as Partial<T>;
}

function sameFields(a: PersonCustomer, b: PersonCustomer): boolean {
  return JSON.stringify(draftOf(a)) === JSON.stringify(draftOf(b));
}

/** One customer of the person model: the facts, the fields staff may change, trash and deletion. */
@Component({
  selector: 'bx-person-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    CustomerNumber,
    BusyFields,
    AdminPageActions,
    AdminSaveRecovery,
    Alert,
    Badge,
    Button,
    Dialog,
    FormField,
    FormFieldWrapper,
    FormatDate,
    Input,
    NgTemplateOutlet,
    RateLimitNotice,
    Select,
    Skeleton,
    RouterLink,
    PersonOperations,
    PersonAddresses,
    PersonContacts,
    CompanyPeople,
    PersonEndSessions,
    PersonInvite,
    PersonRelated,
    CustomerModuleNotice,
    TranslocoPipe,
  ],
  templateUrl: './person-detail.html',
  styleUrl: './person-detail.scss',
})
export class PersonDetail {
  protected readonly saveFailure = new AdminSaveFailure();
  protected readonly holder = accountHolder;
  protected readonly actionLabel = personActionLabel;
  protected readonly session = inject(AdminSession);
  protected readonly customerModel = inject(CustomerModelState);
  protected readonly modules = inject(ModuleState);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(PeopleApi);
  private readonly text = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly document = inject(DOCUMENT);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  protected readonly back = personListState(this.route.snapshot.queryParamMap);
  /** Which customer of which session: a replaced account object with the same rights reads nothing again. */
  private readonly asked = computed(
    () =>
      this.session.can('customers.read')
        ? { id: this.params().get('id') ?? '', generation: this.session.generation() }
        : undefined,
    { equal: (a, b) => a?.id === b?.id && a?.generation === b?.generation },
  );
  protected readonly page = rxResource({
    params: () => this.asked(),
    // Ignore later values from this read so they cannot overwrite edits or advance the draft revision.
    stream: ({ params }) => this.api.one(params.id).pipe(take(1)),
  });
  protected readonly person = computed(() =>
    this.page.hasValue() && !this.page.error() && !this.page.isLoading() ? this.page.value() : null,
  );
  /** Only an unknown customer is "no longer available"; every other failure is a load that can be tried again. */
  protected readonly missing = computed(() => toApiError(this.page.error()).status === 404);
  protected readonly draft = signal<PersonDraft>({ ...EMPTY_PERSON, locale: 'en' });
  protected readonly colleagues = viewChild(CompanyPeople);
  protected readonly kindLocked = computed(
    () =>
      this.person()?.kind === 'company' &&
      (this.person()?.personCount ?? this.colleagues()?.entries().length) !== 1,
  );
  protected readonly accountTarget = computed(() => {
    const customer = this.person();
    if (customer?.kind !== 'company') return customer;
    const owner = this.colleagues()
      ?.entries()
      .find(person => !!person.account);
    return owner && !owner.main ? { ...customer, mainPerson: owner } : customer;
  });
  protected readonly shareContacts = computed(
    () =>
      this.contacts()
        ?.entries()
        .filter(
          contact => !contact.personId || contact.personId === this.accountTarget()?.mainPerson?.id,
        ) ?? [],
  );

  protected readonly fields = form(this.draft, path =>
    personSchema(
      path,
      () => (this.person()?.mainPerson?.account ?? null) !== null,
      () => Boolean(this.person()?.mainPerson),
      this.kindLocked,
    ),
  );
  /** Only what differs from the stored customer is sent. */
  private readonly changes = computed<PersonFields>(() => {
    const customer = this.person();
    return customer
      ? changedFields(personFields(draftOf(customer)), personFields(this.draft()))
      : {};
  });
  protected readonly dirty = computed(() => Object.keys(this.changes()).length > 0);
  protected readonly language = new CustomerLanguages();
  protected readonly name = personName;
  protected readonly stateOf = personState;
  protected readonly stateLabel = personStateLabel;
  protected readonly invitation = personInvitation;
  protected readonly invitedAt = personInvitedAt;
  protected readonly tones = PERSON_TONES;
  protected readonly failure = signal<string | null>(null);
  /**
   * A save was refused for an old revision or a customer who is gone: the input stays, and nothing is sent until the
   * customer is read again.
   */
  protected readonly outdated = signal(false);
  /** The input a save sent, until its answer is in the form: what was typed since then stays. */
  private sent: PersonDraft | null = null;
  /** What the server said about the address; it is over once the address is another one. */
  protected readonly taken = linkedSignal<TakenAddress | null>(() => {
    this.fields.email().value();
    return null;
  });
  /** The stored fields the form was last filled from, per visit: a new revision with the same ones leaves it alone. */
  private adopted: string | null = null;
  protected readonly addresses = viewChild(PersonAddresses);
  protected readonly personShown = computed(
    () => this.person()?.kind === 'person' || !this.company() || !!this.changes().mainPerson,
  );
  protected readonly contacts = viewChild(PersonContacts);

  /** The question before a company becomes a private customer (R-31-133). */
  protected readonly turning = signal(false);
  protected readonly kindLabels = CUSTOMER_KIND_LABELS;
  private readonly lang = toSignal(inject(TranslocoService).langChanges$);
  protected readonly kinds = computed(() => {
    this.lang();
    return personKindOptions(key => this.text.translate(key));
  });
  /** What the form shows as a company: the chosen kind, so its fields appear with the choice. */
  protected readonly company = computed(() => this.draft().kind === 'company');
  protected readonly action = signal<PersonAction>('trash');
  protected readonly confirming = signal(false);
  protected readonly ending = signal(false);
  protected readonly inviting = signal(false);
  protected readonly leaving = signal(false);
  private stayed = false;
  /** Why the last export did not come: seconds to wait, or `failed`. */
  protected readonly exportRefused = signal<number | 'failed' | null>(null);
  /** What the last file does not hold. */
  protected readonly exportMissing = signal<LeftOut | null>(null);
  /**
   * The question before the file of a company, and before the one of a private customer who has changed since the
   * page was read. Only the customer it names is downloaded.
   */
  protected readonly exportAsked = signal(false);
  protected readonly exportQuestion = signal<{
    readonly customer: PersonCustomer;
    readonly count: number;
  } | null>(null);
  /** The customer changed between the question and the download, so it is asked again. */
  protected readonly exportChanged = signal(false);
  private decide: ((answer: boolean) => void) | null = null;
  /** Customers and the customer area are on: only then there is something to do with an account. */
  protected readonly area = computed(
    () =>
      this.customerModel.accounts() &&
      this.modules.active('customers') &&
      this.modules.active('customer_account'),
  );
  /** Settles when the leave question has closed and given the focus back to the button that opened it. */
  private left: Promise<void> = Promise.resolve();
  private settleLeft: (() => void) | null = null;
  /** Counts the customers this page showed one after the other: an answer belongs to the visit that sent it. */
  private readonly visit = signal(0);
  /** The visit whose request runs: a save for one customer does not lock the page of the next one. */
  private readonly busyVisit = signal<number | null>(null);
  protected readonly busy = computed(() => this.busyVisit() === this.visit());
  /** The visit whose export runs. It locks nothing but its own button. */
  private readonly exportingVisit = signal<number | null>(null);
  protected readonly exporting = computed(() => this.exportingVisit() === this.visit());
  /** One write of this visit at a time: the form, the actions and the address book lock each other. */
  protected readonly writing = computed(
    () =>
      this.busy() ||
      !!this.colleagues()?.busy() ||
      (this.addresses()?.busy() ?? false) ||
      (this.contacts()?.busy() ?? false),
  );
  private focusWanted = false;
  protected readonly actions = computed(() => {
    const person = this.accountTarget();
    return person
      ? personActions(person, this.area(), this.customerModel.pages()).filter(
          action =>
            this.session.can(PERSON_ACTIONS[action]) &&
            (!isInvitation(action) ||
              person.kind !== 'company' ||
              this.colleagues()?.entries().length === 1),
        )
      : [];
  });
  /** A company keeps the actions on an account at its contact person. */
  private readonly headed = computed(() => {
    const company = this.person()?.kind === 'company';
    return this.actions().filter(action => !company || !isAccountAction(action));
  });
  /** An invitation comes first on the page; what shuts the account or takes the customer away comes last. */
  protected readonly invitations = computed(() => this.headed().filter(isInvitation));
  protected readonly endings = computed(() =>
    this.headed().filter(action => !isInvitation(action)),
  );
  protected readonly accountActions = computed(() =>
    this.person()?.kind === 'company' ? this.actions().filter(isAccountAction) : [],
  );
  protected readonly editable = computed(
    () =>
      this.modules.active('customers') &&
      this.person()?.status === 'active' &&
      this.session.can('customers.write'),
  );
  protected disabled(action: PersonOffer): boolean {
    return personActionDisabled(action, this.modules.active('customers'));
  }
  /** Only an active account has sessions to end; an invited customer would lose the invitation instead. */
  protected endable(customer: PersonCustomer): boolean {
    return (
      this.editable() &&
      customer.mainPerson?.account === 'active' &&
      this.modules.active('customer_account')
    );
  }
  /** What the form edits; a new revision of the same customer with the same fields leaves the draft alone. */
  private readonly stored = computed(
    () => {
      const person = this.person();
      return person ? { id: person.id, draft: draftOf(person) } : null;
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  constructor() {
    const label = inject(AdminPageLabel);
    effect(() => {
      const current = !this.page.isLoading() && !this.page.error() ? this.person() : null;
      label.set(current ? personName(current) : null);
    });
    this.destroy.onDestroy(() => label.set(null));
    effect(() => {
      const person = this.person();
      if (!person) return;
      untracked(() => {
        // A write to the address book or a share raises the revision and leaves these fields: what is typed stays.
        const stored = JSON.stringify([this.visit(), draftOf(person)]);
        if (this.sent || stored !== this.adopted) this.adopt(person);
        this.adopted = stored;
        if (this.focusWanted) this.keepFocus();
        this.focusWanted = false;
      });
    });
    effect(() => {
      if (!this.session.can(PERSON_ACTIONS[this.action()]))
        untracked(() => this.confirming.set(false));
      if (!this.session.can(PERSON_ACTIONS.account)) untracked(() => this.inviting.set(false));
      if (!this.session.can('customers.write')) untracked(() => this.ending.set(false));
    });
    // The router keeps this component when only the id changes: what was said about one customer must not follow
    // the user to the next one.
    effect(() => {
      this.params().get('id');
      untracked(() => {
        this.visit.update(visit => visit + 1);
        this.failure.set(null);
        this.outdated.set(false);
        this.taken.set(null);
        this.saveFailure.clear();
        this.confirming.set(false);
        this.ending.set(false);
        this.inviting.set(false);

        this.turning.set(false);
        this.exportRefused.set(null);
        this.exportMissing.set(null);
        this.exportAsked.set(false);
        this.exportQuestion.set(null);
      });
    });
  }
  private keepFocus(): void {
    afterAnswer(this.destroy, () => focusHeadingIfLost(this.host));
  }
  private readonly numberEditor = viewChild(CustomerNumber);
  protected readonly discardNumber = (): Promise<boolean> => this.ask();
  public canLeave(): boolean | Promise<boolean> {
    return this.unsaved() ? this.ask() : true;
  }
  /** Input of the customer form, or an open dialog of the address book with input or a running request. */
  private unsaved(): boolean {
    return (
      this.dirty() ||
      !!this.colleagues()?.unsaved() ||
      (this.numberEditor()?.unsaved() ?? false) ||
      (this.addresses()?.unsaved() ?? false) ||
      (this.contacts()?.unsaved() ?? false)
    );
  }
  /** The question before unsaved input is thrown away: on leaving, on reading again and before an action. */
  private ask(): Promise<boolean> {
    this.decide?.(false);
    this.leaving.set(true);
    this.left = new Promise(resolve => {
      this.settleLeft = resolve;
    });
    return new Promise(resolve => {
      this.decide = resolve;
    });
  }
  /** The stored customer fills the form. After an own save, what was typed while it ran is kept. */
  private adopt(person: PersonCustomer): void {
    const sent = this.sent;
    this.sent = null;
    const typed = this.draft();
    const stored = draftOf(person);
    this.fields().reset(stored);
    if (!sent) return;
    const kept = Object.fromEntries(
      (Object.keys(stored) as (keyof PersonDraft)[]).map(key => [
        key,
        typed[key] === sent[key] ? stored[key] : typed[key],
      ]),
    ) as unknown as PersonDraft;
    if (JSON.stringify(kept) !== JSON.stringify(stored)) this.draft.set(kept);
  }
  protected answer(answer: boolean): void {
    this.stayed = !answer;
    this.decide?.(answer);
    this.decide = null;
    this.leaving.set(false);
  }
  /** The leave question has closed and the focus is back on its opener. */
  protected leaveClosed(): void {
    this.settleLeft?.();
    this.settleLeft = null;
    // The answer may have come behind the question and taken the button that opened it.
    if (this.stayed) this.keepFocus();
  }
  protected unload(event: BeforeUnloadEvent): void {
    if (this.unsaved()) event.preventDefault();
  }
  /**
   * An action reads the customer again, which replaces the form, and an invitation goes to the stored address, never to
   * one that is only typed: unsaved input is asked about first.
   */
  protected async confirm(action: PersonOffer): Promise<void> {
    if (this.writing()) return;
    const open = (): void => {
      if (!this.session.can(PERSON_ACTIONS[action])) return;
      if (action === 'account') {
        this.inviting.set(true);
        return;
      }
      this.action.set(action);
      this.confirming.set(true);
    };
    if (!this.dirty()) return open();
    if (!(await this.ask())) return;
    const person = this.person();
    if (person) this.fields().reset(draftOf(person));
    // What was said about the discarded input is over. An old revision stays one until the customer is read again.
    if (!this.outdated()) {
      this.failure.set(null);
      this.taken.set(null);
    }
    // Both dialogs must not change in one render: the action dialog would take "Discard changes" as the element to
    // give the focus back to. It opens once the leave question has closed.
    const visit = this.visit();
    await this.left;
    if (!this.destroy.destroyed && visit === this.visit()) open();
  }
  protected changed(outcome: PersonOperationOutcome): void {
    if (outcome.action === 'delete') {
      void this.router.navigate(['/customers'], {
        queryParams: { ...this.back.params, view: 'trash' },
      });
      return;
    }
    this.acted();
  }
  /** The stored customer is another one now: it is read again. */
  protected acted(): void {
    // Typed after the action began: it stays, and "Reload" asks before the form is read again.
    if (this.dirty()) {
      this.outdated.set(true);
      this.failure.set('admin.people.conflict');
      return;
    }
    this.focusWanted = true;
    this.page.reload();
  }
  /** An own write of the address book raised the revision; a later save has to name the new one. */
  protected revised(version: number): void {
    const person = this.person();
    if (person && version > person.version) this.page.set({ ...person, version });
  }
  protected shared(person: PersonCustomer): void {
    // The route may name the next customer while this page has not rendered it yet.
    if (person.id !== this.params().get('id')) return;
    const shown = this.person();
    // The higher revision wins: an answer older than the page says nothing any more.
    if (shown && person.version < shown.version) return;
    // Somebody else changed the fields as well: what is typed stays, and "Reload" asks before the form is read again.
    if (shown && this.dirty() && !sameFields(shown, person)) {
      this.outdated.set(true);
      this.failure.set('admin.people.conflict');
      return;
    }
    this.page.set(person);
  }
  /** Reads the customer again, which replaces the form: unsaved input is asked about first. */
  protected async reload(): Promise<void> {
    if (this.unsaved() && !(await this.ask())) return;
    this.adopted = null;
    this.failure.set(null);
    this.outdated.set(false);
    this.taken.set(null);
    this.page.reload();
  }
  /** What the file of a company holds, for no, one and several contact persons. */
  protected exportText(count: number): string {
    const texts = { 0: 'exportCompanyNone', 1: 'exportCompanyOne' } as Record<number, string>;
    return this.text.translate(`admin.people.contactPerson.${texts[count] ?? 'exportCompany'}`, {
      count,
    });
  }
  /** The file of a company holds everybody in it: staff have to know that before every download. */
  protected async askExport(customer: PersonCustomer): Promise<void> {
    if (this.exporting()) return;
    this.exportChanged.set(false);
    const book = this.colleagues()?.book();
    if (customer.kind === 'company' && book?.version === customer.version) {
      this.exportQuestion.set({ customer, count: book.total });
      this.exportAsked.set(true);
      return;
    }
    await this.download(customer, customer.kind === 'company' ? 'first' : 'confirmed');
  }
  /** The question about one contact person ended, because the company is a private customer by now. */
  protected async askAnew(customer: PersonCustomer): Promise<void> {
    await this.download(customer, 'again');
  }
  /**
   * `confirmed`: staff saw this very record. If it is another one by now, the question comes back with the new record,
   * and nothing is saved before staff confirm that one. `first` and `again` only ask, `again` after a change.
   */
  protected async download(
    person: PersonCustomer,
    asked: 'confirmed' | 'first' | 'again' = 'confirmed',
  ): Promise<void> {
    this.exportAsked.set(false);
    if (this.exporting()) return;
    const generation = this.session.generation();
    const visit = this.visit();
    const here = (): boolean => visit === this.visit() && this.params().get('id') === person.id;
    this.exportingVisit.set(visit);
    this.exportRefused.set(null);
    this.exportMissing.set(null);
    try {
      const data = asked === 'confirmed' ? await this.exported(person) : null;
      const now = data === null ? await this.current(person.id) : null;
      if (this.destroy.destroyed || generation !== this.session.generation()) return;
      if (data === null) {
        if (!here() || now === null) throw new ApiError(409);
        this.shared(now.customer);
        this.exportChanged.set(asked !== 'first');
        this.exportQuestion.set(now);
        this.exportAsked.set(true);
        return;
      }
      saveExport(this.document, data, 'customer.json');
      if (here()) this.exportMissing.set(leftOut(data));
    } catch (error: unknown) {
      if (this.destroy.destroyed || generation !== this.session.generation()) return;
      if (!here()) {
        const failed = this.text.translate('admin.customers.exportFailed');
        this.toasts.show(
          this.text.translate<string>('admin.people.failedFor', {
            name: personName(person),
            reason: failed,
          }),
          { kind: 'error' },
        );
        return;
      }
      const failure = toApiError(error);
      this.exportRefused.set(
        failure.status === 429 ? (failure.retryAfter ?? EXPORT_RETRY_SECONDS) : 'failed',
      );
      focusResult(this.host, this.destroy, '.export-refused [role]');
    } finally {
      if (this.exportingVisit() === visit) this.exportingVisit.set(null);
    }
  }
  /** The file of this very customer, null when version or kind are others by now. */
  private async exported(customer: PersonCustomer): Promise<unknown> {
    try {
      return await firstValueFrom(this.api.export(customer));
    } catch (error: unknown) {
      if (toApiError(error).code === 'version_conflict') return null;
      throw error;
    }
  }
  /** Kind and number of persons of one and the same version. */
  private async current(
    id: string,
  ): Promise<{ readonly customer: PersonCustomer; readonly count: number }> {
    const { customer, book } = await firstValueFrom(customerWithPersons(this.api, id));
    return { customer, count: book.total };
  }
  protected fieldError(field: PersonField): string | undefined {
    const key = personFieldError(this.fields, field, this.customerModel.accounts());
    return key ? this.text.translate(key) : undefined;
  }
  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.writing() || this.outdated() || !this.editable() || !this.dirty()) return;
    this.saveFailure.clear();
    this.failure.set(null);
    this.taken.set(null);
    if (this.changes().kind === 'person') {
      this.turning.set(true);
      return;
    }
    await submit(this.fields, {
      action: () => this.send(),
      onInvalid: () => focusResult(this.host, this.destroy, '[aria-invalid="true"]'),
    });
  }
  /** The question was answered with no: the company stays one, and whatever else was typed stays typed. */
  protected keepCompany(): void {
    if (!this.turning()) return;
    this.turning.set(false);
    this.fields.kind().value.set('company');
    // With nothing else changed "Save" is disabled and cannot take the focus back.
    if (!this.dirty()) focusResult(this.host, this.destroy, '.kind-field select');
  }
  protected turnPrivate(): void {
    this.turning.set(false);
    void submit(this.fields, { action: () => this.send() });
  }
  private async send(): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    const person = this.person();
    const changes = this.changes();
    const sent = this.draft();
    if (!person || Object.keys(changes).length === 0) return undefined;
    const generation = this.session.generation();
    const visit = this.visit();
    // The same customer opened again is another visit: its form was read anew and knows nothing of this save. The id
    // speaks for the moment in which the route has changed and the visit is not counted yet.
    const current = (): boolean =>
      !this.destroy.destroyed &&
      generation === this.session.generation() &&
      visit === this.visit() &&
      this.params().get('id') === person.id;
    this.busyVisit.set(visit);
    try {
      const updated = await firstValueFrom(
        adminMutation(this.api.edit(person, changes), {
          failure: this.saveFailure,
          current,
          retry: () => this.save(new Event('submit')),
        }),
      );
      if (!current()) return undefined;
      this.sent = sent;
      this.focusWanted = true;
      this.page.set(updated);
      this.toasts.show(this.text.translate('admin.customers.saved'), {
        kind: 'success',
        snackbar: true,
      });
    } catch (error: unknown) {
      // The answer belongs to the customer it was sent for; on the page of another one it says nothing.
      if (!current()) return undefined;
      if (this.saveFailure.capture(error, () => this.save(new Event('submit')))) return undefined;
      const failure = toApiError(error);
      const violations = personViolations(failure, this.fields);
      const taken = personTaken(failure);
      if (taken) this.taken.set(taken);
      else if (violations.length) {
        focusResult(this.host, this.destroy, '[aria-invalid="true"]');
        return violations;
      } else {
        this.outdated.set(personOutdated(failure));
        this.failure.set(personRefusal(failure.code, failure.status));
      }
      focusResult(this.host, this.destroy, '[role="alert"]');
    } finally {
      if (this.busyVisit() === visit) this.busyVisit.set(null);
    }
    return undefined;
  }
}
