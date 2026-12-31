import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type AdminMe, AuthApi } from '@basic/api';
import { CustomerAccountApi } from '@basic/contexts/customers/api';
import { NotFoundPage } from '@basic/templates';
import { type Observable, of } from 'rxjs';

import { CUSTOMER, configureAccountMocks } from '../../../testing/account';
import { customerAccountRoutes } from '../module';

export { CUSTOMER, DEVICES, enter, openAccount } from '../../../testing/account';

interface CustomerMocks extends ReturnType<typeof configureAccountMocks> {
  readonly data: {
    export: jest.Mock<Observable<unknown>, []>;
    close: jest.Mock<Observable<void>, [string]>;
  };
}

export function configureAccount(me: AdminMe | null = CUSTOMER, active = true): CustomerMocks {
  const mocks = configureAccountMocks(me, active);
  const data = {
    export: jest.fn<Observable<unknown>, []>(() =>
      of({ email: CUSTOMER.email, language: 'en', messages: [] }),
    ),
    close: jest.fn<Observable<void>, [string]>(() => of(undefined)),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: CustomerAccountApi, useValue: data },
      provideRouter([
        {
          path: ':lang',
          children: [
            ...customerAccountRoutes.map(route => ({
              ...route,
              providers: [{ provide: AuthApi, useValue: mocks.auth }],
            })),
            { path: '**', component: NotFoundPage },
          ],
        },
      ]),
    ],
  });
  return { ...mocks, data };
}
