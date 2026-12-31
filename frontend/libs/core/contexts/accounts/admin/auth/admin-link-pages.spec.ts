import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ApiError, AuthApi } from '@basic/api';
import {
  FAKE_ADMIN,
  FAKE_API_OPTIONS,
  FAKE_COMPROMISED_PASSWORD,
  FAKE_EXPIRED_LINK,
  FAKE_UNCHECKED_PASSWORD,
  FakeAuthApi,
} from '@basic/api/fake';
import { SITE_NAME_FALLBACK } from '@basic/contexts/website/admin/site';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { formatDuration, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { throwError, Subject } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import { fieldLocks, find, frame } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';

import { AdminForgotPassword } from './admin-forgot-password';
import { AdminLogin } from './admin-login';
import { AdminSetPassword } from './admin-set-password';

let harness: RouterTestingHarness;

async function open(url: string, locale: Locale = 'en'): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([
        { path: 'login', component: AdminLogin },
        { path: 'forgot-password', component: AdminForgotPassword },
        { path: 'reset-password', component: AdminSetPassword, data: { purpose: 'reset' } },
        { path: 'invitation', component: AdminSetPassword, data: { purpose: 'invite' } },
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
  await TestBed.inject(AdminLanguage).follow(locale);
  harness = await RouterTestingHarness.create(url);
  await quiet();

  return harness.fixture.nativeElement as HTMLElement;
}

async function quiet(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await settle(harness.fixture);
  }

  await frame();
  harness.fixture.detectChanges();
}

async function send(root: HTMLElement, selector: string, value: string): Promise<void> {
  const input = find<HTMLInputElement>(root, selector);

  input.value = value;
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new Event('blur'));
  find(root, 'button[type="submit"]').click();
  await quiet();
}

const text = (root: HTMLElement): string => root.textContent?.replace(/\s+/g, ' ') ?? '';

const backToWebsite = (locale: Locale): string =>
  (
    JSON.parse(
      readFileSync(join(__dirname, '..', '..', '..', '..', 'i18n', locale, 'core.json'), 'utf8'),
    ) as {
      auth: { backToWebsite: string };
    }
  ).auth.backToWebsite;

beforeAll(() => polyfillDialog());
afterEach(() => jest.restoreAllMocks());

describe('the way back to the website (R-32-16)', () => {
  it.each([
    ['/login'],
    ['/forgot-password'],
    ['/reset-password?token=demo'],
    ['/invitation?token=demo'],
    ['/reset-password'],
    ['/invitation'],
  ])('%s links to the website with the text and with the logo', async url => {
    const root = await open(url);
    const link = find(root, 'a.website');
    const logo = find(root, 'a.home');

    expect(link.textContent).toBe('Back to the website');
    expect(link.getAttribute('href')).toBe('/en');
    expect(logo.getAttribute('href')).toBe('/en');
    expect(logo.getAttribute('aria-label')).toBe('Back to the website');
    expect(find(logo, 'bx-logo svg').getAttribute('aria-label')).toBe('Acme');
  });

  it.each(SUPPORTED_LOCALES)(
    'leads to the website in the language of the page, %s',
    async locale => {
      const root = await open('/login', locale);

      expect(find(root, 'a.website').textContent).toBe(backToWebsite(locale));
      expect(find(root, 'a.website').getAttribute('href')).toBe(`/${locale}`);
      expect(find(root, 'a.home').getAttribute('href')).toBe(`/${locale}`);
    },
  );

  it('follows a language switch on the page', async () => {
    const root = await open('/login');

    await TestBed.inject(AdminLanguage).choose('fr');
    await quiet();

    expect(find(root, 'a.website').getAttribute('href')).toBe('/fr');
    expect(find(root, 'a.home').getAttribute('href')).toBe('/fr');
  });
});

describe('an untouched required field (issue 358)', () => {
  it.each([
    ['/invitation?token=demo', 'input[type="password"]', 'Enter a password.'],
    ['/reset-password?token=demo', 'input[type="password"]', 'Enter a password.'],
    ['/forgot-password', 'input[type="email"]', 'Enter a valid e-mail address.'],
  ])('%s shows no error before input, the empty submit shows it', async (url, field, message) => {
    const root = await open(url);

    expect(find(root, field).getAttribute('aria-invalid')).toBeNull();
    expect(root.querySelector('.error')).toBeNull();

    find(root, 'button[type="submit"]').click();
    await quiet();

    expect(find(root, field).getAttribute('aria-invalid')).toBe('true');
    expect(find(root, '.error').textContent).toContain(message);
    expect(document.activeElement).toBe(find(root, field));
  });

  it('shows the error once the person left the empty field', async () => {
    const root = await open('/invitation?token=demo');
    const input = find(root, 'input[type="password"]');

    input.dispatchEvent(new Event('blur'));
    await quiet();

    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(find(root, '.error').textContent).toContain('Enter a password.');
  });
});

describe('AdminForgotPassword', () => {
  it('leaves an origin refusal to the shared notice', async () => {
    const root = await open('/forgot-password');
    jest
      .spyOn(TestBed.inject(AuthApi), 'forgotPassword')
      .mockReturnValue(throwError(() => new ApiError(403, { code: 'origin_refused' })));
    await send(root, 'input[type="email"]', FAKE_ADMIN.email);
    expect(root.querySelector('bx-alert, .done')).toBeNull();
    expect(root.querySelector('form')).not.toBeNull();
  });

  it('shows the same neutral confirmation for a known and an unknown address', async () => {
    const pages: string[] = [];

    for (const address of [FAKE_ADMIN.email, 'nobody@example.com']) {
      TestBed.resetTestingModule();
      const root = await open('/forgot-password');
      const forgot = jest.spyOn(TestBed.inject(AuthApi), 'forgotPassword');

      await send(root, 'input[type="email"]', address);

      expect(forgot).toHaveBeenCalledWith(
        expect.objectContaining({ email: address, hp: '', sig: 'forgot'.padEnd(64, '0') }),
      );
      expect(root.querySelector('form')).toBeNull();
      pages.push(find(root, '.done').textContent?.trim() ?? '');
    }

    expect(pages[0]).toContain('Check your inbox');
    expect(pages[1]).toBe(pages[0]);
  });

  it('asks for a valid address before sending', async () => {
    const root = await open('/forgot-password');
    const forgot = jest.spyOn(TestBed.inject(AuthApi), 'forgotPassword');

    await send(root, 'input[type="email"]', 'not-an-address');

    expect(forgot).not.toHaveBeenCalled();
    expect(text(root)).toContain('Enter a valid e-mail address.');
  });
});

describe('AdminSetPassword', () => {
  it.each([
    ['invitation', 'acceptInvitation'],
    ['reset-password', 'resetPassword'],
  ] as const)('leaves a refused %s to the shared notice', async (page, method) => {
    const root = await open('/' + page + '?token=demo');
    const save = jest
      .spyOn(TestBed.inject(AuthApi), method)
      .mockReturnValue(throwError(() => new ApiError(403, { code: 'origin_refused' })));
    await send(root, 'input[type="password"]', 'a-good-password');
    expect(save).toHaveBeenCalledTimes(1);
    expect(root.querySelector('bx-alert, .done')).toBeNull();
    expect(root.querySelector('form')).not.toBeNull();
  });

  it.each([
    ['/invitation?token=demo', 'Accept invitation', '/invitation'],
    ['/reset-password?token=demo', 'Set a new password', '/reset-password'],
  ])(
    'opens %s with only the form token and takes the token out of the address',
    async (url, heading, path) => {
      const api = jest.spyOn(FakeAuthApi.prototype, 'formToken');
      const redeem = [
        jest.spyOn(FakeAuthApi.prototype, 'acceptInvitation'),
        jest.spyOn(FakeAuthApi.prototype, 'resetPassword'),
        jest.spyOn(FakeAuthApi.prototype, 'login'),
      ];
      const root = await open(url);

      expect(find(root, 'h1').textContent).toBe(heading);
      expect(api).toHaveBeenCalledTimes(1);
      redeem.forEach(spy => expect(spy).not.toHaveBeenCalled());
      expect(TestBed.inject(Location).path()).toBe(path);
      expect(TestBed.inject(Router).url).toBe(path);
      const password = find(root, 'input[type="password"]');
      const honeypot = find(root, 'input[name="site_ref"]');

      expect(password.getAttribute('autocomplete')).toBe('new-password');
      expect(password.getAttribute('name')).toBe('new-password');
      expect(password.id).not.toBe('');
      expect(find(root, 'label[for="' + password.id + '"]').textContent).toContain('password');
      expect(honeypot.getAttribute('data-1p-ignore')).toBe('');
      expect(honeypot.getAttribute('data-form-type')).toBe('other');
      expect(password.compareDocumentPosition(honeypot) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    },
  );

  it.each([
    ['a'.repeat(7), 'Use at least 8 characters.'],
    ['a'.repeat(129), 'Use at most 128 characters.'],
    ['😀'.repeat(7), 'Use at least 8 characters.'],
    ['😀'.repeat(129), 'Use at most 128 characters.'],
  ])('blocks the password %s in the browser', async (password, message) => {
    const root = await open('/invitation?token=demo');
    const accept = jest.spyOn(TestBed.inject(AuthApi), 'acceptInvitation');

    await send(root, 'input[type="password"]', password);

    expect(accept).not.toHaveBeenCalled();
    expect(text(root)).toContain(message);
    expect(document.activeElement?.getAttribute('type')).toBe('password');
  });

  it('accepts the invitation with the token from memory and leads to the sign-in without a session', async () => {
    const root = await open('/invitation?token=demo');
    const auth = TestBed.inject(AuthApi);
    const accept = jest.spyOn(auth, 'acceptInvitation');
    const login = jest.spyOn(auth, 'login');

    await send(root, 'input[type="password"]', 'a-good-password');

    expect(accept).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'demo', password: 'a-good-password', hp: '' }),
    );
    expect(login).not.toHaveBeenCalled();
    expect(TestBed.inject(Router).url).toBe('/login?notice=passwordSet');
    expect(text(root)).toContain('Your password is set. Please sign in.');
  });

  it.each([['😀'.repeat(8)], ['😀'.repeat(128)]])(
    'counts Unicode characters like the server and sends %s',
    async password => {
      const root = await open('/invitation?token=demo');
      const accept = jest.spyOn(TestBed.inject(AuthApi), 'acceptInvitation');

      await send(root, 'input[type="password"]', password);

      expect(accept).toHaveBeenCalledWith(expect.objectContaining({ password }));
    },
  );

  it('keeps the input and offers a retry when the leak check is unreachable', async () => {
    const root = await open('/reset-password?token=demo');

    await send(root, 'input[type="password"]', FAKE_UNCHECKED_PASSWORD);

    expect(find(root, 'bx-alert [role="alert"]').textContent).toContain('try again');
    expect(find<HTMLInputElement>(root, 'input[type="password"]').value).toBe(
      FAKE_UNCHECKED_PASSWORD,
    );
  });

  it('shows the server rule on the field for a leaked password', async () => {
    const root = await open('/reset-password?token=demo');

    await send(root, 'input[type="password"]', FAKE_COMPROMISED_PASSWORD);

    expect(text(root)).toContain('This password appears in known data leaks.');
    expect(TestBed.inject(Router).url).toBe('/reset-password');
  });

  it('shows a dead reset link at once, with a neutral page that requests a new link', async () => {
    const check = jest.spyOn(FakeAuthApi.prototype, 'checkPasswordReset');
    const reset = jest.spyOn(FakeAuthApi.prototype, 'resetPassword');
    const root = await open(`/reset-password?token=${FAKE_EXPIRED_LINK}`);

    expect(check).toHaveBeenCalledWith(FAKE_EXPIRED_LINK);
    expect(reset).not.toHaveBeenCalled();
    expect(find(root, 'h1').textContent).toBe('Link invalid or expired');
    expect(root.querySelector('form')).toBeNull();
    expect(find(root, 'a.link').getAttribute('href')).toBe('/forgot-password');
  });

  it('shows a dead invitation link at once, before any password is typed', async () => {
    const check = jest.spyOn(FakeAuthApi.prototype, 'checkInvitation');
    const accept = jest.spyOn(FakeAuthApi.prototype, 'acceptInvitation');
    const root = await open(`/invitation?token=${FAKE_EXPIRED_LINK}`);

    expect(check).toHaveBeenCalledWith(FAKE_EXPIRED_LINK);
    expect(accept).not.toHaveBeenCalled();
    expect(find(root, 'h1').textContent).toBe('Invitation invalid or expired');
    expect(text(root)).toContain('Ask your administrator for a new invitation.');
    expect(root.querySelector('form')).toBeNull();
    expect(find(root, 'a.link').getAttribute('href')).toBe('/login');
  });

  it('shows the password form for a usable invitation link and still answers a link that died meanwhile', async () => {
    const root = await open('/invitation?token=demo');

    expect(find(root, 'h1').textContent).toBe('Accept invitation');
    jest
      .spyOn(TestBed.inject(AuthApi), 'acceptInvitation')
      .mockReturnValue(throwError(() => new ApiError(410, { code: 'link_invalid' })));
    await send(root, 'input[type="password"]', 'a-good-password');

    expect(find(root, 'h1').textContent).toBe('Invitation invalid or expired');
  });

  it('shows the password form for a usable reset link and still answers a link that died meanwhile', async () => {
    const root = await open('/reset-password?token=demo');

    expect(find(root, 'h1').textContent).toBe('Set a new password');
    jest
      .spyOn(TestBed.inject(AuthApi), 'resetPassword')
      .mockReturnValue(throwError(() => new ApiError(410, { code: 'link_invalid' })));
    await send(root, 'input[type="password"]', 'a-good-password');

    expect(find(root, 'h1').textContent).toBe('Link invalid or expired');
  });

  it.each([
    ['/invitation?token=demo', 'checkInvitation'],
    ['/reset-password?token=demo', 'checkPasswordReset'],
  ] as const)(
    'keeps the form of %s when the check itself fails for another reason',
    async (url, method) => {
      jest
        .spyOn(FakeAuthApi.prototype, method)
        .mockReturnValue(throwError(() => new ApiError(500, { code: 'server_error' })));
      const root = await open(url);

      expect(root.querySelector('form')).not.toBeNull();
    },
  );

  it.each([
    ['/invitation?token=demo', 'checkInvitation'],
    ['/reset-password?token=demo', 'checkPasswordReset'],
  ] as const)(
    'shows the wait instead of the form of %s when the check answers 429',
    async (url, method) => {
      jest
        .spyOn(FakeAuthApi.prototype, method)
        .mockReturnValue(
          throwError(() => new ApiError(429, { code: 'rate_limited', retryAfter: 120 })),
        );
      const root = await open(url);

      expect(root.querySelector('form')).toBeNull();
      expect(root.querySelector('bx-rate-limit-notice')).not.toBeNull();
      expect(text(root)).toContain(formatDuration(120, 'en'));
    },
  );

  it('answers a dead invitation by pointing to the administrator, also without any token', async () => {
    const formToken = jest.spyOn(FakeAuthApi.prototype, 'formToken');
    const root = await open('/invitation');

    expect(find(root, 'h1').textContent).toBe('Invitation invalid or expired');
    expect(text(root)).toContain('Ask your administrator for a new invitation.');
    expect(formToken).not.toHaveBeenCalled();
  });
});

describe('a request on its way', () => {
  it.each([
    ['/login', 'login', ['input[name="email"]', 'input[name="password"]']],
    ['/forgot-password', 'forgotPassword', ['input[type="email"]']],
    ['/reset-password?token=demo', 'resetPassword', ['input[type="password"]']],
  ] as const)('%s locks its fields until the answer', async (url, method, fields) => {
    const root = await open(url);
    const answer = new Subject<never>();
    jest.spyOn(TestBed.inject(AuthApi), method).mockReturnValue(answer);
    for (const selector of fields) {
      const input = find<HTMLInputElement>(root, selector);
      input.value = selector.includes('password') ? 'a-good-password' : FAKE_ADMIN.email;
      input.dispatchEvent(new Event('input'));
    }
    find(root, 'button[type="submit"]').click();
    await quiet();
    expect(new Set(fieldLocks(root))).toEqual(new Set([true]));

    answer.error(new ApiError(500));
    await quiet();
    expect(new Set(fieldLocks(root))).toEqual(new Set([false]));
    if (url === '/forgot-password') {
      expect(find<HTMLInputElement>(root, 'input[type="email"]').value).toBe(FAKE_ADMIN.email);
    }
  });
});
