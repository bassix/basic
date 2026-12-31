import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { FAKE_ADMIN } from '../../../../api/fake';

import { HttpMeApi, MeApi } from './me';

function setup(): { api: MeApi; http: HttpTestingController } {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: MeApi, useClass: HttpMeApi },
    ],
  });

  return { api: TestBed.inject(MeApi), http: TestBed.inject(HttpTestingController) };
}

describe('HttpMeApi', () => {
  it('changes name and language with a merge patch of /api/me and answers the account', async () => {
    const { api, http } = setup();
    const me = firstValueFrom(api.update({ displayName: null, locale: 'de' }));
    const request = http.expectOne('/api/me');

    expect([request.request.method, request.request.headers.get('Content-Type')]).toEqual([
      'PATCH',
      'application/merge-patch+json',
    ]);
    expect(request.request.body).toEqual({ displayName: null, locale: 'de' });
    request.flush({ ...FAKE_ADMIN, displayName: '', locale: 'de' });
    await expect(me).resolves.toEqual({ ...FAKE_ADMIN, displayName: '', locale: 'de' });
  });

  it('changes the password with POST /api/me/change-password', async () => {
    const { api, http } = setup();
    const body = { currentPassword: 'old-password', newPassword: 'new-password' };
    const done = firstValueFrom(api.changePassword(body), { defaultValue: undefined });
    const request = http.expectOne('/api/me/change-password');

    expect([request.request.method, request.request.headers.get('Content-Type')]).toEqual([
      'POST',
      'application/json',
    ]);
    expect(request.request.body).toEqual(body);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await expect(done).resolves.toBeNull();
  });
});
