import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { CALLER_HANDLES_FORBIDDEN } from '../api-client';
import { ApiError } from '../api-error';
import { FAKE_MODULES } from '../fake';

import { HttpModulesAdminApi, ModulesAdminApi } from './modules';

function setup(): { api: ModulesAdminApi; http: HttpTestingController } {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ModulesAdminApi, useClass: HttpModulesAdminApi },
    ],
  });

  return { api: TestBed.inject(ModulesAdminApi), http: TestBed.inject(HttpTestingController) };
}

describe('HttpModulesAdminApi', () => {
  it('reads the list uncached and switches a module by its id', async () => {
    const { api, http } = setup();
    const list = firstValueFrom(api.list());

    http.expectOne('/api/admin/modules').flush(FAKE_MODULES);
    await expect(list).resolves.toEqual(FAKE_MODULES);

    const switched = firstValueFrom(api.switch('project_services', true));
    const request = http.expectOne('/api/admin/modules/project_services');

    expect([request.request.method, request.request.body]).toEqual([
      'PUT',
      { active: true, confirmed: true },
    ]);
    expect(request.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    request.flush(FAKE_MODULES);
    await expect(switched).resolves.toEqual(FAKE_MODULES);
  });

  it('sends the project disclosure acknowledgement only on the confirmed activation', async () => {
    const { api, http } = setup();
    const switched = firstValueFrom(api.switch('project_services', true, false, 'reviewed'));
    const request = http.expectOne('/api/admin/modules/project_services');
    expect(request.request.body).toEqual({
      active: true,
      confirmed: true,
      confirmPrivacy: true,
      disclosureVersion: 'reviewed',
    });
    request.flush(FAKE_MODULES);
    await switched;
    http.verify();
  });

  it('preserves the conflict list and sends cascade only after explicit confirmation', async () => {
    const { api, http } = setup();
    const url = '/api/admin/modules/blog';
    const first = firstValueFrom(api.switch('blog', false));
    const request = http.expectOne(url);
    expect(request.request.body).toEqual({ active: false, confirmed: true });
    const details = { code: 'module_active_dependants', dependants: ['comments'] };
    request.flush(details, { status: 409, statusText: 'Conflict' });
    await expect(first).rejects.toMatchObject(details);
    const retry = firstValueFrom(api.switch('blog', false, true));
    const cascade = http.expectOne(url);
    expect(cascade.request.body).toEqual({ active: false, confirmed: true, cascade: true });
    cascade.flush(FAKE_MODULES);
    await retry;
    http.verify();
  });

  it('fails with the status of a refusal, for the dialog to explain', async () => {
    const { api, http } = setup();
    const refused = firstValueFrom(api.switch('newsletter', false));

    http
      .expectOne('/api/admin/modules/newsletter')
      .flush({}, { status: 404, statusText: 'Not Found' });
    await expect(refused).rejects.toEqual(expect.objectContaining({ status: 404 }));
    await expect(refused).rejects.toBeInstanceOf(ApiError);
  });

  it.each([true, false])('confirms the customer module choice (%s)', async active => {
    const { api, http } = setup();
    const switching = firstValueFrom(api.switch('customers', active));
    const request = http.expectOne('/api/admin/modules/customers');

    expect(request.request.body).toEqual({ active, confirmed: true });
    request.flush(FAKE_MODULES);
    await expect(switching).resolves.toEqual(FAKE_MODULES);
    http.verify();
  });

  it.each([true, false])('confirms comments privacy only on activation (%s)', async active => {
    const { api, http } = setup();
    const switching = firstValueFrom(api.switch('comments', active));
    const request = http.expectOne('/api/admin/modules/comments');

    expect(request.request.body).toEqual(
      active ? { active, confirmed: true, confirmPrivacy: true } : { active, confirmed: true },
    );
    request.flush(FAKE_MODULES);
    await expect(switching).resolves.toEqual(FAKE_MODULES);
    http.verify();
  });
});
