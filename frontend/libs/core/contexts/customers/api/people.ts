import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { map, type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

/** The state of the sign-in of a customer; `null` on the customer means a guest without one. */
/** `unknown` is an account in a state this version does not know: still an account, with every rule for one. */
export type PersonAccountState = 'invited' | 'active' | 'deactivated' | 'unknown';

/** A private customer, or a company with a contact person of its own (plan 31, section 25). */
export const CUSTOMER_KINDS = ['person', 'company'] as const;
export type CustomerKind = (typeof CUSTOMER_KINDS)[number];

/** Who of a customer signs in: the private customer themselves, or the contact person of a company. */
export interface ContactPerson {
  readonly function?: string | null;
  readonly id: string;
  /** A person without an account may have no address; they cannot be invited then. */
  readonly email: string | null;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly locale: Locale;
  readonly profileSource: 'customer' | 'staff';
  readonly sharedAt: string | null;
  readonly verifiedAt?: string | null;
  readonly account?: PersonAccountState | null;
  readonly lastLoginAt?: string | null;
  /** When staff last sent the invitation. */
  readonly invitedAt?: string | null;
  /** What became of the newest invitation of an `invited` account; null for others and when no mail is known. */
  readonly invitationDelivery?: PersonInvitationDelivery | null;
}

export interface CompanyPerson extends ContactPerson {
  readonly function: string | null;
  readonly main: boolean;
  readonly actions: readonly ('edit' | 'main' | 'delete')[];
}

export interface CompanyPersons {
  readonly items: readonly CompanyPerson[];
  readonly total: number;
  readonly max: number;
  readonly version: number;
}

export interface CompanyPersonResult extends PersonRevision {
  readonly person: CompanyPerson;
}

/**
 * Directory rows identify the owner. A detail read under customer-records always belongs to a record.
 */
export interface PersonCustomer {
  readonly matchedPerson?: string;
  readonly directoryContact?: string;
  readonly personCount?: number;
  readonly customerNumber?: string;
  readonly owner?: 'legacy' | 'record';
  readonly actions?: readonly PersonAction[];
  readonly model: 'person';
  readonly id: string;
  readonly kind: CustomerKind;
  readonly companyName: string | null;
  readonly vatId: string | null;
  /** Who entered kind, company name and VAT id, and whether staff shared them. */
  readonly source: 'customer' | 'staff';
  readonly sharedAt: string | null;
  readonly status: 'active' | 'trash';
  readonly trashedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Directory only, when another contact holds the account. */
  readonly accountHolder?: ContactPerson;
  /** Always there for a private customer; a company may have none. */
  readonly mainPerson: ContactPerson | null;
  readonly version: number;
}
/** The state of the mail as the outbox has it; `cancelled` also when the link of the invitation was ended. */
export type PersonInvitationDelivery =
  | 'queued'
  | 'sending'
  | 'accepted'
  | 'unknown'
  | 'failed'
  | 'cancelled';
export const PERSON_VIEWS = ['all', 'guest', 'account', 'trash'] as const;
export type PersonView = (typeof PERSON_VIEWS)[number];
export const PERSON_SORTS = ['created', 'name', 'email', 'number', 'lastLogin'] as const;
export interface PersonPage {
  readonly model: 'person';
  readonly items: readonly PersonCustomer[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  readonly size: number;
  readonly counts: Readonly<Record<PersonView, number>>;
}
export interface PersonQuery {
  readonly page: number;
  readonly size: number;
  readonly search?: string;
  readonly view?: Exclude<PersonView, 'all'>;
  readonly locale?: Locale;
  readonly kind?: CustomerKind;
  readonly sort?: (typeof PERSON_SORTS)[number];
  readonly direction?: 'asc' | 'desc';
}
/**
 * The name of a customer (R-31-120): the company name, without one first and last name of the main person, without
 * these that person's e-mail address.
 */
export function personName(customer: {
  readonly companyName?: string | null;
  readonly mainPerson?: {
    readonly firstName?: string | null;
    readonly lastName?: string | null;
    readonly email?: string | null;
  } | null;
}): string {
  const person = customer.mainPerson;
  const full = [person?.firstName, person?.lastName]
    .map(part => part?.trim() ?? '')
    .filter(part => part !== '')
    .join(' ');
  return [customer.companyName?.trim(), full, person?.email].find(part => Boolean(part)) ?? '';
}
/** What staff may write of a person; a member that is absent from a change stays as it is, `null` clears it. */
export interface ContactPersonFields {
  readonly function?: string | null;
  readonly email?: string | null;
  readonly firstName?: string | null;
  readonly lastName?: string | null;
  readonly locale?: Locale;
}
export interface PersonFields {
  readonly kind?: CustomerKind;
  readonly companyName?: string | null;
  readonly vatId?: string | null;
  /** At a company without a contact person these fields add one. */
  readonly mainPerson?: ContactPersonFields;
  /** Only with a new customer, at most five: the company's at a company, otherwise the person's. */
  readonly contacts?: readonly ContactFields[];
}
/** `invite` sends the invitation of an account that waits for its password again; the first one is `inviteExisting`. */
export type PersonAction = 'trash' | 'restore' | 'delete' | 'deactivate' | 'reactivate' | 'invite';
/** What the customer sees of the details staff entered is decided with the invitation, never by default. */
export interface PersonInvitation extends PersonFields {
  readonly mainPerson: ContactPersonFields & { readonly email: string };
  readonly share: boolean;
}
export interface PersonRevision {
  readonly customerNumber?: string;
  readonly id: string;
  readonly version: number;
}
/** An action on an account names the person it belongs to (R-31-138). */
export interface AccountTarget extends PersonRevision {
  readonly personId?: string;
}
export interface PersonResult {
  readonly id: string;
  /** `skipped`: there was nothing to do for this customer, `code` says why. */
  readonly status: 'ok' | 'skipped' | 'failed';
  readonly code?: string;
  /** Seconds until the mail this row asked for is possible again. */
  readonly retryAfter?: number;
}
/** The postal value of one address of a customer; every member is a string, empty when unused. */
export interface PersonPostal {
  readonly firstName: string;
  readonly lastName: string;
  readonly company: string;
  readonly street: string;
  readonly line2: string;
  readonly postalCode: string;
  readonly city: string;
  readonly region: string;
  readonly country: string;
  readonly phone: string;
}
export interface PersonAddress extends PersonPostal {
  readonly id: string;
  readonly isDefaultBilling: boolean;
  readonly isDefaultShipping: boolean;
  /** `staff` without `sharedAt` means the customer does not see the address. */
  readonly source: 'customer' | 'staff';
  readonly sharedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export interface PersonAddressBook {
  readonly items: readonly PersonAddress[];
  readonly total: number;
  readonly max: number;
  /** How many ids one share may name. */
  readonly shareMax: number;
  /** The revision of the customer, which every write has to name. */
  readonly version: number;
}
/** Where a company names one of its contact persons outside that person's own record (issue 3050). */
export interface PersonMention {
  readonly place: 'address' | 'contactDetail' | 'person' | 'company';
  /** The address, the contact detail or the colleague; `null` for the company itself. */
  readonly id: string | null;
  readonly field: string;
  readonly value: string;
  /** The removal of the person clears it; everything else is a text that staff change themselves. */
  readonly cleared: boolean;
}
/** A text that staff typed and the export of the person does not hold (issue 3060). */
export interface PersonFreeText extends Pick<PersonMention, 'id' | 'value'> {
  /** As at a mention, `registration`, or a name a module gives. */
  readonly place: string;
  /** It may also hold data of somebody else of the company. */
  readonly shared: boolean;
}
export interface PersonMentions {
  readonly items: readonly PersonMention[];
  readonly free: readonly PersonFreeText[];
  /** What `free` leaves out: entries older than the address staff gave the person. `null` for nothing. */
  readonly leftOut: { readonly before: string; readonly records: number } | null;
  readonly version: number;
}
/** The customer a question before the export describes. The kind decides what the file holds. */
export type ConfirmedCustomer = Pick<PersonCustomer, 'id' | 'version' | 'kind'>;
export type AddressRole = 'billing' | 'shipping';
export const CONTACT_KINDS = ['email', 'phone', 'mobile', 'fax'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];
/** What a contact detail says; its owner is fixed when it is added. */
export interface ContactFields {
  readonly kind: ContactKind;
  readonly value: string;
  readonly label: string;
}
export interface CustomerContact extends Omit<ContactFields, 'label'> {
  readonly id: string;
  /** `null` without one; what is sent may be empty. */
  readonly label: string | null;
  /** `null`: of the customer, not of one person. */
  readonly personId: string | null;
  /** `staff` without `sharedAt` means the customer does not see it. */
  readonly source: 'customer' | 'staff';
  readonly sharedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export interface ContactBook {
  readonly items: readonly CustomerContact[];
  readonly total: number;
  readonly max: number;
  readonly version: number;
}
/** What staff share (R-31-131): persons by id, the company details, addresses and contact details. */
export interface PersonShare {
  readonly personIds: readonly string[];
  readonly company: boolean;
  readonly addressIds: readonly string[];
  readonly contactIds: readonly string[];
}

/** The areas whose records may carry the address of a customer. */
export type RecordKind = 'subscriber' | 'enquiry' | 'comment';
/** What one area holds under the address of a customer; a count of 100 means more than 99. */
export interface RelatedRecords {
  /** `customer`: more than one customer has the address; the count is of all of them. */
  readonly kind: RecordKind | 'customer';
  readonly count: number;
  /** The view of the area's list that holds records of the address. */
  readonly view: string;
}
/** What is held under one e-mail address of a customer: of its persons and of its contact details. */
export interface RelatedAddress {
  readonly member: string;
  readonly address: string;
  readonly items: readonly RelatedRecords[];
}
export interface RecordCustomerName {
  readonly id: string;
  readonly label: string;
}

/** Directory capability and compatibility fallback. */
export type CustomerModel = 'account' | 'person';
export interface CustomerCapabilities {
  readonly model: CustomerModel;
  readonly customerAccountPages: boolean;
  readonly customerArea?: boolean;
}

/** Private customer data never enters the transfer cache or browser persistence. */
@Injectable({ providedIn: 'root', useFactory: () => inject(HttpPeopleApi) })
export abstract class PeopleApi {
  /** Asks the list once with filters both models accept; the answer names the model. */
  public abstract model(): Observable<CustomerCapabilities>;
  public abstract page(query: PersonQuery): Observable<PersonPage>;
  public abstract one(id: string): Observable<PersonCustomer>;
  public abstract correctNumber(
    customer: PersonRevision,
    legacy: boolean,
    customerNumber: string,
  ): Observable<null>;
  public abstract create(fields: PersonFields): Observable<PersonCustomer>;
  public abstract edit(customer: PersonRevision, fields: PersonFields): Observable<PersonCustomer>;
  public abstract persons(id: string): Observable<CompanyPersons>;
  public abstract addPerson(
    customer: PersonRevision,
    fields: ContactPersonFields,
  ): Observable<CompanyPersonResult>;
  public abstract editPerson(
    customer: PersonRevision,
    personId: string,
    fields: ContactPersonFields,
  ): Observable<CompanyPersonResult>;
  public abstract makeMain(
    customer: PersonRevision,
    personId: string,
  ): Observable<CompanyPersonResult>;
  /** One contact person of a company goes, with everything kept about them; needs a fresh password. */
  public abstract removePerson(customer: PersonRevision, personId: string): Observable<null>;
  /** Where the company names this person; needs the right to change customers. */
  public abstract mentions(id: string, personId: string): Observable<PersonMentions>;
  /**
   * What is stored about one contact person of a company alone, on the same allowance and with the same `version` as
   * `export`. A private customer has no such file, so one gives 409 (issue 3050).
   */
  public abstract exportPerson(id: string, personId: string, version: number): Observable<unknown>;
  /** `notify` tells a customer whose account is opened again; every other action ignores it. */
  public abstract act(
    customer: AccountTarget,
    action: PersonAction,
    notify?: boolean,
  ): Observable<PersonRevision | null>;
  public abstract bulk(
    items: readonly PersonRevision[],
    action: PersonAction,
    notify?: boolean,
  ): Observable<readonly PersonResult[]>;
  /**
   * Everything kept about the customer; five an hour for each staff account, then 429. Version and kind are those of
   * the question on the screen, so they come in one: a customer that has changed since, or is of another kind, gives
   * no file but 409 `version_conflict` (issue 3060).
   */
  public abstract export(customer: ConfirmedCustomer): Observable<unknown>;
  public abstract addresses(id: string): Observable<PersonAddressBook>;
  public abstract addAddress(person: PersonRevision, postal: PersonPostal): Observable<unknown>;
  public abstract changeAddress(
    person: PersonRevision,
    addressId: string,
    postal: PersonPostal,
  ): Observable<unknown>;
  public abstract removeAddress(person: PersonRevision, addressId: string): Observable<unknown>;
  public abstract defaultAddress(
    person: PersonRevision,
    addressId: string,
    role: AddressRole,
  ): Observable<unknown>;
  public abstract contacts(id: string): Observable<ContactBook>;
  /** `personId` null: the contact detail is the customer's. */
  public abstract addContact(
    customer: PersonRevision,
    personId: string | null,
    contact: ContactFields,
  ): Observable<unknown>;
  public abstract changeContact(
    customer: PersonRevision,
    contactId: string,
    contact: ContactFields,
  ): Observable<unknown>;
  public abstract removeContact(customer: PersonRevision, contactId: string): Observable<unknown>;
  public abstract share(customer: PersonRevision, what: PersonShare): Observable<PersonCustomer>;
  /** A customer nobody has entered yet, with an account that waits for its password; needs a fresh password. */
  public abstract invite(invitation: PersonInvitation): Observable<PersonRevision>;
  /** The same for a customer without an account. */
  public abstract inviteExisting(
    customer: AccountTarget,
    share: boolean,
  ): Observable<PersonRevision>;
  /** Ends every session and remembered device of the customer's account; needs a fresh password. */
  public abstract endSessions(id: string, personId: string): Observable<null>;
  /** One group for each address, with only the areas the viewer may read and that hold something. */
  public abstract related(id: string): Observable<readonly RelatedAddress[]>;
  /** The customer with the address of one record; `null` when there is nothing to show. */
  public abstract customerFor(kind: RecordKind, id: string): Observable<RecordCustomerName | null>;
}

const CUSTOMERS = '/api/admin/customer-records';
const ACCOUNTS = '/api/admin/customers';

@Injectable({ providedIn: 'root' })
export class HttpPeopleApi extends PeopleApi {
  private readonly api = inject(ApiClient);

  public model(): Observable<CustomerCapabilities> {
    return this.api
      .get<{ model?: unknown; customerAccountPages?: unknown; customerArea?: unknown }>(
        CUSTOMERS,
        { page: 1, size: 20, sort: 'created', direction: 'asc' },
        { cache: false },
      )
      .pipe(
        map(
          (page): CustomerCapabilities => ({
            model: page.model === 'person' ? 'person' : 'account',
            ...(page.customerArea === true ? { customerArea: true } : {}),
            customerAccountPages: page.model === 'person' && page.customerAccountPages === true,
          }),
        ),
      );
  }
  public page(query: PersonQuery): Observable<PersonPage> {
    return this.api.get(
      CUSTOMERS,
      {
        page: query.page,
        size: query.size,
        sort: query.sort ?? 'created',
        direction: query.direction ?? 'asc',
        ...(query.search ? { q: query.search } : {}),
        ...(query.view ? { status: query.view } : {}),
        ...(query.kind ? { kind: query.kind } : {}),
        ...(query.locale ? { locale: query.locale } : {}),
      },
      { cache: false },
    );
  }
  public one(id: string): Observable<PersonCustomer> {
    return this.api.get(this.path(id), {}, { cache: false });
  }
  public correctNumber(
    customer: PersonRevision,
    legacy: boolean,
    customerNumber: string,
  ): Observable<null> {
    const path = legacy ? '/api/admin/legacy-customers' : CUSTOMERS;
    return this.api.post(`${path}/${encodeURIComponent(customer.id)}/number`, {
      version: customer.version,
      customerNumber,
    });
  }
  public create(fields: PersonFields): Observable<PersonCustomer> {
    return this.api.post(CUSTOMERS, fields);
  }
  public edit(customer: PersonRevision, fields: PersonFields): Observable<PersonCustomer> {
    return this.api.patch(this.path(customer.id), { version: customer.version, ...fields });
  }
  public persons(id: string): Observable<CompanyPersons> {
    return this.api.get(`${this.path(id)}/persons`, {}, { cache: false });
  }
  public addPerson(
    customer: PersonRevision,
    fields: ContactPersonFields,
  ): Observable<CompanyPersonResult> {
    return this.api.post(`${this.path(customer.id)}/persons`, {
      ...fields,
      version: customer.version,
    });
  }
  public editPerson(
    customer: PersonRevision,
    personId: string,
    fields: ContactPersonFields,
  ): Observable<CompanyPersonResult> {
    return this.api.patch(this.recordPersonPath(customer.id, personId), {
      ...fields,
      version: customer.version,
    });
  }
  public makeMain(customer: PersonRevision, personId: string): Observable<CompanyPersonResult> {
    return this.api.post(`${this.recordPersonPath(customer.id, personId)}/main`, {
      version: customer.version,
    });
  }
  public removePerson(customer: PersonRevision, personId: string): Observable<null> {
    return this.api.deleteBody<null>(this.recordPersonPath(customer.id, personId), {
      version: customer.version,
    });
  }
  public mentions(id: string, personId: string): Observable<PersonMentions> {
    return this.api.get(`${this.recordPersonPath(id, personId)}/mentions`, {}, { cache: false });
  }
  public exportPerson(id: string, personId: string, version: number): Observable<unknown> {
    return this.api.get(
      `${this.recordPersonPath(id, personId)}/export`,
      { version, scope: 'contact_person' },
      { cache: false },
    );
  }
  public act(
    customer: AccountTarget,
    action: PersonAction,
    notify = false,
  ): Observable<PersonRevision | null> {
    const body = { version: customer.version, ...this.told(action, notify) };
    if (action === 'delete') return this.api.deleteBody<null>(this.path(customer.id), body);
    if (action === 'trash' || action === 'restore')
      return this.api.post(`${this.path(customer.id)}/${action}`, body);
    const route = action === 'invite' ? 'invite/resend' : action;
    return this.api.post(`${this.personPath(customer.id, customer.personId ?? '')}/${route}`, body);
  }
  public bulk(
    items: readonly PersonRevision[],
    action: PersonAction,
    notify = false,
  ): Observable<readonly PersonResult[]> {
    return this.api
      .post<{
        results: readonly PersonResult[];
      }>(
        `${action === 'reactivate' || action === 'deactivate' ? ACCOUNTS : CUSTOMERS}/bulk/${action}`,
        { items, ...this.told(action, notify) },
        { handleForbidden: true },
      )
      .pipe(map(result => result.results));
  }
  public invite(invitation: PersonInvitation): Observable<PersonRevision> {
    return this.api.post(`${ACCOUNTS}/invitations`, invitation);
  }
  public inviteExisting(customer: AccountTarget, share: boolean): Observable<PersonRevision> {
    return this.api.post(`${this.personPath(customer.id, customer.personId ?? '')}/invite`, {
      version: customer.version,
      share,
    });
  }
  public endSessions(id: string, personId: string): Observable<null> {
    return this.api.post<null>(`${this.personPath(id, personId)}/end-sessions`, {});
  }
  public export({ id, version, kind }: ConfirmedCustomer): Observable<unknown> {
    return this.api.get(`${this.path(id)}/export`, { version, scope: kind }, { cache: false });
  }
  public addresses(id: string): Observable<PersonAddressBook> {
    return this.api.get(`${this.path(id)}/addresses`, {}, { cache: false });
  }
  public addAddress(person: PersonRevision, postal: PersonPostal): Observable<unknown> {
    return this.api.post(`${this.path(person.id)}/addresses`, {
      version: person.version,
      ...postal,
    });
  }
  public changeAddress(
    person: PersonRevision,
    addressId: string,
    postal: PersonPostal,
  ): Observable<unknown> {
    return this.api.patch(this.addressPath(person.id, addressId), {
      version: person.version,
      ...postal,
    });
  }
  public removeAddress(person: PersonRevision, addressId: string): Observable<unknown> {
    return this.api.deleteBody<null>(this.addressPath(person.id, addressId), {
      version: person.version,
    });
  }
  public defaultAddress(
    person: PersonRevision,
    addressId: string,
    role: AddressRole,
  ): Observable<unknown> {
    return this.api.post(`${this.addressPath(person.id, addressId)}/default`, {
      version: person.version,
      for: [role],
    });
  }
  public contacts(id: string): Observable<ContactBook> {
    return this.api.get(`${this.path(id)}/contacts`, {}, { cache: false });
  }
  public addContact(
    customer: PersonRevision,
    personId: string | null,
    contact: ContactFields,
  ): Observable<unknown> {
    return this.api.post(`${this.path(customer.id)}/contacts`, {
      version: customer.version,
      personId,
      ...contact,
    });
  }
  public changeContact(
    customer: PersonRevision,
    contactId: string,
    contact: ContactFields,
  ): Observable<unknown> {
    return this.api.patch(this.contactPath(customer.id, contactId), {
      version: customer.version,
      ...contact,
    });
  }
  public removeContact(customer: PersonRevision, contactId: string): Observable<unknown> {
    return this.api.deleteBody<null>(this.contactPath(customer.id, contactId), {
      version: customer.version,
    });
  }
  public share(customer: PersonRevision, what: PersonShare): Observable<PersonCustomer> {
    return this.api.post(`${ACCOUNTS}/${encodeURIComponent(customer.id)}/share`, {
      revision: customer.version,
      ...what,
    });
  }
  public related(id: string): Observable<readonly RelatedAddress[]> {
    return this.api
      .get<{ items: readonly RelatedAddress[] }>(`${this.path(id)}/related`, {}, { cache: false })
      .pipe(map(answer => answer.items));
  }
  public customerFor(kind: RecordKind, id: string): Observable<RecordCustomerName | null> {
    return this.api
      .get<{
        customer?: RecordCustomerName;
      }>(`${CUSTOMERS}/for-record/${kind}/${encodeURIComponent(id)}`, {}, { cache: false })
      .pipe(map(answer => answer.customer ?? null));
  }
  private addressPath(id: string, addressId: string): string {
    return `${this.path(id)}/addresses/${encodeURIComponent(addressId)}`;
  }
  /** The API knows `notify` only where a mail can follow, and refuses it elsewhere. */
  private told(action: PersonAction, notify: boolean): { readonly notify?: boolean } {
    return action === 'reactivate' ? { notify } : {};
  }
  private contactPath(id: string, contactId: string): string {
    return `${this.path(id)}/contacts/${encodeURIComponent(contactId)}`;
  }
  private recordPersonPath(id: string, personId: string): string {
    return `${this.path(id)}/persons/${encodeURIComponent(personId)}`;
  }
  private personPath(id: string, personId: string): string {
    return `${ACCOUNTS}/${encodeURIComponent(id)}/persons/${encodeURIComponent(personId)}`;
  }
  private path(id: string): string {
    return `${CUSTOMERS}/${encodeURIComponent(id)}`;
  }
}
