import { DOCUMENT } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, ErrorHandler } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ApiError, AuthApi } from '@basic/api';
import {
  FAKE_ADMIN,
  FAKE_API_OPTIONS,
  FAKE_LIMITED,
  FAKE_PASSWORD,
  FakeAuthApi,
} from '@basic/api/fake';
import { SITE_NAME_FALLBACK } from '@basic/contexts/website/admin/site';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { StaleBuild } from '@basic/features/stale-build';
import { formatDuration, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { throwError } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import { find, frame } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';

import { AdminLogin } from './admin-login';
import { AdminSession } from './admin-session';

@Component({ selector: 'bx-test-page', template: 'page' })
class Page {}

let harness: RouterTestingHarness;

async function open(url = '/login', language: Locale = 'en'): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([
        { path: 'login', component: AdminLogin },
        { path: '', component: Page },
        { path: 'contact-requests', component: Page },
      ]),
      { provide: AuthApi, useClass: FakeAuthApi },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
      { provide: SITE_NAME_FALLBACK, useValue: 'Acme' },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  // the app initializer of the admin loads the language before the first render
  await TestBed.inject(AdminLanguage).follow(language);
  harness = await RouterTestingHarness.create(url);
  await settle(harness.fixture);
  await frame();
  await settle(harness.fixture);

  return harness.fixture.nativeElement as HTMLElement;
}

function type(root: HTMLElement, selector: string, value: string): void {
  const input = find<HTMLInputElement>(root, selector);

  input.value = value;
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new Event('blur'));
}

/** Fills the form, submits it and waits until the answer is on the page. */
async function signIn(root: HTMLElement, email: string, password = FAKE_PASSWORD): Promise<void> {
  type(root, 'input[name="email"]', email);
  type(root, 'input[name="password"]', password);
  find(root, 'button[type="submit"]').click();

  for (let round = 0; round < 4; round += 1) {
    await settle(harness.fixture);
  }

  await frame();
  harness.fixture.detectChanges();
}

const alertText = (root: HTMLElement): string =>
  find(root, 'bx-alert [role="alert"]').textContent?.trim() ?? '';

beforeAll(() => polyfillDialog());
afterEach(() => {
  jest.restoreAllMocks();
});

describe('AdminLogin', () => {
  it.each([...SUPPORTED_LOCALES])(
    'renders a translated page title and heading, never a raw key, in %s (#1040)',
    async language => {
      const root = await open('/login', language);
      const rawKey = /\b(?:admin|shell|common)\.[A-Za-z]+(?:\.[A-Za-z]+)*\b/;

      expect(document.title).not.toMatch(rawKey);
      expect(document.title).toContain('Acme');
      expect(find(root, 'h1').textContent).not.toMatch(rawKey);
      expect(root.textContent).not.toMatch(rawKey);
    },
  );

  it('renders e-mail, password, the hidden honeypot and the login token', async () => {
    const root = await open();
    const honeypot = find(root, 'input[name="site_ref"]');

    expect(find(root, 'h1').textContent).toBe('Sign in');
    expect(find(root, 'input[name="email"]').getAttribute('type')).toBe('email');
    expect(
      find(root, 'label[for="' + find(root, 'input[name="email"]').id + '"]').textContent,
    ).toContain('E-mail address');
    expect(find(root, 'input[name="password"]').getAttribute('autocomplete')).toBe(
      'current-password',
    );
    expect(find(root, 'input[name="password"]').getAttribute('type')).toBe('password');
    expect(
      ['tabindex', 'autocomplete', 'aria-hidden'].map(name => honeypot.getAttribute(name)),
    ).toEqual(['-1', 'off', 'true']);
    expect(
      ['data-1p-ignore', 'data-lpignore', 'data-bwignore', 'data-form-type'].map(name =>
        honeypot.getAttribute(name),
      ),
    ).toEqual(['', 'true', '', 'other']);
    expect(honeypot.className).toBe('hp');
    // the honeypot follows the password field, so a manager takes the first text input before it for the username
    expect(
      find(root, 'input[name="password"]').compareDocumentPosition(honeypot) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(find(root, 'input[name="email"]').getAttribute('autocomplete')).toBe('username');
    expect(
      Array.from(root.querySelectorAll<HTMLInputElement>('input[type="hidden"]')).map(
        input => input.name,
      ),
    ).toEqual(['ts0', 'ts', 'nonce', 'sig']);
  });

  it('shows one neutral message for a wrong password, an unknown address, a pending and a deactivated account', async () => {
    const root = await open();
    const login = jest.spyOn(TestBed.inject(AuthApi), 'login');
    const messages: string[] = [];

    // the backend answers every refusal of the credentials with the same 401 (R-95-15); a refused token looks alike
    for (const refusal of [
      new ApiError(401, { code: 'invalid_credentials' }),
      new ApiError(401),
      new ApiError(422, { code: 'token_invalid' }),
    ]) {
      login.mockReturnValueOnce(throwError(() => refusal));
      await signIn(root, 'pending@example.com', 'whatever-it-is');
      messages.push(alertText(root));
    }

    await signIn(root, FAKE_ADMIN.email, 'wrong-password');
    messages.push(alertText(root));

    expect(new Set(messages).size).toBe(1);
    expect(messages[0]).toContain('Sign-in failed');
    expect(find<HTMLInputElement>(root, 'input[name="password"]').value).toBe('');
    expect(root.textContent).not.toContain('Enter your password.');
    expect(TestBed.inject(AdminSession).me()).toBeNull();
    expect(document.activeElement?.getAttribute('name')).toBe('email');
  });

  it('shows no sign-in failure text when the backend refuses the page address', async () => {
    const root = await open();
    jest
      .spyOn(TestBed.inject(AuthApi), 'login')
      .mockReturnValueOnce(throwError(() => new ApiError(403, { code: 'origin_refused' })));

    await signIn(root, FAKE_ADMIN.email, 'a-password');

    expect(root.querySelector('.outcome')).toBeNull();
    expect(root.textContent).not.toContain('Sign-in failed');
    expect(TestBed.inject(AdminSession).me()).toBeNull();
  });

  it('shows the wait of a 429 from Retry-After', async () => {
    const root = await open();

    await signIn(root, FAKE_LIMITED.email);

    expect(find(root, 'bx-rate-limit-notice').textContent).toContain(
      formatDuration(FAKE_LIMITED.retryAfter, 'en'),
    );
  });

  it('opens the requested page after sign-in', async () => {
    const root = await open('/login?returnTo=%2Fcontact-requests');

    await signIn(root, FAKE_ADMIN.email);

    expect(TestBed.inject(Router).url).toBe('/contact-requests');
    expect(TestBed.inject(AdminSession).me()).toEqual(FAKE_ADMIN);
  });

  it('ignores a returnTo outside the app and opens the dashboard', async () => {
    const root = await open('/login?returnTo=%2F%2Fevil.example');

    await signIn(root, FAKE_ADMIN.email);

    expect(TestBed.inject(Router).url).toBe('/');
  });

  it('fetches a new token with the old ts0 after token_expired and sends once more', async () => {
    const root = await open();
    const api = TestBed.inject(AuthApi);
    // the token the page holds (a second fetch here could fall into the next second and carry another ts0)
    const ts0 = Number(find<HTMLInputElement>(root, 'input[name="ts0"]').value);
    const token = jest.spyOn(api, 'formToken');
    const login = jest.spyOn(api, 'login');

    login.mockReturnValueOnce(throwError(() => new ApiError(422, { code: 'token_expired' })));
    await signIn(root, FAKE_ADMIN.email);

    expect(token).toHaveBeenCalledWith('login', expect.objectContaining({ ts0 }));
    expect(login).toHaveBeenCalledTimes(2);
    expect(TestBed.inject(Router).url).toBe('/');
  });

  it('sends the honeypot as it was left and the token next to the credentials', async () => {
    const root = await open();
    const login = jest.spyOn(TestBed.inject(AuthApi), 'login');

    await signIn(root, ` ${FAKE_ADMIN.email} `);

    const { email, password, hp, ts0, ts, nonce, sig } = login.mock.calls[0]?.[0] ?? {};

    expect([email, password, hp]).toEqual([FAKE_ADMIN.email, FAKE_PASSWORD, '']);
    expect([typeof ts0, typeof ts, nonce?.length, sig?.length]).toEqual([
      'number',
      'number',
      32,
      64,
    ]);
  });

  it('announces the notice of an ended session, a sign-out and an e-mail change', async () => {
    const root = await open('/login?notice=ended');

    expect(find(root, 'bx-alert').textContent).toContain('Your session has ended');

    TestBed.resetTestingModule();
    const signedOut = await open('/login?notice=signedOut&returnTo=%2Fusers');

    expect(find(signedOut, 'bx-alert').textContent).toContain('You have signed out');

    TestBed.resetTestingModule();
    const changed = await open('/login?notice=emailChanged');

    expect(find(changed, 'bx-alert').textContent).toContain(
      'Your e-mail address is changed. Please sign in with the new address.',
    );
  });

  it('names the empty fields instead of sending', async () => {
    const root = await open();
    const login = jest.spyOn(TestBed.inject(AuthApi), 'login');

    find(root, 'button[type="submit"]').click();
    await settle(harness.fixture);

    expect(login).not.toHaveBeenCalled();
    expect(
      Array.from(root.querySelectorAll('[aria-invalid="true"]')).map(input =>
        input.getAttribute('name'),
      ),
    ).toEqual(['email', 'password']);
  });

  it('shows no error when navigation rejects with a missing chunk after sign-in', async () => {
    const root = await open();
    const texts = TestBed.inject(TranslocoService);
    jest.spyOn(TestBed.inject(StaleBuild), 'leaving').mockResolvedValue(true);
    jest
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockRejectedValueOnce(
        new TypeError('Failed to fetch dynamically imported module: https://example/a.js'),
      );

    await signIn(root, FAKE_ADMIN.email);

    expect(TestBed.inject(AdminSession).me()).toEqual(FAKE_ADMIN);
    expect(root.querySelector('bx-alert')).toBeNull();
    expect(root.textContent).not.toContain(texts.translate('auth.login.unavailable.title'));
    expect(root.textContent).not.toContain(texts.translate('auth.login.refused.title'));
    expect(root.textContent).not.toContain(texts.translate('auth.login.refused.text'));
    expect(find(root, 'form').getAttribute('aria-busy')).toBe('true');
  });

  it('leaves the button usable when a missing chunk fails after stale reload failed', async () => {
    const root = await open();
    TestBed.inject(StaleBuild).markFailed();
    jest
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockRejectedValueOnce(
        new TypeError('Failed to fetch dynamically imported module: https://example/a.js'),
      );

    await signIn(root, FAKE_ADMIN.email);

    const submitButton = find<HTMLButtonElement>(root, 'button[type="submit"]');
    expect(TestBed.inject(AdminSession).me()).toEqual(FAKE_ADMIN);
    expect(root.querySelector('bx-alert')).toBeNull();
    expect(find(root, 'form').getAttribute('aria-busy')).toBeNull();
    expect(submitButton.getAttribute('aria-busy')).toBeNull();
    expect(submitButton.disabled).toBe(false);
  });

  it('leaves the button usable when a missing chunk hits an unreachable server', async () => {
    const root = await open();
    const texts = TestBed.inject(TranslocoService);
    const stale = TestBed.inject(StaleBuild);
    const view = TestBed.inject(DOCUMENT).defaultView;
    const previous = view === null ? undefined : Object.getOwnPropertyDescriptor(view, 'fetch');

    if (view !== null) {
      Object.defineProperty(view, 'fetch', {
        configurable: true,
        writable: true,
        value: jest.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
      });
    }

    try {
      jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockImplementationOnce(() => {
        void stale.leave('/');
        return Promise.reject(
          new TypeError('Failed to fetch dynamically imported module: https://example/a.js'),
        );
      });

      await signIn(root, FAKE_ADMIN.email);

      const submitButton = find<HTMLButtonElement>(root, 'button[type="submit"]');
      expect(TestBed.inject(AdminSession).me()).toEqual(FAKE_ADMIN);
      expect(stale.failed()).toBe(true);
      expect(root.querySelector('bx-alert')).toBeNull();
      expect(root.textContent).not.toContain(texts.translate('auth.login.unavailable.title'));
      expect(root.textContent).not.toContain(texts.translate('auth.login.refused.title'));
      expect(root.textContent).not.toContain(texts.translate('auth.login.refused.text'));
      expect(find(root, 'form').getAttribute('aria-busy')).toBeNull();
      expect(submitButton.getAttribute('aria-busy')).toBeNull();
      expect(submitButton.disabled).toBe(false);
    } finally {
      if (view !== null) {
        if (previous === undefined) {
          delete (view as { fetch?: unknown }).fetch;
        } else {
          Object.defineProperty(view, 'fetch', previous);
        }
      }
    }
  });

  it('hands a non-chunk navigation error to ErrorHandler and leaves the form usable', async () => {
    const root = await open();
    const failure = new Error('Unexpected navigation failure');
    const handleError = jest
      .spyOn(TestBed.inject(ErrorHandler), 'handleError')
      .mockImplementation(() => undefined);
    jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockRejectedValueOnce(failure);

    await signIn(root, FAKE_ADMIN.email);

    const submitButton = find<HTMLButtonElement>(root, 'button[type="submit"]');
    expect(handleError).toHaveBeenCalledTimes(1);
    expect(handleError).toHaveBeenCalledWith(failure);
    expect(TestBed.inject(AdminSession).me()).toEqual(FAKE_ADMIN);
    expect(root.querySelector('bx-alert')).toBeNull();
    expect(find(root, 'form').getAttribute('aria-busy')).toBeNull();
    expect(submitButton.getAttribute('aria-busy')).toBeNull();
    expect(submitButton.disabled).toBe(false);
  });

  it('shows the unavailable alert when sign-in itself fails with a server error', async () => {
    const root = await open();
    const texts = TestBed.inject(TranslocoService);
    jest
      .spyOn(TestBed.inject(AuthApi), 'login')
      .mockReturnValueOnce(throwError(() => new ApiError(503)));

    await signIn(root, FAKE_ADMIN.email);

    expect(alertText(root)).toContain(texts.translate('auth.login.unavailable.title'));
    expect(TestBed.inject(AdminSession).me()).toBeNull();
  });
});
