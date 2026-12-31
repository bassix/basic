import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { HttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import {
  ApiClient,
  ApiError,
  AuthApi,
  HttpOutboxApi,
  HttpUsersAdminApi,
  MeApi,
  MUTATION_DEADLINE_MS,
  OriginRefusal,
  PageAdministrationApi,
  provideAdminApi,
  toApiError,
} from '@basic/api';
import { FakeAuthApi } from '@basic/api/fake';
import { ToastService } from '@basic/components';
import { AdminLanguage } from '@basic/features/admin-language';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, of, Subject } from 'rxjs';

import { newsletterBulkCalls } from '../../../../testing/newsletter';

import { adminAuthInterceptor } from './admin-auth-interceptor';
import { AdminSession } from './admin-session';
import { PasswordConfirmation } from './password-confirmation';

@Component({ template: '' })
class Blank {}

function setup(): { http: HttpClient; backend: HttpTestingController; router: Router } {
  TestBed.configureTestingModule({
    providers: [
      provideAdminApi(adminAuthInterceptor),
      { provide: TranslocoService, useValue: { translate: (key: string) => key } },
      provideHttpClientTesting(),
      provideRouter([
        { path: 'login', component: Blank },
        { path: 'forbidden', component: Blank },
        { path: 'users', component: Blank },
      ]),
      { provide: AuthApi, useClass: FakeAuthApi },
      { provide: MeApi, useValue: { confirmPassword: () => of(undefined) } },
      {
        provide: AdminLanguage,
        useValue: { follow: () => Promise.resolve(), followAccount: () => Promise.resolve() },
      },
    ],
  });

  return {
    http: TestBed.inject(HttpClient),
    backend: TestBed.inject(HttpTestingController),
    router: TestBed.inject(Router),
  };
}

/** Sends a request, answers it with `status` and returns what reached the caller. */
async function answer(status: number, url = '/api/admin/users', method = 'GET'): Promise<unknown> {
  const http = TestBed.inject(HttpClient);
  const backend = TestBed.inject(HttpTestingController);
  const result = firstValueFrom(http.request(method, url)).catch((error: unknown) => error);

  backend
    .expectOne(url)
    .flush({ users: ['secret@example.com'] }, { status, statusText: 'Refused' });

  return result;
}

describe('adminAuthInterceptor', () => {
  it.each([
    [409, 'route_collision', 'pages/1/move', 'address'],
    [409, 'name_conflict', 'blog/tags/1/merge', 'taxonomy'],
    [422, 'validation', 'contents/1', 'translation'],
  ] as const)('explains %s %s in every admin language', async (status, code, path, key) => {
    const { http, backend } = setup();
    const url = '/api/admin/' + path;
    const result = firstValueFrom(http.post(url, {})).catch((error: unknown) => error);
    const details =
      status === 409
        ? { locale: 'pl', pageId: 'entry' }
        : { violations: [{ field: 'blocks.0.translations', code: 'language_disabled' }] };
    backend.expectOne(url).flush({ code, ...details }, { status, statusText: 'Refused' });
    expect(await result).toMatchObject({ status });
    expect(TestBed.inject(ToastService).toasts()).toMatchObject([
      { kind: 'error', message: 'admin.languageRefusal.' + key },
    ]);
    const sentences = new Set<string>();
    for (const locale of ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl']) {
      const file = join(__dirname, '..', '..', '..', '..', 'i18n', locale, 'admin.json');
      const texts = JSON.parse(readFileSync(file, 'utf8')) as {
        languageRefusal: Record<string, string>;
      };
      const sentence = texts.languageRefusal[key] ?? '';
      expect(sentence).toMatch(/^\S[^.!?]+\.$/);
      sentences.add(sentence);
    }
    expect(sentences.size).toBe(7);
  });

  it.each([
    ['/api/admin/blog/posts', 1],
    ['/api/admin/media', 0],
  ] as const)('says that a backup is running when saving at %s', async (url, notices) => {
    const { http, backend } = setup();
    const result = firstValueFrom(http.post(url, {})).catch((error: unknown) => error);
    backend
      .expectOne(url)
      .flush({ code: 'storage_busy' }, { status: 503, statusText: 'Service Unavailable' });
    expect(await result).toMatchObject({ status: 503 });
    expect(TestBed.inject(ToastService).toasts()).toMatchObject(
      Array.from({ length: notices }, () => ({
        kind: 'error',
        message: 'media.error.storageBusy',
      })),
    );
    // The caller learns that the person has read the cause; the media library says it itself.
    expect(toApiError(await result).explanation).toBe(
      notices ? 'media.error.storageBusy' : undefined,
    );
    // The next attempt takes the message away, another change does not.
    http.post('/api/admin/users', {}).subscribe();
    expect(TestBed.inject(ToastService).toasts()).toHaveLength(notices);
    http.post(url, {}).subscribe();
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
    const sentences = ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl'].map(locale => {
      const file = join(__dirname, '..', '..', '..', '..', 'i18n', locale, 'core.json');
      const texts = JSON.parse(readFileSync(file, 'utf8')) as {
        media: { error: { storageBusy: string } };
      };
      return texts.media.error.storageBusy;
    });
    expect(new Set(sentences).size).toBe(7);
  });

  it('leaves the fields to the form when the language is not the only violation', async () => {
    const { http, backend } = setup();
    const url = '/api/admin/contents/1';
    const result = firstValueFrom(http.post(url, {})).catch((error: unknown) => error);
    const violations = [
      { field: 'blocks.0.translations', code: 'language_disabled' },
      { field: 'name', code: 'required' },
    ];
    backend
      .expectOne(url)
      .flush({ code: 'validation', violations }, { status: 422, statusText: 'Refused' });
    expect(toApiError(await result)).toMatchObject({ violations, explanation: undefined });
    expect(TestBed.inject(ToastService).toasts()).toHaveLength(1);
  });

  it('leaves an empty newsletter list name to inline validation', async () => {
    const { http, backend } = setup();
    const url = '/api/admin/newsletter/lists';
    const result = firstValueFrom(http.post(url, { names: {} })).catch((error: unknown) => error);
    backend
      .expectOne(url)
      .flush(
        { code: 'validation', violations: [{ field: 'names', code: 'invalid' }] },
        { status: 422, statusText: 'Refused' },
      );
    expect(await result).toMatchObject({ status: 422 });
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
  });

  it('leaves ordinary slug confirmation and unrelated validation to the editor', async () => {
    const { http, backend } = setup();
    const url = '/api/admin/blog/categories';
    for (const [status, details] of [
      [409, { code: 'name_conflict', slugChanges: [] }],
      [422, { code: 'validation', violations: [{ field: 'title', code: 'required' }] }],
    ] as const) {
      const result = firstValueFrom(http.post(url, {})).catch((error: unknown) => error);
      backend.expectOne(url).flush(details, { status, statusText: 'Refused' });
      expect(await result).toMatchObject({ status });
    }
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
  });

  it('excludes human confirmation time and gives the single authorized mutation a fresh deadline', async () => {
    const { backend } = setup();
    jest.useFakeTimers();
    try {
      const received = jest.fn();
      const failed = jest.fn();
      TestBed.inject(ApiClient)
        .put('/api/admin/settings/identity', { siteName: 'Draft' })
        .subscribe({
          next: received,
          error: failed,
        });
      const initial = backend.expectOne('/api/admin/settings/identity');
      jest.advanceTimersByTime(MUTATION_DEADLINE_MS - 1);
      initial.flush(
        { code: 'password_confirmation_required' },
        { status: 403, statusText: 'Forbidden' },
      );
      await import('../../shared/password-confirmation');
      const prompt = TestBed.inject(PasswordConfirmation);
      expect(prompt.open()).toBe(true);
      jest.advanceTimersByTime(MUTATION_DEADLINE_MS + 1);
      expect(prompt.open()).toBe(true);
      expect(failed).not.toHaveBeenCalled();
      backend.expectNone('/api/admin/settings/identity');
      prompt.password.set('synthetic password');
      await prompt.confirm();
      const authorized = backend.expectOne('/api/admin/settings/identity');
      expect(authorized.request.body).toEqual(initial.request.body);
      jest.advanceTimersByTime(MUTATION_DEADLINE_MS - 1);
      expect(authorized.cancelled).toBe(false);
      authorized.flush({ saved: true });
      expect(received).toHaveBeenCalledTimes(1);
      expect(received).toHaveBeenCalledWith({ saved: true });
      jest.advanceTimersByTime(MUTATION_DEADLINE_MS);
      expect(failed).not.toHaveBeenCalled();
      backend.expectNone('/api/admin/settings/identity');
      backend.verify();
    } finally {
      jest.useRealTimers();
    }
  });
  it('sends the sign-in page with a notice and the current page when a request answers 401', async () => {
    const { router } = setup();
    const clear = jest.spyOn(TestBed.inject(AdminSession), 'clear');

    await router.navigateByUrl('/users');
    await answer(401);
    await new Promise(resolve => setTimeout(resolve));

    expect(clear).toHaveBeenCalled();
    expect(router.url).toBe('/login?notice=ended&returnTo=%2Fusers');
  });

  it('shows the notice page under the same address on 403 and gives the caller no data', async () => {
    const { router } = setup();
    const navigate = jest.spyOn(router, 'navigate');

    await router.navigateByUrl('/users');
    const users = firstValueFrom(TestBed.inject(ApiClient).get('/api/admin/users')).catch(
      (error: unknown) => error,
    );

    TestBed.inject(HttpTestingController)
      .expectOne('/api/admin/users')
      .flush({ users: ['secret@example.com'] }, { status: 403, statusText: 'Forbidden' });

    expect(navigate).toHaveBeenCalledWith(['/forbidden'], { skipLocationChange: true });
    expect(await users).toEqual(new ApiError(403));
    expect(JSON.stringify(await users)).not.toContain('secret');
  });

  it('keeps the page for a 403 that names the page address, which no right would change', async () => {
    const { router } = setup();
    const navigate = jest.spyOn(router, 'navigate');
    await router.navigateByUrl('/users');

    const refused = firstValueFrom(TestBed.inject(ApiClient).post('/api/admin/users', {})).catch(
      (error: unknown) => error,
    );
    TestBed.inject(HttpTestingController)
      .expectOne('/api/admin/users')
      .flush(
        { status: 403, code: 'origin_refused', origin: 'https://example.test' },
        { status: 403, statusText: 'Forbidden' },
      );

    expect(((await refused) as ApiError).code).toBe('origin_refused');
    expect(navigate).not.toHaveBeenCalled();
    expect(TestBed.inject(OriginRefusal).refused()).toBe(true);
    TestBed.inject(HttpTestingController)
      .expectOne('/api/site')
      .flush({ blog: { origin: 'https://site.test' } });
    expect(TestBed.inject(OriginRefusal).origin()).toBe('https://site.test');
  });

  it('keeps an opted-in batch caller on its page for 403, but still ends its session on 401', async () => {
    const { router } = setup();
    const navigate = jest.spyOn(router, 'navigate');
    const clear = jest.spyOn(TestBed.inject(AdminSession), 'clear');
    await router.navigateByUrl('/users');
    const api = TestBed.inject(ApiClient);

    const refused = firstValueFrom(
      api.post('/api/admin/contact-requests/one/spam', {}, { handleForbidden: true }),
    ).catch((error: unknown) => error);
    TestBed.inject(HttpTestingController)
      .expectOne('/api/admin/contact-requests/one/spam')
      .flush(null, { status: 403, statusText: 'Forbidden' });
    expect(await refused).toEqual(new ApiError(403));
    expect(navigate).not.toHaveBeenCalled();
    expect(router.url).toBe('/users');

    const ended = firstValueFrom(
      api.delete('/api/admin/contact-requests/one', {}, { handleForbidden: true }),
    ).catch((error: unknown) => error);
    TestBed.inject(HttpTestingController)
      .expectOne('/api/admin/contact-requests/one')
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(await ended).toEqual(new ApiError(401));
    expect(clear).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/login'], {
      queryParams: { notice: 'ended', returnTo: '/users' },
    });
  });

  it('passes caller-handled 403 through every reused bulk client without changing ordinary requests', async () => {
    const { backend, router } = setup();
    const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
    const outbox = TestBed.runInInjectionContext(() => new HttpOutboxApi());
    const users = TestBed.runInInjectionContext(() => new HttpUsersAdminApi());
    const client = TestBed.inject(ApiClient);
    const calls = [
      ...newsletterBulkCalls(),
      (handleForbidden: boolean) => outbox.get('one', { handleForbidden }),
      (handleForbidden: boolean) => outbox.archiveRetry('one', { handleForbidden }),
      (handleForbidden: boolean) => users.deactivate('one', { handleForbidden }),
      (handleForbidden: boolean) => client.get('/api/admin/users/one', {}, { handleForbidden }),
      (handleForbidden: boolean) => users.remove('one', { handleForbidden }),
    ];
    for (const call of calls) {
      for (const handled of [false, true]) {
        navigate.mockClear();
        const result = firstValueFrom(call(handled)).catch((error: unknown) => error);
        backend.expectOne(() => true).flush(null, { status: 403, statusText: 'Forbidden' });
        expect(await result).toEqual(new ApiError(403));
        expect(navigate).toHaveBeenCalledTimes(handled ? 0 : 1);
      }
    }
    backend.verify();
  });

  it('leaves 401 and 403 of the sign-in, sign-out, token and account requests to their caller', async () => {
    const { router } = setup();
    const navigate = jest.spyOn(router, 'navigate');

    await answer(401, '/api/login', 'POST');
    await answer(403, '/api/logout', 'POST');
    await answer(401, '/api/me');

    expect(navigate).not.toHaveBeenCalled();
  });

  it('passes every other failure through untouched', async () => {
    const { router } = setup();
    const navigate = jest.spyOn(router, 'navigate');

    expect(((await answer(409)) as { status: number }).status).toBe(409);
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('remembered-session step-up', () => {
  it('retries the complete Pages bulk delete after its route requires a password', async () => {
    const { backend } = setup();
    const items = [
      { id: 'page-one', version: 3 },
      { id: 'page-two', version: 7 },
    ];
    const result = firstValueFrom(
      TestBed.inject(PageAdministrationApi).bulk('delete', items, true),
    );
    const initial = backend.expectOne('/api/admin/pages/bulk');
    expect(initial.request.method).toBe('POST');
    expect(initial.request.body).toEqual({ action: 'delete', items, confirmPaths: true });
    initial.flush(
      { code: 'password_confirmation_required' },
      { status: 403, statusText: 'Forbidden' },
    );
    await import('../../shared/password-confirmation');
    const prompt = TestBed.inject(PasswordConfirmation);
    expect(prompt.open()).toBe(true);
    backend.expectNone('/api/admin/pages/bulk');
    prompt.password.set('synthetic password');
    await prompt.confirm();
    const retried = backend.expectOne('/api/admin/pages/bulk');
    expect(retried.request.body).toEqual(initial.request.body);
    const response = { items: items.map(({ id }) => ({ id, changed: true, reason: null })) };
    retried.flush(response);
    await expect(result).resolves.toEqual(response);
    backend.verify();
  });

  it('resubmits a refused action only after password confirmation succeeds', async () => {
    const { http, backend } = setup();
    const result = firstValueFrom(http.post('/api/admin/users/synthetic/profiles', {}));
    backend
      .expectOne('/api/admin/users/synthetic/profiles')
      .flush({ code: 'password_confirmation_required' }, { status: 403, statusText: 'Forbidden' });
    await import('../../shared/password-confirmation');
    const prompt = TestBed.inject(PasswordConfirmation);
    expect(prompt.open()).toBe(true);
    prompt.password.set('synthetic password');
    await prompt.confirm();
    backend.expectOne('/api/admin/users/synthetic/profiles').flush({ done: true });
    await expect(result).resolves.toEqual({ done: true });
    backend.verify();
  });
  it('never resubmits after cancellation or navigates to the forbidden page for a password prompt', async () => {
    const { http, backend, router } = setup();
    const navigate = jest.spyOn(router, 'navigate');
    const result = firstValueFrom(http.post('/api/admin/users/synthetic/profiles', {})).catch(
      (error: unknown) => error,
    );
    backend
      .expectOne('/api/admin/users/synthetic/profiles')
      .flush({ code: 'password_confirmation_required' }, { status: 403, statusText: 'Forbidden' });
    await import('../../shared/password-confirmation');
    TestBed.inject(PasswordConfirmation).cancel();
    const error = await result;
    expect(error).toMatchObject({ status: 403 });
    expect(navigate).not.toHaveBeenCalled();
    backend.verify();
  });

  it('discards a password refusal when its session ends before the prompt loads', async () => {
    const { http, backend } = setup();
    const result = firstValueFrom(http.post('/api/admin/users/synthetic/profiles', {})).catch(
      (error: unknown) => error,
    );
    backend
      .expectOne('/api/admin/users/synthetic/profiles')
      .flush({ code: 'password_confirmation_required' }, { status: 403, statusText: 'Forbidden' });
    TestBed.inject(AdminSession).clear();
    await expect(result).resolves.toMatchObject({ status: 403 });
    expect(TestBed.inject(PasswordConfirmation).open()).toBe(false);
    backend.verify();
  });
});

describe('password question and the page that asked', () => {
  const URL = '/api/admin/users/synthetic/profiles';
  const REFUSED = { code: 'password_confirmation_required' };
  const FORBIDDEN = { status: 403, statusText: 'Forbidden' };

  async function sent(): Promise<
    ReturnType<typeof setup> & { result: Promise<unknown>; prompt: PasswordConfirmation }
  > {
    const test = setup();
    await test.router.navigateByUrl('/users');
    const result = firstValueFrom(test.http.post(URL, {})).catch((error: unknown) => error);
    await import('../../shared/password-confirmation');
    return { ...test, result, prompt: TestBed.inject(PasswordConfirmation) };
  }

  it('opens nothing and sends nothing again for a refusal that arrives on another page', async () => {
    const { backend, router, result, prompt } = await sent();
    const request = backend.expectOne(URL);
    await router.navigateByUrl('/login');
    request.flush(REFUSED, FORBIDDEN);

    await expect(result).resolves.toMatchObject({ status: 403 });
    expect(prompt.open()).toBe(false);
    backend.verify();
  });

  it('ends an open question with the page, and keeps it for another query or fragment', async () => {
    const { backend, router, result, prompt } = await sent();
    backend.expectOne(URL).flush(REFUSED, FORBIDDEN);
    await new Promise(resolve => setTimeout(resolve));
    await router.navigateByUrl('/users?page=2#row');
    expect(prompt.open()).toBe(true);
    await router.navigateByUrl('/login');

    expect(prompt.open()).toBe(false);
    await expect(result).resolves.toMatchObject({ status: 403 });
    backend.verify();
  });

  it('sends nothing again when the password is confirmed after the page has changed', async () => {
    const { backend, router, result, prompt } = await sent();
    const checked = new Subject<undefined>();
    jest.spyOn(TestBed.inject(MeApi), 'confirmPassword').mockReturnValue(checked);
    backend.expectOne(URL).flush(REFUSED, FORBIDDEN);
    await new Promise(resolve => setTimeout(resolve));
    prompt.password.set('synthetic password');
    const confirming = prompt.confirm();
    await router.navigateByUrl('/login');
    checked.next(undefined);
    checked.complete();
    await confirming;

    await expect(result).resolves.toMatchObject({ status: 403 });
    backend.verify();
  });

  it('lets "Save" in a leave question ask for the password while the navigation waits', async () => {
    const { backend, router, http } = setup();
    router.resetConfig([
      {
        path: 'users',
        component: Blank,
        canDeactivate: [() => firstValueFrom(http.post(URL, {})).then(() => true)],
      },
      { path: 'login', component: Blank },
    ]);
    const { RouterTestingHarness } = await import('@angular/router/testing');
    await RouterTestingHarness.create('/users');
    const left = router.navigateByUrl('/login');
    await new Promise(resolve => setTimeout(resolve));
    backend.expectOne(URL).flush(REFUSED, FORBIDDEN);
    await import('../../shared/password-confirmation');
    await new Promise(resolve => setTimeout(resolve));
    const prompt = TestBed.inject(PasswordConfirmation);
    expect(prompt.open()).toBe(true);
    prompt.password.set('synthetic password');
    await prompt.confirm();
    backend.expectOne(URL).flush({ saved: true });

    await expect(left).resolves.toBe(true);
    expect(router.url).toBe('/login');
    backend.verify();
  });

  it('forgets a refusal of an earlier visit of the same page', async () => {
    const { backend, router, result, prompt } = await sent();
    const request = backend.expectOne(URL);
    await router.navigateByUrl('/login');
    await router.navigateByUrl('/users');
    request.flush(REFUSED, FORBIDDEN);

    await expect(result).resolves.toMatchObject({ status: 403 });
    expect(prompt.open()).toBe(false);
    backend.verify();
  });

  it('does not send an abandoned request with the question of the new visit', async () => {
    const { backend, router, http, result, prompt } = await sent();
    const abandoned = backend.expectOne(URL);
    await router.navigateByUrl('/login');
    await router.navigateByUrl('/users');
    const fresh = firstValueFrom(http.put(URL, {}));
    backend.expectOne(URL).flush(REFUSED, FORBIDDEN);
    await new Promise(resolve => setTimeout(resolve));
    expect(prompt.open()).toBe(true);
    abandoned.flush(REFUSED, FORBIDDEN);
    await expect(result).resolves.toMatchObject({ status: 403 });
    prompt.password.set('synthetic password');
    await prompt.confirm();
    const repeated = backend.expectOne(URL);
    expect(repeated.request.method).toBe('PUT');
    repeated.flush({ done: true });

    await expect(fresh).resolves.toEqual({ done: true });
    backend.verify();
  });

  it('asks for a request that a page sends while the router puts it up', async () => {
    const { backend, router, http } = setup();
    let loaded: Promise<unknown> | undefined;
    @Component({ template: '' })
    class Loading {
      constructor() {
        loaded = firstValueFrom(http.get(URL)).catch((error: unknown) => error);
      }
    }
    router.resetConfig([{ path: 'users', component: Loading }]);
    const { RouterTestingHarness } = await import('@angular/router/testing');
    await RouterTestingHarness.create('/users');
    backend.expectOne(URL).flush(REFUSED, FORBIDDEN);
    await import('../../shared/password-confirmation');
    await new Promise(resolve => setTimeout(resolve));
    const prompt = TestBed.inject(PasswordConfirmation);
    expect(prompt.open()).toBe(true);
    prompt.cancel();
    await loaded;
  });
});
