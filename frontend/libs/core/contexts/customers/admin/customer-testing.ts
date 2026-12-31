import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthApi, SiteApi } from '@basic/api';
import { FAKE_ADMIN, FAKE_API_OPTIONS } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AddressApi, CustomersApi } from '@basic/contexts/customers/api';
import { FakeCustomersApi } from '@basic/contexts/customers/api/fake';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { of } from 'rxjs';

import { polyfillDialog } from '../../../testing/dialog';
import { settle } from '../../../testing/settle';

import { CustomerDetail } from './customer-detail/customer-detail';
import { CustomerList } from './customer-list/customer-list';
import { CustomerModelState } from './customer-model';

export async function customerTesting(path = '/customers'): Promise<RouterTestingHarness> {
  polyfillDialog();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'customers', component: CustomerList },
        { path: 'customers/:id', component: CustomerDetail },
      ]),
      {
        provide: AuthApi,
        useValue: {
          me: () => of({ ...FAKE_ADMIN, modules: [...(FAKE_ADMIN.modules ?? []), 'customers'] }),
        },
      },
      {
        provide: AddressApi,
        useValue: { list: () => of({ items: [], total: 0, page: 1, pages: 1 }) },
      },
      { provide: CustomerModelState, useValue: { value: () => 'account', accounts: () => true } },
      { provide: CustomersApi, useClass: FakeCustomersApi },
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
  await TestBed.inject(AdminSession).load();
  await TestBed.inject(AdminLanguage).choose('en');
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(path);
  await settle(harness.fixture);
  return harness;
}

/** Catches the files a page hands to the browser: name and content type of each, without a real download. */
export function savedFiles(root: HTMLElement): { readonly name: string; readonly type: string }[] {
  const view = root.ownerDocument.defaultView;
  if (!view) throw new Error('No window.');
  const files: { name: string; type: string }[] = [];
  let type = '';
  view.URL.createObjectURL = jest.fn((blob: Blob) => {
    type = blob.size > 0 ? blob.type : 'empty';
    return 'blob:export';
  });
  view.URL.revokeObjectURL = jest.fn();
  jest.spyOn(view.HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    files.push({ name: this.download, type });
  });
  return files;
}
