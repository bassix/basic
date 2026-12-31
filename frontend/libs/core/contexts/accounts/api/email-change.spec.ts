import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { EmailChangeApi } from './email-change';

it('keeps the e-mail link in POST bodies for both entries and distinguishes read-only checks', async () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const api = TestBed.inject(EmailChangeApi);
  const http = TestBed.inject(HttpTestingController);
  const body = { token: 'synthetic', hp: '', ts0: 1, ts: 1, nonce: 'synthetic', sig: 'signed' };
  for (const entry of ['admin', 'account'] as const) {
    const checking = firstValueFrom(api.check(entry, body));
    const check = http.expectOne('/api/account/email/' + entry + '/check');
    expect(check.request.method).toBe('POST');
    expect(check.request.body).toEqual(body);
    check.flush({ newEmail: 'new@example.invalid' });
    await expect(checking).resolves.toEqual({ newEmail: 'new@example.invalid' });
    const confirming = firstValueFrom(api.confirm(entry, body));
    const confirm = http.expectOne('/api/account/email/' + entry + '/confirm');
    expect(confirm.request.method).toBe('POST');
    expect(confirm.request.body).toEqual(body);
    confirm.flush(null);
    await confirming;
  }
  const changing = firstValueFrom(
    api.request('new@example.invalid', 'synthetic password', 'account'),
  );
  const request = http.expectOne('/api/me/email');
  expect(request.request.body).toEqual({
    newEmail: 'new@example.invalid',
    password: 'synthetic password',
    entry: 'account',
  });
  request.flush(null, { status: 202, statusText: 'Accepted' });
  await changing;
  http.verify();
});
