import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { HttpUsersAdminApi } from '@basic/contexts/accounts/api';
import { firstValueFrom } from 'rxjs';

import { CustomersApi } from './customers';

it('sends bounded filters, private reads, explicit revisions and bulk rows', async () => {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), HttpUsersAdminApi],
  });
  const api = TestBed.inject(CustomersApi);
  const http = TestBed.inject(HttpTestingController);
  const page = firstValueFrom(
    api.page({ page: 2, size: 25, search: 'Canary', locale: 'de', status: 'pending' }),
  );
  const request = http.expectOne(request => request.url === '/api/admin/customers');
  expect(request.request.params.get('q')).toBe('Canary');
  expect(request.request.params.get('page')).toBe('2');
  expect(request.request.transferCache).toBe(false);
  request.flush({ items: [] });
  await page;
  const revision = { id: '00000000-0000-7000-8000-000000000001', version: 3 };
  const deletion = firstValueFrom(api.act(revision, 'delete', false));
  const remove = http.expectOne('/api/admin/legacy-customers/' + revision.id);
  expect(remove.request.method).toBe('DELETE');
  expect(remove.request.body).toEqual({ version: 3 });
  remove.flush(null, { status: 204, statusText: 'No Content' });
  await deletion;
  const users = TestBed.inject(HttpUsersAdminApi);
  const reactivated = firstValueFrom(users.reactivate(revision.id, {}, true));
  const staff = http.expectOne('/api/admin/users/' + revision.id + '/reactivate');
  expect(staff.request.body).toEqual({ notify: true });
  staff.flush({ id: revision.id });
  await reactivated;
  const bulk = firstValueFrom(api.bulk([revision], 'reactivate', true));
  const changes = http.expectOne('/api/admin/legacy-customers/bulk/reactivate');
  expect(changes.request.body).toEqual({ items: [revision], notify: true });
  changes.flush({ results: [{ id: revision.id, status: 'failed', code: 'staff_access' }] });
  await expect(bulk).resolves.toEqual([
    { id: revision.id, status: 'failed', code: 'staff_access' },
  ]);
  http.verify();
});
