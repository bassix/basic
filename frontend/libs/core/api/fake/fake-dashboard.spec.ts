import { TestBed } from '@angular/core/testing';
import { ContactRequestsApi } from '@basic/contexts/contact';
import { FakeContactRequestsApi } from '@basic/contexts/contact/api/fake';
import { firstValueFrom } from 'rxjs';

import { HealthApi } from '../admin/health';
import { ApiError } from '../api-error';

import { FAKE_API_MARKER, FAKE_API_OPTIONS } from './fake-api';
import { FAKE_HEALTH, FakeHealthApi } from './fake-health';

function setup(failWith: number | null = null): {
  requests: ContactRequestsApi;
  health: HealthApi;
} {
  TestBed.configureTestingModule({
    providers: [
      { provide: ContactRequestsApi, useClass: FakeContactRequestsApi },
      { provide: HealthApi, useClass: FakeHealthApi },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith } },
    ],
  });

  return { requests: TestBed.inject(ContactRequestsApi), health: TestBed.inject(HealthApi) };
}

describe('FakeContactRequestsApi', () => {
  it('pages the new requests newest first with the total of the filter', async () => {
    const page = await firstValueFrom(setup().requests.list({ status: 'new', limit: 5 }));

    expect(page.items).toHaveLength(5);
    expect(page.items.every(request => request.status === 'new')).toBe(true);
    expect(page.items.map(request => request.createdAt)).toEqual(
      page.items
        .map(request => request.createdAt)
        .sort()
        .reverse(),
    );
    expect({ total: page.total, page: page.page, pages: page.pages }).toEqual({
      total: 7,
      page: 1,
      pages: 2,
    });
  });

  it('keeps the page size between 1 and 50, like the backend', async () => {
    const { requests } = setup();

    expect((await firstValueFrom(requests.list({ limit: 1000 }))).items).toHaveLength(10);
    expect((await firstValueFrom(requests.list({ limit: 0, page: 2 }))).items).toHaveLength(1);
  });

  it('counts every status whatever the filter', async () => {
    const page = await firstValueFrom(setup().requests.list({ status: 'spam' }));

    expect(page.counts).toEqual({ new: 7, read: 1, open: 8, done: 1, spam: 1, trash: 0 });
    expect(page.items.map(request => request.name)).toEqual(['Cheap Pills']);
  });

  it('changes, deletes and releases like the backend, with its refusals', async () => {
    const { requests } = setup();
    const [first] = (await firstValueFrom(requests.list({ status: 'new' }))).items;
    const [spam] = (await firstValueFrom(requests.list({ status: 'spam' }))).items;
    const id = first?.id ?? '';
    const spamId = spam?.id ?? '';

    expect((await firstValueFrom(requests.get(id))).extra).toEqual({
      phone: '+49 221 4710567',
      callback: true,
    });
    expect((await firstValueFrom(requests.setStatus(id, 'done'))).status).toBe('done');
    await expect(firstValueFrom(requests.setStatus(spamId, 'read'))).rejects.toMatchObject({
      status: 422,
      code: 'validation',
    });
    await expect(firstValueFrom(requests.release(id))).rejects.toEqual(new ApiError(409));
    expect((await firstValueFrom(requests.release(spamId))).status).toBe('new');
    await expect(firstValueFrom(requests.remove(id))).rejects.toEqual(new ApiError(409));
    await firstValueFrom(requests.trash(id));
    expect((await firstValueFrom(requests.list())).items.map(item => item.id)).not.toContain(id);
    expect((await firstValueFrom(requests.restore(id))).status).toBe('done');
    await firstValueFrom(requests.trash(id));
    await firstValueFrom(requests.remove(id), { defaultValue: undefined });
    await expect(firstValueFrom(requests.get(id))).rejects.toEqual(new ApiError(404));
    expect((await firstValueFrom(requests.list())).counts).toEqual({
      new: 7,
      read: 1,
      open: 8,
      done: 1,
      spam: 0,
      trash: 0,
    });
  });

  it('carries the fake marker and fails as configured', async () => {
    const { requests, health } = setup(503);

    expect((requests as FakeContactRequestsApi).source).toBe(FAKE_API_MARKER);
    expect((health as FakeHealthApi).source).toBe(FAKE_API_MARKER);
    await expect(firstValueFrom(requests.list())).rejects.toEqual(new ApiError(503));
  });
});

describe('FakeHealthApi', () => {
  it('reports a ready backend', async () => {
    await expect(firstValueFrom(setup().health.get())).resolves.toEqual(FAKE_HEALTH);
  });
});
