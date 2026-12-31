import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

import { FakeMailAccountApi } from './fake/fake-mail-account';
import { HttpMailAccountApi, type MailAccountUpdate } from './mail-account';

it('keeps module_off in the fake account even after SMTP verification and clears it on activation', async () => {
  const api = new FakeMailAccountApi();
  api.newsletterModuleActive = false;
  expect((await firstValueFrom(api.get())).runtime.newsletterBlockedReason).toBe('module_off');
  expect((await firstValueFrom(api.verifySmtp(0))).account.runtime.newsletterBlockedReason).toBe(
    'module_off',
  );
  api.newsletterModuleActive = true;
  expect((await firstValueFrom(api.get())).runtime.newsletterBlockedReason).toBeNull();
});

describe('HttpMailAccountApi', () => {
  let api: HttpMailAccountApi;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), ApiClient],
    });
    api = TestBed.runInInjectionContext(() => new HttpMailAccountApi());
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('loads the redacted account without transfer caching', () => {
    let runtime: { mode: string; route: string } | undefined;
    api.get().subscribe(account => (runtime = account.runtime));
    const request = http.expectOne('/api/admin/mail-account');
    const cache = request.request.transferCache;
    request.flush({
      id: 'active',
      version: 0,
      label: 'Primary mailbox',
      fromName: '',
      runtime: { mode: 'staging', route: 'sink' },
      smtp: {
        host: '',
        port: 587,
        encryption: 'starttls',
        username: '',
        hasPassword: false,
        verified: false,
      },
      imap: {
        host: '',
        port: 993,
        encryption: 'tls',
        username: '',
        hasPassword: false,
        verified: false,
      },
    });
    expect(cache).toBe(false);
    expect(runtime).toEqual({ mode: 'staging', route: 'sink' });
  });

  it('omits untouched passwords and sends an explicit empty password only for a clear', () => {
    const body: MailAccountUpdate = {
      version: 3,
      label: 'Primary',
      fromName: 'Site',
      smtp: { host: 'smtp.example.test', port: 587, encryption: 'starttls', username: 'sender' },
      imap: { host: '', port: 993, encryption: 'tls', username: 'reader', password: '' },
    };
    api.save(body).subscribe();
    const request = http.expectOne({ method: 'PUT', url: '/api/admin/mail-account' });
    expect(request.request.body).toEqual(body);
    const sent = request.request.body as MailAccountUpdate;
    expect('password' in sent.smtp).toBe(false);
    expect(sent.imap.password).toBe('');
    request.flush({
      id: 'active',
      version: 4,
      label: 'Primary',
      fromName: 'Site',
      smtp: {
        host: 'smtp.example.test',
        port: 587,
        encryption: 'starttls',
        username: 'sender',
        hasPassword: true,
        verified: false,
      },
      imap: {
        host: '',
        port: 993,
        encryption: 'tls',
        username: 'reader',
        hasPassword: false,
        verified: false,
      },
    });
  });

  it('verifies the selected SMTP account and returns stage outcomes', () => {
    let runtime: { mode: string; route: string } | undefined;
    api.verifySmtp(8).subscribe(result => (runtime = result.account.runtime));
    const request = http.expectOne('/api/admin/mail-account/verify-smtp');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ version: 8 });
    request.flush({
      account: {
        id: 'active',
        version: 9,
        label: 'Primary',
        fromName: '',
        runtime: { mode: 'staging', route: 'account' },
        smtp: {
          host: 'smtp.example.test',
          port: 587,
          encryption: 'starttls',
          username: 'mailer',
          hasPassword: true,
          verified: true,
          activated: true,
        },
        imap: {
          host: '',
          port: 993,
          encryption: 'tls',
          username: '',
          hasPassword: false,
          verified: false,
        },
      },
      verified: true,
      activated: true,
      stages: [{ name: 'connect', status: 'passed' }],
      errorCode: null,
    });
    expect(runtime).toEqual({ mode: 'staging', route: 'account' });
  });

  it('checks IMAP authentication and folder choices without claiming APPEND permission', () => {
    let folders: readonly string[] | undefined;
    let canAppend: boolean | null | undefined;
    api.verifyImap(8).subscribe(result => {
      folders = result.folders;
      canAppend = result.canAppend;
    });
    const request = http.expectOne('/api/admin/mail-account/verify-imap');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ version: 8 });
    request.flush({
      account: {},
      verified: true,
      folders: ['Sent', 'Archive'],
      detectedSent: 'Sent',
      canAppend: null,
      errorCode: null,
    });
    expect(folders).toEqual(['Sent', 'Archive']);
    expect(canAppend).toBeNull();
  });

  it('loads the configured test-recipient allowlist without transfer caching', () => {
    api.testRecipients().subscribe();
    const request = http.expectOne('/api/admin/mail-account/test-recipients');
    expect(request.request.method).toBe('GET');
    expect(request.request.transferCache).toBe(false);
    request.flush({ items: ['contact@example.test'] });
  });

  it('sends and checks an idempotent test-mail request without caching status', () => {
    const requestBody = {
      version: 9,
      id: '3d813cbb-47fb-42ba-91df-831e1593ac29',
      recipient: 'operator@example.test',
    };
    api.sendTestMail(requestBody).subscribe();
    const post = http.expectOne('/api/admin/mail-account/test-mail');
    expect(post.request.body).toEqual(requestBody);
    post.flush({ intentId: 'intent-1', status: 'queued' });
    api.testMailStatus(requestBody.id).subscribe();
    const status = http.expectOne(`/api/admin/mail-account/test-mail/${requestBody.id}`);
    expect(status.request.method).toBe('GET');
    expect(status.request.transferCache).toBe(false);
    status.flush({ status: 'accepted' });
  });
});
