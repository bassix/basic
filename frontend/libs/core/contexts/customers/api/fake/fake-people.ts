import { Injectable, InjectionToken, inject } from '@angular/core';
import { map, type Observable } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import {
  type AccountTarget,
  type AddressRole,
  type CompanyPerson,
  type CompanyPersonResult,
  type CompanyPersons,
  type ConfirmedCustomer,
  type ContactBook,
  type ContactFields,
  type ContactPerson,
  type ContactPersonFields,
  type CustomerCapabilities,
  type CustomerContact,
  type CustomerModel,
  PeopleApi,
  type PersonAction,
  type PersonAddress,
  type PersonAddressBook,
  type PersonCustomer,
  type PersonFields,
  type PersonInvitation,
  type PersonMentions,
  type PersonPage,
  type PersonPostal,
  type PersonQuery,
  type PersonResult,
  type PersonRevision,
  type PersonShare,
  personName,
  type RecordCustomerName,
  type RecordKind,
  type RelatedAddress,
} from '../people';

const CONTACT_MAX = 100;
const PERSON_MAX = 50;
/** As the API stores a contact detail: without a label the member is `null`. */
const stored = (
  contact: ContactFields,
): Omit<ContactFields, 'label'> & { label: string | null } => ({
  ...contact,
  value: contact.kind === 'email' ? contact.value : contact.value.replace(/[/.]/gu, ' ').trim(),
  label: contact.label || null,
});

/** The model the fake installation serves; the accounts of today unless a test or a demo chooses the person model. */
export const FAKE_CUSTOMER_MODEL = new InjectionToken<CustomerModel>('FAKE_CUSTOMER_MODEL', {
  factory: () => 'account',
});

/** An in-memory directory of customers with the same address, revision and trash rules as the HTTP adapter. */
@Injectable()
export class FakePeopleApi extends PeopleApi {
  public readonly source = FAKE_API_MARKER;
  public people: PersonCustomer[] = [];
  public customerArea = true;
  public customerAccountPages = false;
  private readonly options = inject(FAKE_API_OPTIONS);
  private readonly served = inject(FAKE_CUSTOMER_MODEL);
  private readonly colleagues = new Map<string, ContactPerson[]>();
  private sequence = 0;
  private addressSequence = 0;
  private personSequence = 0;
  private contactSequence = 0;
  public readonly books = new Map<string, PersonAddress[]>();
  public readonly contactBooks = new Map<string, CustomerContact[]>();
  /** What the other areas hold, by customer id; a test or a demo fills it. */
  public readonly records = new Map<string, readonly RelatedAddress[]>();
  /** The customer of a record, by `kind/id`. */
  public readonly recordCustomers = new Map<string, RecordCustomerName>();
  /** The state an account had before its deactivation. */
  private readonly before = new Map<string, ContactPerson['account']>();
  /** When a customer was last told that their account works again. */
  private readonly notified = new Map<string, number>();

  public model(): Observable<CustomerCapabilities> {
    return fakeResponse(
      {
        model: this.served,
        customerArea: this.customerArea,
        customerAccountPages: this.customerAccountPages,
      },
      this.options,
    );
  }
  public page(query: PersonQuery): Observable<PersonPage> {
    const search = query.search?.trim().toLowerCase() ?? '';
    const found = this.people
      .map(customer => {
        if (!this.customerArea || customer.kind !== 'company' || customer.mainPerson?.account)
          return customer;
        const accountHolder = this.members(customer).find(person => !!person.account);
        return accountHolder ? { ...customer, accountHolder } : customer;
      })
      .filter(
        customer =>
          (!query.locale || query.locale === customer.mainPerson?.locale) &&
          (!query.kind || query.kind === customer.kind) &&
          this.haystack(customer).includes(search),
      );
    const account = (customer: PersonCustomer): boolean =>
      !!(customer.accountHolder ?? customer.mainPerson)?.account;
    const counts = { all: 0, guest: 0, account: 0, trash: 0 };
    for (const customer of found) {
      if (customer.status === 'trash') counts.trash += 1;
      else {
        counts.all += 1;
        counts[account(customer) ? 'account' : 'guest'] += 1;
      }
    }
    const items = found.filter(customer =>
      query.view === 'trash'
        ? customer.status === 'trash'
        : customer.status !== 'trash' &&
          (query.view === undefined || (query.view === 'guest') === !account(customer)),
    );
    const value = (customer: PersonCustomer): string =>
      query.sort === 'number'
        ? (customer.customerNumber ?? '')
        : query.sort === 'name'
          ? (customer.companyName ?? customer.mainPerson?.lastName ?? personName(customer))
          : query.sort === 'email'
            ? (customer.mainPerson?.email ?? '')
            : query.sort === 'lastLogin'
              ? ((customer.accountHolder ?? customer.mainPerson)?.lastLoginAt ?? '')
              : customer.createdAt;
    items.sort(
      (a, b) =>
        (query.sort === 'lastLogin' ? Number(!value(a)) - Number(!value(b)) : 0) ||
        (query.direction === 'desc' ? -1 : 1) * value(a).localeCompare(value(b)) ||
        a.id.localeCompare(b.id),
    );
    return fakeResponse(
      {
        model: 'person' as const,
        items: items.slice((query.page - 1) * query.size, query.page * query.size),
        total: items.length,
        page: query.page,
        size: query.size,
        pages: Math.max(1, Math.ceil(items.length / query.size)),
        counts,
      },
      this.options,
    );
  }
  public one(id: string): Observable<PersonCustomer> {
    const customer = this.people.find(customer => customer.id === id);
    return customer
      ? fakeResponse(customer, this.options)
      : fakeFailure(new ApiError(404), this.options);
  }
  public correctNumber(
    revision: PersonRevision,
    legacy: boolean,
    customerNumber: string,
  ): Observable<null> {
    const current = this.people.find(
      item => item.id === revision.id && (item.owner === 'legacy') === legacy,
    );
    if (current?.version !== revision.version) return this.stale();
    this.people = this.people.map(item =>
      item === current ? { ...item, customerNumber, version: item.version + 1 } : item,
    );
    return fakeResponse(null, this.options);
  }
  public create(fields: PersonFields): Observable<PersonCustomer> {
    const holder = this.holder(fields.mainPerson?.email);
    if (holder) return this.exists(holder);
    return fakeResponse(this.add(fields), this.options);
  }
  public invite(invitation: PersonInvitation): Observable<PersonRevision> {
    const holder = this.holder(invitation.mainPerson.email);
    if (holder) return this.exists(holder);
    const added = this.add(invitation);
    return this.change(added, customer => this.invited(customer, invitation.share));
  }
  public inviteExisting(revision: AccountTarget, share: boolean): Observable<PersonRevision> {
    const current = this.addressed(revision.id, revision.personId);
    if (!current || current.status === 'trash') return fakeFailure(new ApiError(404), this.options);
    if (current.version !== revision.version) return this.stale();
    if (
      this.members(current).length > 1 ||
      current.mainPerson?.account !== null ||
      !current.mainPerson.email
    )
      return this.refused();
    return this.change(revision, customer => this.invited(customer, share));
  }
  public edit(revision: PersonRevision, fields: PersonFields): Observable<PersonCustomer> {
    const current = this.people.find(customer => customer.id === revision.id);
    if (!current || current.status === 'trash') return fakeFailure(new ApiError(404), this.options);
    const before = current.mainPerson;
    const sent = fields.mainPerson ?? {};
    const email = sent.email === null ? null : sent.email?.trim().toLowerCase();
    // As the API: once an account was accepted, an address in the change is refused, also the same value.
    if (email !== undefined && before && before.account !== null && before.account !== 'invited')
      return fakeFailure(
        new ApiError(422, {
          code: 'validation',
          violations: [{ field: 'email', code: 'has_account' }],
        }),
        this.options,
      );
    // As the API: the revision is compared before the holder of the address is looked up.
    if (current.version !== revision.version) return this.stale();
    if (email !== undefined && email !== before?.email) {
      const holder = this.holder(email);
      if (holder) return this.exists(holder);
    }
    const kind = fields.kind ?? current.kind;
    // As the API: only a company with a contact person becomes a private customer.
    if (
      kind === 'person' &&
      current.kind === 'company' &&
      (this.members(current).length !== 1 ||
        (!(email === undefined ? before?.email : email) &&
          (before?.account ||
            !(sent.lastName === undefined ? before?.lastName : sent.lastName)?.trim())))
    )
      return this.refused();
    const companyName =
      kind === 'person'
        ? null
        : fields.companyName === undefined
          ? current.companyName
          : fields.companyName;
    const vatId =
      kind === 'person' ? null : fields.vatId === undefined ? current.vatId : fields.vatId;
    const company =
      kind !== current.kind || companyName !== current.companyName || vatId !== current.vatId;
    const named = (['firstName', 'lastName', 'locale'] as const).some(
      field => sent[field] !== undefined && sent[field] !== before?.[field],
    );
    const moved = !!before && email !== undefined && email !== before.email;
    const added = !before && Object.values(sent).some(value => value);
    // As the API: a change without a difference writes nothing and keeps the revision.
    if (
      !company &&
      !named &&
      !moved &&
      !added &&
      (sent.function === undefined || sent.function === before?.function)
    )
      return fakeResponse(current, this.options);
    let person = before;
    if (added) person = this.person(sent);
    else if (before)
      person = {
        ...before,
        ...sent,
        email: email === undefined ? before.email : email,
        profileSource: named ? 'staff' : before.profileSource,
        sharedAt: named || moved ? null : before.sharedAt,
        verifiedAt: moved ? null : before.verifiedAt,
        // The invitation went to the old address and its link ends with it.
        invitationDelivery:
          moved && before.account === 'invited' ? 'cancelled' : before.invitationDelivery,
      };
    // As the API: a new contact person or address withdraws everything shared before (R-31-132).
    if (moved || added) this.withdraw(current.id);
    return this.change(revision, customer => ({
      ...customer,
      kind,
      companyName,
      vatId,
      source: company ? 'staff' : customer.source,
      sharedAt: company || moved || added ? null : customer.sharedAt,
      mainPerson: person,
    }));
  }
  private members(customer: PersonCustomer): ContactPerson[] {
    return [
      ...(customer.mainPerson ? [customer.mainPerson] : []),
      ...(this.colleagues.get(customer.id) ?? []),
    ];
  }
  private member(customer: PersonCustomer, person: ContactPerson): CompanyPerson {
    const main = customer.mainPerson?.id === person.id;
    return {
      ...person,
      function: person.function ?? null,
      main,
      actions:
        customer.status === 'trash' ? [] : main ? ['edit', 'delete'] : ['edit', 'main', 'delete'],
    };
  }
  public persons(id: string): Observable<CompanyPersons> {
    return this.one(id).pipe(
      map(customer => {
        const items = this.members(customer).map(person => this.member(customer, person));
        return { items, total: items.length, max: PERSON_MAX, version: customer.version };
      }),
    );
  }
  public addPerson(
    customer: PersonRevision,
    fields: ContactPersonFields,
  ): Observable<CompanyPersonResult> {
    return this.writePerson(customer, undefined, fields);
  }
  public editPerson(
    customer: PersonRevision,
    personId: string,
    fields: ContactPersonFields,
  ): Observable<CompanyPersonResult> {
    return this.writePerson(customer, personId, fields);
  }
  public makeMain(customer: PersonRevision, personId: string): Observable<CompanyPersonResult> {
    return this.writePerson(customer, personId, {}, true);
  }
  private writePerson(
    revision: PersonRevision,
    personId: string | undefined,
    fields: ContactPersonFields,
    promote = false,
  ): Observable<CompanyPersonResult> {
    const customer = this.people.find(item => item.id === revision.id);
    if (!customer || customer.status === 'trash')
      return fakeFailure(new ApiError(404), this.options);
    const members = this.members(customer);
    const before = members.find(person => person.id === personId);
    if (personId !== undefined && !before) return fakeFailure(new ApiError(404), this.options);
    if (customer.version !== revision.version) return this.stale();
    if (customer.kind !== 'company') return this.refused();
    if (!before && members.length >= PERSON_MAX)
      return fakeFailure(
        new ApiError(422, {
          code: 'validation',
          violations: [{ field: 'persons', code: 'limit' }],
        }),
        this.options,
      );
    if (before && before.id === customer.mainPerson?.id) {
      return (promote ? this.one(customer.id) : this.edit(customer, { mainPerson: fields })).pipe(
        map(next => ({
          id: before.id,
          version: next.version,
          person: this.member(next, next.mainPerson ?? before),
        })),
      );
    }
    const person = before ? { ...before, ...fields } : this.person(fields);
    if (fields.email !== undefined && fields.email !== before?.email) {
      if (before?.account && before.account !== 'invited') return this.refused();
      const holder = this.holder(fields.email);
      if (holder) return this.exists(holder);
    }
    if (!person.email && !person.lastName) return this.refused();
    const previous = customer.mainPerson;
    const main = promote
      ? person
      : !before && previous?.account === 'invited'
        ? { ...previous, invitationDelivery: 'cancelled' as const }
        : (previous ?? person);
    this.keepOthers(customer, [...members.filter(entry => entry.id !== person.id), person], main);
    return this.change(revision, current => ({ ...current, mainPerson: main })).pipe(
      map(next => ({ id: person.id, version: next.version, person: this.member(next, person) })),
    );
  }
  /** Fake person ids increase with creation order, including for people who used to be main. */
  private keepOthers(
    customer: PersonCustomer,
    members: ContactPerson[],
    main: ContactPerson | null,
  ): void {
    this.colleagues.set(
      customer.id,
      members.filter(person => person.id !== main?.id).sort((a, b) => a.id.localeCompare(b.id)),
    );
  }
  public removePerson(revision: PersonRevision, personId: string): Observable<null> {
    const current = this.people.find(item => item.id === revision.id);
    if (!current || current.status === 'trash') return fakeFailure(new ApiError(404), this.options);
    const members = this.members(current);
    if (!members.some(person => person.id === personId))
      return fakeFailure(new ApiError(404), this.options);
    if (current.version !== revision.version) return this.stale();
    if (current.kind === 'person') return this.refused();
    const remaining = members.filter(person => person.id !== personId);
    const mainPerson = remaining[0] ?? null;
    this.keepOthers(current, remaining, mainPerson);
    this.contactBooks.set(
      current.id,
      (this.contactBooks.get(current.id) ?? []).filter(item => item.personId !== personId),
    );
    return this.change(revision, customer => ({ ...customer, mainPerson })).pipe(map(() => null));
  }
  public act(
    revision: AccountTarget,
    action: PersonAction,
    notify = false,
  ): Observable<PersonRevision | null> {
    const account = action === 'deactivate' || action === 'reactivate' || action === 'invite';
    const current = account
      ? this.addressed(revision.id, revision.personId)
      : this.people.find(customer => customer.id === revision.id);
    if (!current) return fakeFailure(new ApiError(404), this.options);
    if (action === 'deactivate' || action === 'reactivate' || action === 'invite') {
      if (current.status === 'trash') return fakeFailure(new ApiError(404), this.options);
      if (current.version !== revision.version) return this.stale();
      const next = this.accountAfter(current, action);
      if (next === null) return this.refused();
      const wait = this.mailWait(current, action, notify);
      if (wait > 0)
        return fakeFailure(
          new ApiError(429, {
            code: 'rate_limited',
            retryAfter: wait,
            violations: [{ field: 'mail', code: 'recent' }],
          }),
          this.options,
        );
      this.told(next, action, notify);
      return this.change(revision, stored => {
        if (stored.mainPerson?.id === next.mainPerson?.id) return next;
        this.keepOthers(
          stored,
          this.members(stored).map(person =>
            next.mainPerson?.id === person.id ? next.mainPerson : person,
          ),
          stored.mainPerson,
        );
        return stored;
      });
    }
    if (current.version !== revision.version) return this.stale();
    if ((action === 'trash') === (current.status === 'trash'))
      return fakeFailure(new ApiError(409, { code: 'state_conflict' }), this.options);
    if (action === 'delete') {
      this.people = this.people.filter(person => person.id !== current.id);
      return fakeResponse(null, this.options);
    }
    return this.change(revision, person => ({
      ...person,
      status: action === 'trash' ? 'trash' : 'active',
      trashedAt: action === 'trash' ? new Date().toISOString() : null,
    }));
  }
  public endSessions(id: string, personId: string): Observable<null> {
    const current = this.addressed(id, personId);
    if (current?.status !== 'active') return fakeFailure(new ApiError(404), this.options);
    if (current.mainPerson?.account !== 'active') return this.refused();
    return fakeResponse(null, this.options);
  }
  public bulk(
    items: readonly PersonRevision[],
    action: PersonAction,
    notify = false,
  ): Observable<readonly PersonResult[]> {
    const results = items.map((item): PersonResult => {
      const current = this.people.find(person => person.id === item.id);
      if (!current) return { id: item.id, status: 'failed', code: 'not_found' };
      if (action === 'deactivate' || action === 'reactivate' || action === 'invite') {
        const idle = this.idle(current, action);
        if (idle !== null) return { id: item.id, status: 'skipped', code: idle };
        const next = this.accountAfter(current, action);
        if (current.version !== item.version || next === null)
          return {
            id: item.id,
            status: 'failed',
            code: next === null ? 'state_conflict' : 'version_conflict',
          };
        const wait = this.mailWait(current, action, notify);
        if (wait > 0) return { id: item.id, status: 'skipped', code: 'notified', retryAfter: wait };
        this.told(next, action, notify);
        this.replace({ ...next, version: current.version + 1 });
        return { id: item.id, status: 'ok' };
      }
      if (current.version !== item.version)
        return { id: item.id, status: 'failed', code: 'version_conflict' };
      if ((action === 'trash') === (current.status === 'trash'))
        return { id: item.id, status: 'failed', code: 'state_conflict' };
      this.people =
        action === 'delete'
          ? this.people.filter(person => person.id !== current.id)
          : this.people.map(person =>
              person.id === current.id
                ? {
                    ...person,
                    status: action === 'trash' ? ('trash' as const) : ('active' as const),
                    trashedAt: action === 'trash' ? new Date().toISOString() : null,
                    version: person.version + 1,
                  }
                : person,
            );
      return { id: item.id, status: 'ok' };
    });
    return fakeResponse(results, this.options);
  }
  public related(id: string): Observable<readonly RelatedAddress[]> {
    return fakeResponse(this.records.get(id) ?? [], this.options);
  }
  public customerFor(kind: RecordKind, id: string): Observable<RecordCustomerName | null> {
    return fakeResponse(this.recordCustomers.get(`${kind}/${id}`) ?? null, this.options);
  }
  public export(customer: ConfirmedCustomer): Observable<unknown> {
    return this.unseen(customer) ?? this.one(customer.id);
  }
  private unseen({ id, version, kind }: ConfirmedCustomer): Observable<never> | null {
    const current = this.people.find(item => item.id === id);
    return version === current?.version && kind === current.kind
      ? null
      : fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
  }
  /** The API also finds the name in texts; the fake knows the recipients of the addresses. */
  public mentions(id: string, personId: string): Observable<PersonMentions> {
    const customer = this.people.find(item => item.id === id);
    const person = customer && this.members(customer).find(item => item.id === personId);
    if (!person) return fakeFailure(new ApiError(404), this.options);
    const name = personName({ mainPerson: person });
    const items = (this.books.get(id) ?? [])
      .map(address => ({ id: address.id, value: personName({ mainPerson: address }) }))
      .filter(address => address.value === name)
      .map(address => ({
        ...address,
        place: 'address' as const,
        field: 'recipient',
        cleared: true,
      }));
    const free = [
      { place: 'person' as const, id: personId, value: person.function ?? '', shared: false },
      { place: 'company' as const, id: null, value: customer.companyName ?? '', shared: false },
      ...items.map(({ place, id: address, value }) => ({
        place,
        id: address,
        value,
        shared: false,
      })),
    ].filter(entry => entry.value !== '');
    return fakeResponse({ items, free, leftOut: null, version: customer.version }, this.options);
  }
  public exportPerson(id: string, personId: string, version: number): Observable<unknown> {
    return (
      this.unseen({ id, version, kind: 'company' }) ??
      this.persons(id).pipe(map(({ items }) => items.find(item => item.id === personId)))
    );
  }
  public addresses(id: string): Observable<PersonAddressBook> {
    const customer = this.people.find(customer => customer.id === id);
    if (!customer) return fakeFailure(new ApiError(404), this.options);
    const items = this.books.get(id) ?? [];
    return fakeResponse(
      { items, total: items.length, max: 50, shareMax: 1000, version: customer.version },
      this.options,
    );
  }
  public contacts(id: string): Observable<ContactBook> {
    const customer = this.people.find(customer => customer.id === id);
    if (!customer) return fakeFailure(new ApiError(404), this.options);
    const items = this.contactBooks.get(id) ?? [];
    return fakeResponse(
      { items, total: items.length, max: CONTACT_MAX, version: customer.version },
      this.options,
    );
  }
  public addContact(
    customer: PersonRevision,
    personId: string | null,
    contact: ContactFields,
  ): Observable<unknown> {
    const owner = this.people.find(item => item.id === customer.id);
    if (
      !owner ||
      (personId !== null && !this.members(owner).some(person => person.id === personId))
    )
      return fakeFailure(new ApiError(404), this.options);
    const id = '00000000-0000-7000-b000-' + String(++this.contactSequence).padStart(12, '0');
    if ((this.contactBooks.get(customer.id)?.length ?? 0) >= CONTACT_MAX)
      return fakeFailure(
        new ApiError(422, {
          code: 'validation',
          violations: [{ field: 'contacts', code: 'limit' }],
        }),
        this.options,
      );
    const now = new Date().toISOString();
    const added = this.write(this.contactBooks, customer, items => [
      ...items,
      {
        ...stored(contact),
        id,
        personId,
        source: 'staff' as const,
        sharedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    return added.pipe(map(answer => ({ ...(answer as { version: number }), id })));
  }
  public changeContact(
    customer: PersonRevision,
    contactId: string,
    contact: ContactFields,
  ): Observable<unknown> {
    return this.write(
      this.contactBooks,
      customer,
      items =>
        items.map(item =>
          item.id === contactId
            ? { ...item, ...stored(contact), source: 'staff' as const, sharedAt: null }
            : item,
        ),
      contactId,
    );
  }
  public removeContact(customer: PersonRevision, contactId: string): Observable<unknown> {
    return this.write(
      this.contactBooks,
      customer,
      items => items.filter(item => item.id !== contactId),
      contactId,
    ).pipe(map(() => null));
  }
  public addAddress(person: PersonRevision, postal: PersonPostal): Observable<unknown> {
    const id = '00000000-0000-7000-a000-' + String(++this.addressSequence).padStart(12, '0');
    const added = this.write(this.books, person, items => {
      const now = new Date().toISOString();
      const first = items.length === 0;
      return [
        ...items,
        {
          ...postal,
          id,
          isDefaultBilling: first,
          isDefaultShipping: first,
          source: 'staff' as const,
          sharedAt: null,
          createdAt: now,
          updatedAt: now,
        },
      ];
    });
    // As the API: an add names the new address.
    return added.pipe(map(answer => ({ ...(answer as { version: number }), id })));
  }
  public changeAddress(
    person: PersonRevision,
    addressId: string,
    postal: PersonPostal,
  ): Observable<unknown> {
    return this.write(
      this.books,
      person,
      items =>
        items.map(item =>
          item.id === addressId
            ? { ...item, ...postal, source: 'staff' as const, sharedAt: null }
            : item,
        ),
      addressId,
    );
  }
  public removeAddress(person: PersonRevision, addressId: string): Observable<unknown> {
    const removal = this.write(
      this.books,
      person,
      items => {
        const removed = items.find(item => item.id === addressId);
        const rest = items.filter(item => item.id !== addressId);
        // As the API: the oldest the customer sees, only without one the oldest of all.
        const next = rest.find(item => item.source === 'customer' || item.sharedAt) ?? rest[0];
        return rest.map(item => ({
          ...item,
          isDefaultBilling:
            item.isDefaultBilling || (item === next && removed?.isDefaultBilling === true),
          isDefaultShipping:
            item.isDefaultShipping || (item === next && removed?.isDefaultShipping === true),
        }));
      },
      addressId,
    );
    // As the API: a removal answers without a body.
    return removal.pipe(map(() => null));
  }
  public defaultAddress(
    person: PersonRevision,
    addressId: string,
    role: AddressRole,
  ): Observable<unknown> {
    const flag = role === 'billing' ? 'isDefaultBilling' : 'isDefaultShipping';
    return this.write(
      this.books,
      person,
      items => items.map(item => ({ ...item, [flag]: item.id === addressId })),
      addressId,
    );
  }
  public share(revision: PersonRevision, what: PersonShare): Observable<PersonCustomer> {
    const now = new Date().toISOString();
    const current = this.people.find(item => item.id === revision.id);
    if (!current || current.status === 'trash') return fakeFailure(new ApiError(404), this.options);
    if (current.version !== revision.version) return this.stale();
    this.books.set(
      revision.id,
      (this.books.get(revision.id) ?? []).map(item =>
        what.addressIds.includes(item.id) && item.source === 'staff'
          ? { ...item, sharedAt: now }
          : item,
      ),
    );
    this.contactBooks.set(
      revision.id,
      (this.contactBooks.get(revision.id) ?? []).map(item =>
        what.contactIds.includes(item.id) && item.source === 'staff'
          ? { ...item, sharedAt: now }
          : item,
      ),
    );
    return this.change(revision, customer => ({
      ...customer,
      sharedAt: what.company ? now : customer.sharedAt,
      mainPerson:
        customer.mainPerson && what.personIds.includes(customer.mainPerson.id)
          ? { ...customer.mainPerson, sharedAt: now }
          : customer.mainPerson,
    }));
  }
  private write<T extends { readonly id: string }>(
    books: Map<string, T[]>,
    revision: PersonRevision,
    update: (items: T[]) => T[],
    entryId?: string,
  ): Observable<unknown> {
    const current = this.people.find(item => item.id === revision.id);
    const items = books.get(revision.id) ?? [];
    if (!current || current.status === 'trash' || (entryId && !items.some(i => i.id === entryId)))
      return fakeFailure(new ApiError(404), this.options);
    if (current.version !== revision.version) return this.stale();
    books.set(revision.id, update(items));
    this.people = this.people.map(item =>
      item.id === revision.id ? { ...item, version: item.version + 1 } : item,
    );
    return fakeResponse({ version: current.version + 1 }, this.options);
  }
  private haystack(customer: PersonCustomer): string {
    return [
      customer.companyName,
      customer.customerNumber,
      customer.vatId,
      ...this.members(customer).flatMap(person => [
        `${person.firstName ?? ''} ${person.lastName ?? ''}`,
        person.email,
      ]),
      ...(this.contactBooks.get(customer.id) ?? []).map(contact => contact.value),
    ]
      .filter(Boolean)
      .join('\n')
      .toLowerCase();
  }
  private holder(email: string | null | undefined): PersonCustomer | undefined {
    const address = email?.trim().toLowerCase();
    return address
      ? this.people.find(customer =>
          this.members(customer).some(person => person.email === address),
        )
      : undefined;
  }
  /** The customer, when the named person is one of theirs. */
  private addressed(id: string, personId: string | undefined): PersonCustomer | undefined {
    const customer = this.people.find(item => item.id === id);
    if (!customer || !personId) return undefined;
    const mainPerson = this.members(customer).find(person => person.id === personId);
    return mainPerson ? { ...customer, mainPerson } : undefined;
  }
  private person(fields: ContactPersonFields): ContactPerson {
    return {
      id: '00000000-0000-7000-9100-' + String(++this.personSequence).padStart(12, '0'),
      email: fields.email?.trim() ? fields.email.trim().toLowerCase() : null,
      firstName: fields.firstName ?? null,
      lastName: fields.lastName ?? null,
      function: fields.function ?? null,
      locale: fields.locale ?? 'en',
      profileSource: 'staff',
      sharedAt: null,
      verifiedAt: null,
      account: null,
      lastLoginAt: null,
      invitedAt: null,
      invitationDelivery: null,
    };
  }
  private add(fields: PersonFields): PersonCustomer {
    const now = new Date().toISOString();
    const main = fields.mainPerson;
    const kind = fields.kind ?? 'person';
    const customer: PersonCustomer = {
      model: 'person',
      customerNumber: String(10001 + this.sequence),
      id: '00000000-0000-7000-9000-' + String(++this.sequence).padStart(12, '0'),
      kind,
      companyName: kind === 'company' ? (fields.companyName ?? null) : null,
      vatId: kind === 'company' ? (fields.vatId ?? null) : null,
      source: 'staff',
      sharedAt: null,
      status: 'active',
      trashedAt: null,
      createdAt: now,
      updatedAt: now,
      mainPerson:
        main && (main.email || main.firstName || main.lastName) ? this.person(main) : null,
      version: 1,
    };
    this.people = [...this.people, customer];
    if (fields.contacts?.length)
      this.contactBooks.set(
        customer.id,
        fields.contacts.map(contact => ({
          ...stored(contact),
          id: '00000000-0000-7000-b000-' + String(++this.contactSequence).padStart(12, '0'),
          personId: kind === 'person' ? (customer.mainPerson?.id ?? null) : null,
          source: 'staff',
          sharedAt: null,
          createdAt: now,
          updatedAt: now,
        })),
      );
    return customer;
  }
  private withdraw(id: string): void {
    this.books.set(
      id,
      (this.books.get(id) ?? []).map(item => ({ ...item, source: 'staff', sharedAt: null })),
    );
    this.contactBooks.set(
      id,
      (this.contactBooks.get(id) ?? []).map(item => ({ ...item, source: 'staff', sharedAt: null })),
    );
  }
  /** Seconds until the mail of this action is possible again, as the API counts them for each account and kind. */
  private mailWait(customer: PersonCustomer, action: PersonAction, notify: boolean): number {
    const person = customer.mainPerson;
    if (!person) return 0;
    const last =
      action === 'invite'
        ? typeof person.invitedAt !== 'string' ||
          person.invitationDelivery === 'failed' ||
          person.invitationDelivery === 'cancelled'
          ? undefined
          : Date.parse(person.invitedAt)
        : action === 'reactivate' && notify
          ? this.notified.get(customer.id)
          : undefined;
    return last === undefined ? 0 : Math.max(0, Math.ceil((last - Date.now()) / 1000) + 900);
  }
  /** Only a customer who can sign in again is told. */
  private told(customer: PersonCustomer, action: PersonAction, notify: boolean): void {
    if (action === 'reactivate' && notify && customer.mainPerson?.account === 'active')
      this.notified.set(customer.id, Date.now());
  }
  /** Why a bulk action has nothing to do for this customer, as the API names it. */
  private idle(customer: PersonCustomer, action: PersonAction): string | null {
    const account = customer.mainPerson?.account ?? null;
    if (customer.status === 'trash') return 'trash';
    if (account === null) return 'no_account';
    if (action === 'deactivate') return account === 'deactivated' ? 'deactivated' : null;
    return account === 'deactivated' ? null : 'not_deactivated';
  }
  /** The customer after an action on the account, `null` where its state does not allow the action. */
  private accountAfter(
    customer: PersonCustomer,
    action: 'deactivate' | 'reactivate' | 'invite',
  ): PersonCustomer | null {
    const person = customer.mainPerson;
    if (!person) return null;
    const of = (changes: Partial<ContactPerson>): PersonCustomer => ({
      ...customer,
      mainPerson: { ...person, ...changes },
    });
    const open = person.account === 'active' || person.account === 'invited';
    if (action === 'deactivate' && open) {
      this.before.set(person.id, person.account);
      return of({ account: 'deactivated', invitationDelivery: null });
    }
    if (action === 'reactivate' && person.account === 'deactivated') {
      const account = this.before.get(person.id) ?? 'active';
      // The deactivation ended the link, and nothing brings it back.
      return of({ account, invitationDelivery: account === 'invited' ? 'cancelled' : null });
    }
    return action === 'invite' &&
      person.account === 'invited' &&
      this.members(customer).length === 1
      ? this.invited(customer, false)
      : null;
  }
  private invited(customer: PersonCustomer, share: boolean): PersonCustomer {
    const now = new Date().toISOString();
    const person = customer.mainPerson;
    if (!person) return customer;
    if (share)
      this.contactBooks.set(
        customer.id,
        (this.contactBooks.get(customer.id) ?? []).map(item =>
          item.personId === person.id && item.source === 'staff'
            ? { ...item, sharedAt: now }
            : item,
        ),
      );
    return {
      ...customer,
      sharedAt: share && customer.source === 'staff' ? now : customer.sharedAt,
      mainPerson: {
        ...person,
        account: 'invited',
        invitedAt: now,
        invitationDelivery: 'queued',
        sharedAt: share && person.profileSource === 'staff' ? now : person.sharedAt,
      },
    };
  }
  private replace(next: PersonCustomer): void {
    this.people = this.people.map(person => (person.id === next.id ? next : person));
  }
  private change(
    revision: PersonRevision,
    update: (customer: PersonCustomer) => PersonCustomer,
  ): Observable<PersonCustomer> {
    const current = this.people.find(person => person.id === revision.id);
    if (!current) return fakeFailure(new ApiError(404), this.options);
    if (current.version !== revision.version) return this.stale();
    const next = {
      ...update(current),
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
    };
    const updated =
      next.kind === 'company' ? { ...next, personCount: this.members(next).length } : next;
    this.replace(updated);
    return fakeResponse(updated, this.options);
  }
  private refused<T>(): Observable<T> {
    return fakeFailure(new ApiError(409, { code: 'state_conflict' }), this.options);
  }
  private stale<T>(): Observable<T> {
    return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
  }
  private exists<T>(holder: PersonCustomer): Observable<T> {
    return fakeFailure(
      new ApiError(409, {
        code: 'customer_exists',
        customerId: holder.id,
        violations: [{ field: 'email', code: holder.status === 'trash' ? 'trash' : 'customer' }],
      }),
      this.options,
    );
  }
}
