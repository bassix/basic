import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthApi, OperatorApi, SiteApi } from '@basic/api';
import { FAKE_ADMIN, FAKE_API_OPTIONS } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  AddressApi,
  type ContactPerson,
  type CustomerModel,
  CustomersApi,
  PeopleApi,
  type PersonCustomer,
  RegistrationsApi,
} from '@basic/contexts/customers/api';
import {
  FAKE_CUSTOMER_MODEL,
  FakeCustomersApi,
  FakePeopleApi,
  FakeRegistrationsApi,
} from '@basic/contexts/customers/api/fake';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { confirmLeave } from '@basic/features/admin-layout';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { firstValueFrom, of } from 'rxjs';

import { polyfillDialog } from '../../../testing/dialog';
import { settle } from '../../../testing/settle';

import { CustomerDetail } from './customer-detail/customer-detail';
import { CustomerPage } from './customer-page/customer-page';
import { CustomersPage } from './customers-page/customers-page';
import { RegistrationsPage } from './registrations-page/registrations-page';

/** The Customers routes as the admin serves them, on an installation with the given customer model. */
export async function personTesting(
  path = '/customers',
  model: CustomerModel = 'person',
  prepare: () => void = () => undefined,
): Promise<RouterTestingHarness> {
  polyfillDialog();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'customers', component: CustomersPage, canDeactivate: [confirmLeave] },
        { path: 'customers/registrations', component: RegistrationsPage },
        { path: 'customers/legacy/:id', component: CustomerDetail, canDeactivate: [confirmLeave] },
        { path: 'customers/:id', component: CustomerPage, canDeactivate: [confirmLeave] },
      ]),
      {
        provide: AuthApi,
        useValue: {
          me: () =>
            of({
              ...FAKE_ADMIN,
              permissions: [...FAKE_ADMIN.permissions, 'comments.read'],
              modules: [
                ...(FAKE_ADMIN.modules ?? []),
                'comments',
                'customers',
                ...(model === 'person' ? ['customer_account'] : []),
              ],
            }),
        },
      },
      {
        provide: AddressApi,
        useValue: { list: () => of({ items: [], total: 0, page: 1, pages: 1 }) },
      },
      { provide: OperatorApi, useValue: { get: () => of({}) } },
      { provide: CustomersApi, useClass: FakeCustomersApi },
      { provide: PeopleApi, useClass: FakePeopleApi },
      { provide: RegistrationsApi, useClass: FakeRegistrationsApi },
      { provide: FAKE_CUSTOMER_MODEL, useValue: model },
      {
        provide: SiteApi,
        useValue: { get: () => of({ account: { registration: 'invitation' } }) },
      },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  prepare();
  (TestBed.inject(PeopleApi) as FakePeopleApi).customerAccountPages = model === 'person';
  await TestBed.inject(AdminSession).load();
  await TestBed.inject(AdminLanguage).choose('en');
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(path);
  await quiet(harness);
  return harness;
}

/** The model answer and the list answer arrive one after the other; render until both are in the page. */
export async function quiet(harness: RouterTestingHarness): Promise<void> {
  for (let round = 0; round < 3; round += 1) await settle(harness.fixture);
}

/**
 * Does what changes a search and waits until the list has asked for the page of `term` (300 ms after the last key) and
 * shows the answer. A fixed pause is too short on a busy machine.
 */
export async function searched<Query extends { search?: string }, Page>(
  harness: RouterTestingHarness,
  list: { page: (query: Query) => Page },
  term: string,
  act: () => void,
): Promise<void> {
  const original = list.page;
  const asked = new Promise<void>(resolve => {
    list.page = (query: Query): Page => {
      if ((query.search ?? '') === term) {
        list.page = original;
        resolve();
      }
      return original.call(list, query);
    };
  });
  act();
  // The test's own time limit ends a request that never comes.
  await asked;
  await quiet(harness);
}

/** Renders while a request or a question is still open, when the page cannot become stable. */
export async function rounds(harness: RouterTestingHarness): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    harness.fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
  }
}

/**
 * A stored customer of the fake directory; `account` turns the guest into a customer with a sign-in. With a company
 * name it is a company, and the other fields are those of its contact person.
 */
export async function fakePerson(
  email: string | null,
  fields: Partial<
    Pick<
      ContactPerson,
      'firstName' | 'lastName' | 'locale' | 'account' | 'invitedAt' | 'invitationDelivery'
    >
  > & { readonly companyName?: string; readonly vatId?: string } = {},
): Promise<PersonCustomer> {
  const api = TestBed.inject(PeopleApi) as FakePeopleApi;
  const {
    account,
    invitedAt = null,
    invitationDelivery = null,
    companyName,
    vatId,
    ...writable
  } = fields;
  const created = await firstValueFrom(
    api.create({
      kind: companyName === undefined ? 'person' : 'company',
      ...(companyName === undefined ? {} : { companyName }),
      ...(vatId === undefined ? {} : { vatId }),
      mainPerson: { email, ...writable },
    }),
  );
  if (account === undefined || !created.mainPerson) return created;
  const person: PersonCustomer = {
    ...created,
    source: 'customer',
    mainPerson: {
      ...created.mainPerson,
      account,
      invitedAt,
      invitationDelivery,
      profileSource: 'customer',
    },
  };
  api.people = api.people.map(item => (item.id === person.id ? person : item));
  return person;
}

export function button(root: ParentNode, label: string): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    // A button with an icon carries its words in `.text`.
    button => (button.querySelector('.text') ?? button).textContent?.trim() === label,
  );
  if (!found) throw new Error(`no button "${label}"`);
  return found;
}

export function type(root: ParentNode, selector: string, value: string): void {
  const input = root.querySelector<HTMLInputElement>(selector);
  if (!input) throw new Error(`no input matches "${selector}"`);
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

/** The address of the one who signs in; a fixture of a spec always has one where the spec reads it. */
export function emailOf(customer: PersonCustomer): string {
  return customer.mainPerson?.email ?? 'no address';
}
