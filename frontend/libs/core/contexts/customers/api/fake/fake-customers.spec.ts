import { TestBed } from '@angular/core/testing';
import { FakeUsersAdminApi } from '@basic/api/fake';
import { firstValueFrom } from 'rxjs';

import { FAKE_API_OPTIONS } from '../../../../api/fake/fake-api';

import { FakeCustomersApi } from './fake-customers';

it('keeps customer-only rows out of Users and shares a customer granted staff access between both lists', async () => {
  TestBed.configureTestingModule({
    providers: [
      FakeCustomersApi,
      FakeUsersAdminApi,
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });
  const customers = TestBed.inject(FakeCustomersApi);
  const users = TestBed.inject(FakeUsersAdminApi);
  const account = await firstValueFrom(customers.invite({ email: 'mixed@example.invalid' }));
  expect((await firstValueFrom(users.list())).some(row => row.id === account.id)).toBe(false);
  const existing = await firstValueFrom(users.profiles(account.id));
  expect(existing.profiles).toEqual(['ROLE_CUSTOMER']);
  await firstValueFrom(users.changeProfiles(account.id, ['ROLE_CUSTOMER', 'ROLE_CONTACT']));
  expect((await firstValueFrom(users.list())).some(row => row.id === account.id)).toBe(true);
  expect((await firstValueFrom(customers.one(account.id))).profiles).toEqual([
    'ROLE_CUSTOMER',
    'ROLE_CONTACT',
  ]);
});
