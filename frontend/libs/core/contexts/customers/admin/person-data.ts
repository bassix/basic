import { ApiError, toApiError } from '@basic/api';
import {
  type BadgeTone,
  type SelectOption,
  type TableColumn,
  type TableEntryRow,
} from '@basic/components';
import { accountActionLabel } from '@basic/contexts/accounts/forms';
import {
  type AccountTarget,
  type CompanyPersons,
  CUSTOMER_KINDS,
  type CustomerKind,
  type PeopleApi,
  PERSON_SORTS,
  type PersonAccountState,
  type PersonAction,
  type PersonCustomer,
  type PersonInvitationDelivery,
  personName,
} from '@basic/contexts/customers/api';
import { DEFAULT_LOCALE, formatDuration, formatTimestamp, isKnownLocale } from '@basic/i18n';
import { forkJoin, type Observable, of, switchMap, throwError } from 'rxjs';

import { outcomeUnknown } from '../../../features/admin-layout/admin-save-recovery/admin-save-failure';

export type PersonState = PersonAccountState | 'none' | 'trash';
export const PERSON_TONES: Readonly<Record<PersonState, BadgeTone>> = {
  none: 'neutral',
  invited: 'warning',
  active: 'success',
  deactivated: 'neutral',
  unknown: 'neutral',
  trash: 'neutral',
};
/** What staff can do with a customer: the actions on one that exists, and the first invitation to an account. */
export type PersonOffer = PersonAction | 'account';
export const PERSON_ACTIONS: Readonly<Record<PersonOffer, string>> = {
  account: 'customers.invite',
  invite: 'customers.write',
  deactivate: 'customers.write',
  reactivate: 'customers.write',
  trash: 'customers.delete',
  restore: 'customers.delete',
  delete: 'customers.delete',
};
export { personName };
export const CUSTOMER_KIND_LABELS: Readonly<Record<CustomerKind, string>> = {
  person: 'admin.people.kind.person',
  company: 'admin.people.kind.company',
};
export function personKindOptions(t: (key: string) => string): readonly SelectOption[] {
  return CUSTOMER_KINDS.map(value => ({ value, label: t(CUSTOMER_KIND_LABELS[value]) }));
}
/** A customer with its persons, both of one version: the kind of one must not stand beside the names of another. */
export function customerWithPersons(
  api: PeopleApi,
  id: string,
  attempts = 3,
): Observable<{ readonly customer: PersonCustomer; readonly book: CompanyPersons }> {
  return forkJoin({ customer: api.one(id), book: api.persons(id) }).pipe(
    switchMap(both =>
      both.customer.version === both.book.version
        ? of(both)
        : attempts > 1
          ? customerWithPersons(api, id, attempts - 1)
          : throwError(() => new ApiError(409)),
    ),
  );
}
/** The revision of a customer together with the person an action on the account means. */
export function accountTarget(
  customer: Pick<PersonCustomer, 'id' | 'version' | 'mainPerson' | 'accountHolder'>,
): AccountTarget {
  const { id, version } = customer;
  const mainPerson = customer.accountHolder ?? customer.mainPerson;
  return { id, version, ...(mainPerson ? { personId: mainPerson.id } : {}) };
}
export function personState(
  customer: Pick<PersonCustomer, 'status' | 'mainPerson' | 'accountHolder' | 'personCount'>,
): PersonState {
  return customer.status === 'trash'
    ? 'trash'
    : ((customer.accountHolder ?? customer.mainPerson)?.account ?? 'none');
}
/**
 * What staff read about the invitation of an account that waits: `none` when nobody has sent one, null when it is not
 * known.
 */
export function personInvitation(
  customer: Pick<PersonCustomer, 'mainPerson' | 'accountHolder'>,
): PersonInvitationDelivery | 'none' | null {
  const person = customer.accountHolder ?? customer.mainPerson;
  if (person?.account !== 'invited') return null;
  return person.invitationDelivery ?? (person.invitedAt === null ? 'none' : null);
}
/**
 * The date of an invitation that went out; one that waits or failed was not sent on that day. Once an account no longer
 * waits, the server says nothing about the mail: only a confirmed address proves that it arrived.
 */
export function personInvitedAt(
  customer: Pick<PersonCustomer, 'mainPerson' | 'accountHolder'>,
): string | null {
  const person = customer.accountHolder ?? customer.mainPerson;
  if (!person) return null;
  const state = personInvitation(customer);
  const sent =
    person.account === 'invited'
      ? state === null || state === 'accepted'
      : typeof person.verifiedAt === 'string';
  return sent ? (person.invitedAt ?? null) : null;
}
export function personStateLabel(
  customer: Pick<PersonCustomer, 'status' | 'mainPerson' | 'accountHolder' | 'owner'>,
): string {
  const state = personState(customer);
  if (customer.owner === 'legacy' && state === 'invited') return 'admin.users.state.pending';
  return state === 'trash' ? 'admin.trash.label' : 'admin.people.account.' + state;
}
/** `area`: whether Customers and the customer area are on; without them nothing is offered for an account. */
export function personActions(
  customer: Pick<PersonCustomer, 'status' | 'mainPerson' | 'accountHolder' | 'personCount'>,
  area: boolean,
  pages: boolean,
): readonly PersonOffer[] {
  if (customer.status === 'trash') return ['restore', 'delete'];
  return [
    ...(area
      ? accountActions(customer.accountHolder ?? customer.mainPerson).filter(
          action => (pages && (customer.personCount ?? 1) <= 1) || !isInvitation(action),
        )
      : []),
    'trash',
  ];
}
/** An action on the account of a person, not on the customer. */
export function isAccountAction(offer: PersonOffer): boolean {
  return !['trash', 'restore', 'delete'].includes(offer);
}
export function isInvitation(offer: PersonOffer): boolean {
  return offer === 'account' || offer === 'invite';
}
/** An account in a state this version does not know gets no action; an invitation needs a person with an address. */
function accountActions(person: PersonCustomer['mainPerson']): readonly PersonOffer[] {
  if (!person) return [];
  const { account, email } = person;
  if (account === null) return email ? ['account'] : [];
  if (account === 'invited') return ['invite', 'deactivate'];
  if (account === 'active') return ['deactivate'];
  return account === 'deactivated' ? ['reactivate'] : [];
}
export function accountHolder(customer: PersonCustomer): string {
  const name = personName({ mainPerson: customer.accountHolder ?? customer.mainPerson });
  return customer.companyName && name ? name + ' (' + customer.companyName + ')' : name;
}
export function personActionLabel(action: PersonOffer): string {
  return action === 'account' ? 'admin.people.invitation.action' : accountActionLabel(action);
}
/** With Customers switched off, reading and erasure remain; everything else waits for the module. */
export function personActionDisabled(action: PersonOffer, active: boolean): boolean {
  return !active && action !== 'trash' && action !== 'delete';
}
/**
 * A refusal as a text. A single action answers 404 without a code, a row of a bulk answer names `not_found`. The only
 * limit here besides `personMailRecent` is a full mail queue.
 */
export function personRefusal(code: string | undefined, status?: number): string {
  // The frame asks for the password; this is what remains when the question was cancelled.
  if (code === 'password_confirmation_required') return 'auth.devices.confirmTitle';
  if (personChanged(code)) return 'admin.people.conflict';
  if (code === 'customer_pages_unavailable') return 'admin.people.noPages';
  if (code === 'registration_closed') return 'admin.customers.invite.off';
  if (code === 'rate_limited') return 'admin.contact.toast.busy';
  return personGone(code, status) ? 'admin.customers.missing' : 'admin.users.failed';
}
/** A write that failed, as a text: a refusal, or that nobody knows what became of it. */
export function personFailure(error: unknown): string {
  const { code, status } = toApiError(error);
  return outcomeUnknown(error) ? 'admin.selection.reason.unknown' : personRefusal(code, status);
}
/** The customer changed elsewhere, is gone, or may have changed: only reading again helps. */
export function personOutdated(error: unknown): boolean {
  const { code, status } = toApiError(error);
  return outcomeUnknown(error) || personChanged(code) || personGone(code, status);
}
function personChanged(code: string | undefined): boolean {
  return code === 'version_conflict' || code === 'state_conflict';
}
function personGone(code: string | undefined, status?: number): boolean {
  return code === 'not_found' || status === 404;
}
/** The refusal of a second mail of the same kind within 15 minutes: it names the time, unlike a full mail queue. */
export function personMailRecent(failure: ApiError): boolean {
  return failure.violations.some(({ field, code }) => field === 'mail' && code === 'recent');
}
// Round up so the displayed minute never starts before the pause ends.
export function nextInvitation(
  seconds: number | undefined,
  language: string,
  timeZone: string,
): string {
  const minute = Math.ceil((Date.now() + (seconds ?? 900) * 1000) / 60_000);
  return formatTimestamp(
    new Date(minute * 60_000).toISOString(),
    isKnownLocale(language) ? language : DEFAULT_LOCALE,
    'time',
    timeZone,
  );
}
/** The time to wait as staff read it: whole minutes, rounded up. */
export function personWait(seconds: number | undefined, language: string): string {
  const minutes = Math.max(1, Math.ceil((seconds ?? 0) / 60));
  return formatDuration(minutes * 60, isKnownLocale(language) ? language : DEFAULT_LOCALE, 'wait');
}
const SKIPPED = new Set(['no_account', 'trash', 'deactivated', 'not_deactivated', 'notified']);
/** Why a bulk action left a customer as it is. */
export function personSkipped(code = ''): string {
  return SKIPPED.has(code) ? 'admin.people.skipped.' + code : 'admin.users.failed';
}
export function personColumns(t: (key: string) => string): readonly TableColumn[] {
  return [
    {
      key: 'customer',
      label: t('admin.customers.customer'),
      width: 'name',
      sortable: true,
      secondarySort: { key: 'number', label: t('admin.people.number.label'), sortable: true },
    },
    { key: 'contact', label: t('admin.people.contact'), wide: true, hideEmptyOnCard: true },
    { key: 'kind', label: t('admin.people.kind.label'), width: 'type' },
    {
      key: 'status',
      label: t('admin.people.accountState'),
      secondarySort: { key: 'lastLogin', label: t('admin.users.sort.lastLogin'), sortable: true },
    },
    { key: 'locale', label: t('admin.users.field.locale'), hideEmptyOnCard: true },
    { key: 'created', label: t('admin.users.sort.created'), type: 'date', sortable: true },
    {
      key: 'actions',
      label: t('admin.customers.actions'),
      type: 'action',
      width: 'menu',
      cardHeading: true,
    },
  ];
}
export function personSortOptions(
  t: (key: string) => string,
  direction = false,
): readonly SelectOption[] {
  const keys: readonly string[] = direction ? ['asc', 'desc'] : PERSON_SORTS;
  return keys.map(value => ({
    value,
    label: t(value === 'number' ? 'admin.people.number.label' : 'admin.users.sort.' + value),
  }));
}
export function directoryId(customer: PersonCustomer): string {
  return customer.owner === 'legacy' ? 'legacy/' + customer.id : customer.id;
}

function directoryContact(customer: PersonCustomer): string {
  const value =
    customer.directoryContact ?? (customer.matchedPerson ? '' : customer.mainPerson?.email);
  return value && value !== personName(customer) && value !== customer.matchedPerson ? value : '';
}

export function personRows(
  customers: readonly PersonCustomer[],
  t: (key: string) => string,
  language: (locale: string) => string,
): readonly TableEntryRow[] {
  return customers.map(customer => ({
    id: directoryId(customer),
    selectionId: directoryId(customer),
    name: personName(customer),
    customer: personName(customer),
    contact: directoryContact(customer),
    number: customer.customerNumber ?? '',
    href: '/customers/' + directoryId(customer),
    kind: t(CUSTOMER_KIND_LABELS[customer.kind]),
    status: t(personStateLabel(customer)),
    locale: customer.mainPerson ? language(customer.mainPerson.locale) : '',
    created: customer.createdAt,
    lastLogin: (customer.accountHolder ?? customer.mainPerson)?.lastLoginAt ?? '',
    actions: '',
  }));
}
