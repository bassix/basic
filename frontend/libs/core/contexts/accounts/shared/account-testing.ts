import { inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, type Routes } from '@angular/router';
import { type AdminMe } from '@basic/api';

import { AccountState } from '../../../templates/public-shell/account-state';
import { configureAccountMocks, CUSTOMER } from '../../../testing/account';

import { AccountDetails } from './account-details/account-details';
import { SecurityHost } from './account-testing/security-host/security-host';

export { CUSTOMER, enter, openAccount } from '../../../testing/account';

const routes: Routes = [
  { path: 'en/account', pathMatch: 'full', redirectTo: 'en/account/profile' },
  {
    path: 'en/account/profile',
    component: AccountDetails,
    resolve: { account: () => inject(AccountState).loadAdminAccess() },
    canDeactivate: [(page: AccountDetails) => page.canLeave()],
  },
  { path: 'en/account/security', component: SecurityHost },
  { path: '**', children: [] },
];

export function configureAccount(
  me: AdminMe | null = CUSTOMER,
): ReturnType<typeof configureAccountMocks> {
  const mocks = configureAccountMocks(me);
  TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  return mocks;
}
