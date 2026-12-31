import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { toApiError } from '@basic/api';
import { firstValueFrom } from 'rxjs';

import { RegistrationsApi } from './registrations';

const PATH = '/api/admin/customer-registrations';

describe('registrations API', () => {
  let api: RegistrationsApi;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(RegistrationsApi);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('reads a page past the transfer cache and names only the filters that are set', async () => {
    const all = firstValueFrom(
      api.page({ page: 1, size: 25, sort: 'created', direction: 'desc', search: '' }),
    );
    const plain = http.expectOne(request => request.url === PATH);
    expect(plain.request.transferCache).toBe(false);
    expect(plain.request.params.keys().sort()).toEqual(['direction', 'page', 'size', 'sort']);
    plain.flush({ items: [] });
    await all;

    const found = firstValueFrom(
      api.page({
        page: 2,
        size: 50,
        sort: 'email',
        direction: 'asc',
        search: 'Canary',
        view: 'trash',
      }),
    );
    const request = http.expectOne(request => request.url === PATH);
    expect(request.request.params.get('q')).toBe('Canary');
    expect(request.request.params.get('status')).toBe('trash');
    expect(request.request.params.get('sort')).toBe('email');
    request.flush({ items: [] });
    await found;
  });

  it.each([
    ['trash', 'POST', PATH + '/a%2Fb/trash'],
    ['restore', 'POST', PATH + '/a%2Fb/restore'],
    ['delete', 'DELETE', PATH + '/a%2Fb'],
  ] as const)('sends the version with %s', async (action, method, path) => {
    const done = firstValueFrom(api.act({ id: 'a/b', version: 3 }, action));
    const request = http.expectOne(path);
    expect([request.request.method, request.request.body]).toEqual([method, { version: 3 }]);
    request.flush(null);
    await done;
  });

  it.each(['pending', 'has_account'])('carries why a restore is refused: %s', async code => {
    const refused = firstValueFrom(api.act({ id: 'one', version: 2 }, 'restore')).catch(toApiError);
    http
      .expectOne(PATH + '/one/restore')
      .flush(
        { code: 'state_conflict', violations: [{ field: 'email', code }] },
        { status: 409, statusText: 'Conflict' },
      );
    await expect(refused).resolves.toMatchObject({
      status: 409,
      code: 'state_conflict',
      violations: [{ field: 'email', code }],
    });
  });
});
