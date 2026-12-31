import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { ModulesAdminApi } from '../admin/modules';

import { FAKE_API_OPTIONS } from './fake-api';
import { FakeModulesAdminApi } from './fake-modules';

it('keeps customer and project module choices in the same list', async () => {
  TestBed.configureTestingModule({
    providers: [
      { provide: ModulesAdminApi, useClass: FakeModulesAdminApi },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
    ],
  });
  const api = TestBed.inject(ModulesAdminApi);
  const before = await firstValueFrom(api.list());
  expect(before.find(module => module.id === 'customers')).toEqual(
    expect.objectContaining({ available: true, active: false, default: false }),
  );
  expect(before.find(module => module.id === 'comments')).toEqual(
    expect.objectContaining({ available: false, active: false, default: false }),
  );
  await expect(firstValueFrom(api.switch('comments', true))).rejects.toEqual(
    expect.objectContaining({ status: 404 }),
  );

  await firstValueFrom(api.switch('project_services', true));
  await firstValueFrom(api.switch('customers', true));
  const enabled = await firstValueFrom(api.list());
  expect(enabled.find(module => module.id === 'customers')?.active).toBe(true);
  expect(enabled.find(module => module.id === 'project_services')?.active).toBe(true);

  await firstValueFrom(api.switch('customers', false));
  const disabled = await firstValueFrom(api.list());
  expect(disabled.find(module => module.id === 'customers')?.active).toBe(false);
  expect(disabled.find(module => module.id === 'project_services')?.active).toBe(true);
  await expect(firstValueFrom(api.switch('website', false))).rejects.toEqual(
    expect.objectContaining({ status: 409 }),
  );
});
