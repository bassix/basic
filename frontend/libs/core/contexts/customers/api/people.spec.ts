import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { firstValueFrom } from 'rxjs';

import { PeopleApi } from './people';

const ID = '00000000-0000-7000-8000-000000000001';
const PERSON = '0190a000-0000-7000-8000-000000000002';

describe('people API', () => {
  let api: PeopleApi;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(PeopleApi);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it.each([
    [{ model: 'person', items: [] }, 'person', false],
    [{ model: 'person', customerAccountPages: true }, 'person', true],
    [{ model: 'person', customerAccountPages: 'true' }, 'person', false],
    [{ items: [] }, 'account', false],
    [{ model: 'other', customerAccountPages: true }, 'account', false],
  ])('reads the model from the list answer %j', async (body, model, customerAccountPages) => {
    const asked = firstValueFrom(api.model());
    const request = http.expectOne(request => request.url === '/api/admin/customer-records');
    // Filters both models accept: today's list refuses `guest`, the person list refuses `pending`.
    expect(request.request.params.keys().sort()).toEqual(['direction', 'page', 'size', 'sort']);
    expect(request.request.transferCache).toBe(false);
    request.flush(body);
    await expect(asked).resolves.toEqual({ model, customerAccountPages });
  });

  it.each([true, false])('corrects the number of the explicit owner, legacy %s', async legacy => {
    const result = firstValueFrom(api.correctNumber({ id: ID, version: 3 }, legacy, 'P-2'));
    const request = http.expectOne(
      '/api/admin/' + (legacy ? 'legacy-customers' : 'customer-records') + '/' + ID + '/number',
    );
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ version: 3, customerNumber: 'P-2' });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await result;
  });

  it('reads company contacts without caching and writes only the selected person at the customer revision', async () => {
    const path = `/api/admin/customer-records/${ID}/persons`;
    const list = firstValueFrom(api.persons(ID));
    const read = http.expectOne({ method: 'GET', url: path });
    expect(read.request.transferCache).toBe(false);
    read.flush({ items: [], total: 0, max: 50, version: 3 });
    await expect(list).resolves.toMatchObject({ max: 50, version: 3 });

    const fields = { lastName: 'Canary', function: 'Purchasing' };
    const added = firstValueFrom(api.addPerson({ id: ID, version: 3 }, fields));
    const create = http.expectOne({ method: 'POST', url: path });
    expect(create.request.body).toEqual({ version: 3, ...fields });
    create.flush({ id: PERSON, version: 4, person: fields });
    await expect(added).resolves.toMatchObject({ id: PERSON, version: 4, person: fields });

    const edited = firstValueFrom(
      api.editPerson({ id: ID, version: 4 }, PERSON, { function: null }),
    );
    const edit = http.expectOne({ method: 'PATCH', url: `${path}/${PERSON}` });
    expect(edit.request.body).toEqual({ version: 4, function: null });
    edit.flush({ id: PERSON, version: 5 });
    await edited;

    const promoted = firstValueFrom(api.makeMain({ id: ID, version: 5 }, PERSON));
    const main = http.expectOne({ method: 'POST', url: `${path}/${PERSON}/main` });
    expect(main.request.body).toEqual({ version: 5 });
    main.flush({ id: PERSON, version: 6 });
    await promoted;

    const removed = firstValueFrom(api.removePerson({ id: ID, version: 6 }, PERSON));
    const remove = http.expectOne({ method: 'DELETE', url: `${path}/${PERSON}` });
    expect(remove.request.body).toEqual({ version: 6 });
    remove.flush(null, { status: 204, statusText: 'No Content' });
    await expect(removed).resolves.toBeNull();
  });

  it('sends bounded filters, explicit revisions and only the given fields', async () => {
    const page = firstValueFrom(
      api.page({ page: 2, size: 25, search: 'Canary', locale: 'de', view: 'guest', sort: 'email' }),
    );
    const list = http.expectOne(request => request.url === '/api/admin/customer-records');
    expect(list.request.params.get('q')).toBe('Canary');
    expect(list.request.params.get('status')).toBe('guest');
    expect(list.request.params.get('sort')).toBe('email');
    expect(list.request.transferCache).toBe(false);
    list.flush({ model: 'person', items: [] });
    await page;

    const created = firstValueFrom(
      api.create({ kind: 'person', mainPerson: { email: 'new@example.invalid' } }),
    );
    const post = http.expectOne('/api/admin/customer-records');
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual({
      kind: 'person',
      mainPerson: { email: 'new@example.invalid' },
    });
    post.flush({ id: ID });
    await created;

    const edited = firstValueFrom(api.edit({ id: ID, version: 3 }, { vatId: null }));
    const patch = http.expectOne('/api/admin/customer-records/' + ID);
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ version: 3, vatId: null });
    patch.flush({ id: ID });
    await edited;

    const trashed = firstValueFrom(api.act({ id: ID, version: 4 }, 'trash'));
    const trash = http.expectOne(`/api/admin/customer-records/${ID}/trash`);
    expect(trash.request.body).toEqual({ version: 4 });
    trash.flush({ id: ID });
    await trashed;

    const deleted = firstValueFrom(api.act({ id: ID, version: 5 }, 'delete'));
    const remove = http.expectOne('/api/admin/customer-records/' + ID);
    expect(remove.request.method).toBe('DELETE');
    expect(remove.request.body).toEqual({ version: 5 });
    remove.flush(null, { status: 204, statusText: 'No Content' });
    await deleted;

    const bulk = firstValueFrom(api.bulk([{ id: ID, version: 5 }], 'restore'));
    const changes = http.expectOne('/api/admin/customer-records/bulk/restore');
    expect(changes.request.body).toEqual({ items: [{ id: ID, version: 5 }] });
    changes.flush({ results: [{ id: ID, status: 'failed', code: 'state_conflict' }] });
    await expect(bulk).resolves.toEqual([{ id: ID, status: 'failed', code: 'state_conflict' }]);
  });

  it.each([
    ['invite', 'invite/resend', {}],
    ['deactivate', 'deactivate', {}],
    ['reactivate', 'reactivate', { notify: true }],
  ] as const)(
    'sends %s to its path and `notify` only where a mail can follow',
    async (action, path, told) => {
      const person = { id: ID, version: 7, personId: PERSON };
      const done = firstValueFrom(api.act(person, action, true));
      const request = http.expectOne(`/api/admin/customers/${ID}/persons/${PERSON}/${path}`);
      expect([request.request.method, request.request.body]).toEqual([
        'POST',
        { version: 7, ...told },
      ]);
      request.flush({ id: ID, version: 8 });
      await expect(done).resolves.toEqual({ id: ID, version: 8 });
      if (action === 'invite') return;
      const bulk = firstValueFrom(api.bulk([person], action, true));
      const rows = http.expectOne('/api/admin/customers/bulk/' + action);
      expect(rows.request.body).toEqual({ items: [person], ...told });
      rows.flush({ results: [{ id: ID, status: 'skipped', code: 'no_account' }] });
      await expect(bulk).resolves.toEqual([{ id: ID, status: 'skipped', code: 'no_account' }]);
    },
  );

  it('invites with the decision about the entered details', async () => {
    const fresh = firstValueFrom(
      api.invite({ mainPerson: { email: 'new@example.invalid' }, share: false }),
    );
    const first = http.expectOne('/api/admin/customers/invitations');
    expect(first.request.body).toEqual({
      mainPerson: { email: 'new@example.invalid' },
      share: false,
    });
    first.flush({ id: ID, version: 1 });
    await fresh;
    const known = firstValueFrom(
      api.inviteExisting({ id: ID, version: 2, personId: PERSON }, true),
    );
    const second = http.expectOne(`/api/admin/customers/${ID}/persons/${PERSON}/invite`);
    expect(second.request.body).toEqual({ version: 2, share: true });
    second.flush({ id: ID, version: 3 });
    await known;
  });

  it('names the holder of an address only for the customer conflict', async () => {
    const refused = firstValueFrom(
      api.create({ mainPerson: { email: 'held@example.invalid' } }),
    ).catch((error: unknown) => error);
    http.expectOne('/api/admin/customer-records').flush(
      {
        code: 'customer_exists',
        customerId: ID,
        violations: [{ field: 'email', code: 'trash' }],
      },
      { status: 409, statusText: 'Conflict' },
    );
    const conflict = await refused;
    expect(conflict).toBeInstanceOf(ApiError);
    expect(conflict).toMatchObject({ code: 'customer_exists', customerId: ID });
    expect((conflict as ApiError).violations).toEqual([{ field: 'email', code: 'trash' }]);

    const other = firstValueFrom(
      api.edit({ id: ID, version: 1 }, { mainPerson: { email: 'x@example.invalid' } }),
    ).catch((error: unknown) => error);
    http.expectOne('/api/admin/customer-records/' + ID).flush(
      {
        code: 'validation',
        customerId: 'not-a-uuid',
        violations: [{ field: 'email', code: 'has_account' }],
      },
      { status: 422, statusText: 'Unprocessable Content' },
    );
    const refusal = (await other) as ApiError;
    expect(refusal.customerId).toBeUndefined();
    expect(refusal.violations).toEqual([{ field: 'email', code: 'has_account' }]);
  });

  it('hands on when a second mail to the same customer is possible', async () => {
    const again = firstValueFrom(api.act({ id: ID, version: 4, personId: PERSON }, 'invite')).catch(
      (error: unknown) => error,
    );
    http
      .expectOne(`/api/admin/customers/${ID}/persons/${PERSON}/invite/resend`)
      .flush(
        { code: 'rate_limited', violations: [{ field: 'mail', code: 'recent' }] },
        { status: 429, statusText: 'Too Many Requests', headers: { 'Retry-After': '540' } },
      );
    const refusal = (await again) as ApiError;
    expect([refusal.status, refusal.retryAfter, refusal.violations]).toEqual([
      429,
      540,
      [{ field: 'mail', code: 'recent' }],
    ]);
  });

  it('reads the data export of that customer past the transfer cache', async () => {
    const data = firstValueFrom(api.export({ id: ID, version: 1, kind: 'person' }));
    const request = http.expectOne(
      '/api/admin/customer-records/' + ID + '/export?version=1&scope=person',
    );
    expect([request.request.method, request.request.transferCache]).toEqual(['GET', false]);
    request.flush({ email: 'canary@example.invalid' });
    await expect(data).resolves.toEqual({ email: 'canary@example.invalid' });
  });

  it('names the version staff saw and what they confirmed in both exports', () => {
    api.export({ id: ID, version: 7, kind: 'company' }).subscribe();
    api.exportPerson(ID, PERSON, 8).subscribe();
    http.expectOne(`/api/admin/customer-records/${ID}/export?version=7&scope=company`).flush({});
    http
      .expectOne(
        `/api/admin/customer-records/${ID}/persons/${PERSON}/export?version=8&scope=contact_person`,
      )
      .flush({});
  });

  it.each(['mentions', 'export'] as const)(
    'reads the %s of one contact person past the transfer cache',
    async what => {
      const data = firstValueFrom<unknown>(
        what === 'export' ? api.exportPerson(ID, PERSON, 1) : api.mentions(ID, PERSON),
      );
      const query = what === 'export' ? '?version=1&scope=contact_person' : '';
      const request = http.expectOne(
        `/api/admin/customer-records/${ID}/persons/${PERSON}/${what}${query}`,
      );
      expect([request.request.method, request.request.transferCache]).toEqual(['GET', false]);
      request.flush({ items: [], version: 1 });
      await expect(data).resolves.toEqual({ items: [], version: 1 });
    },
  );

  it('ends the sessions of a customer with an empty body on the path of that customer', async () => {
    const ended = firstValueFrom(api.endSessions(ID, PERSON));
    const request = http.expectOne(`/api/admin/customers/${ID}/persons/${PERSON}/end-sessions`);
    expect([request.request.method, request.request.body]).toEqual(['POST', {}]);
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(await ended).toBeNull();
  });
});
