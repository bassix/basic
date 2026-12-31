import { Component, RESPONSE_INIT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  type AdminMe,
  ApiError,
  AuthApi,
  type AuthForm,
  type ForgotPasswordRequest,
  type FormToken,
  type LoginRequest,
  MeApi,
  SessionApi,
  type SetPasswordRequest,
  SiteApi,
  type SitePublic,
} from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { CustomerAccountApi, type RegisterAccountRequest } from '@basic/contexts/customers/api';
import { type Locale, pageSegments, SUPPORTED_LOCALES } from '@basic/i18n';
import { TRANSLOCO_LOADER, type Translation } from '@jsverse/transloco';
import { type Observable, of, ReplaySubject, Subject, throwError } from 'rxjs';

import { LanguageSwitch } from '../../../components/language-switch/language-switch';
import { AccountState } from '../../../templates/public-shell/account-state';
import { fieldLocks, find, frame } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { customerAccountRoutes } from '../module';

@Component({ template: '<h1>Home or not found</h1>' })
class Destination {}

@Component({
  imports: [LanguageSwitch, RouterOutlet],
  template: '<bx-language-switch active="en" /><router-outlet />',
})
class TaskLayout {}

const TOKEN: FormToken = {
  ts0: 1,
  ts: Math.floor(Date.now() / 1000),
  nonce: 'synthetic',
  sig: 'signed',
};
const SITE: SitePublic = {
  siteName: 'Demo',
  defaultLocale: 'en',
  locales: ['en', 'pl'],
  modules: ['customers'],
  theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null },
  legal: { templateNotice: false },
  account: { headerLink: true, registration: 'open' },
};
const CUSTOMER = {
  ...FAKE_ADMIN,
  profiles: ['ROLE_CUSTOMER'] as const,
  permissions: ['account.access'],
};
let harness: RouterTestingHarness;
let policyRefresh: jest.Mock<Observable<SitePublic>, []>;
let auth: {
  formToken: jest.Mock<Observable<FormToken>, [AuthForm, FormToken?]>;
  login: jest.Mock<Observable<AdminMe>, [LoginRequest]>;
  resetPassword: jest.Mock<Observable<void>, [SetPasswordRequest]>;
  forgotPassword: jest.Mock<Observable<void>, [ForgotPasswordRequest]>;
  checkInvitation: jest.Mock<Observable<void>, [string]>;
  acceptInvitation: jest.Mock<Observable<void>, [SetPasswordRequest]>;
};
let api: {
  register: jest.Mock<Observable<void>, [RegisterAccountRequest]>;
  check: jest.Mock<Observable<void>, [string, FormToken, string, boolean]>;
  confirm: jest.Mock<Observable<void>, [SetPasswordRequest]>;
};

function configure(site: Observable<SitePublic> = of(SITE), session: AdminMe | null = null): void {
  policyRefresh = jest.fn(() =>
    of({ ...SITE, account: { headerLink: true, registration: 'off' as const } }),
  );
  auth = {
    formToken: jest.fn<Observable<FormToken>, [AuthForm, FormToken?]>(() => of(TOKEN)),
    login: jest.fn<Observable<AdminMe>, [LoginRequest]>(() => of(CUSTOMER)),
    resetPassword: jest.fn<Observable<void>, [SetPasswordRequest]>(() => of(undefined)),
    forgotPassword: jest.fn<Observable<void>, [ForgotPasswordRequest]>(() => of(undefined)),
    checkInvitation: jest.fn<Observable<void>, [string]>(() => of(undefined)),
    acceptInvitation: jest.fn<Observable<void>, [SetPasswordRequest]>(() => of(undefined)),
  };
  api = {
    register: jest.fn<Observable<void>, [RegisterAccountRequest]>(() => of(undefined)),
    check: jest.fn<Observable<void>, [string, FormToken, string, boolean]>(() => of(undefined)),
    confirm: jest.fn<Observable<void>, [SetPasswordRequest]>(() => of(undefined)),
  };
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      {
        provide: MeApi,
        useValue: { devices: () => of({ items: [], total: 0, page: 1, pages: 1 }) },
      },
      { provide: RESPONSE_INIT, useValue: {} },
      { provide: SiteApi, useValue: { get: () => site, refresh: policyRefresh } },
      {
        provide: SessionApi,
        useValue: {
          get: () =>
            of(
              session === null
                ? { authenticated: false }
                : { authenticated: true, displayName: session.displayName },
            ),
          me: () => of(session),
          logout: () => of(undefined),
        },
      },
      { provide: CustomerAccountApi, useValue: api },
      provideRouter([
        { path: 'admin/profile', component: Destination },
        {
          path: ':lang',
          component: TaskLayout,
          children: [
            ...customerAccountRoutes.map(route => ({
              ...route,
              providers: [{ provide: AuthApi, useValue: auth }],
            })),
            { path: '', component: Destination },
            { path: '**', component: Destination },
          ],
        },
      ]),
    ],
  });
}

async function open(page: string, query = '', locale: Locale = 'en'): Promise<HTMLElement> {
  await useLanguage(locale);
  harness = await RouterTestingHarness.create();
  document.body.append(harness.fixture.nativeElement as HTMLElement);
  await harness.navigateByUrl(
    '/' +
      locale +
      '/' +
      pageSegments(page === '' ? 'account' : 'account/' + page, locale).join('/') +
      query,
  );
  await quiet();
  return harness.fixture.nativeElement as HTMLElement;
}

async function quiet(): Promise<void> {
  for (let i = 0; i < 3; i++) await settle(harness.fixture);
  await frame();
  await settle(harness.fixture);
}

function type(root: HTMLElement, name: string, value: string): void {
  const field = find<HTMLInputElement>(root, 'input[name="' + name + '"]');
  field.value = value;
  field.dispatchEvent(new Event('input'));
  field.dispatchEvent(new Event('blur'));
}

async function send(root: HTMLElement): Promise<void> {
  find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await quiet();
}

afterEach(() => document.body.replaceChildren());

describe('customer task pages', () => {
  it.each([
    ['register', { name: 'Ada', email: 'ada@example.invalid' }],
    ['sign-in', { email: 'ada@example.invalid', password: 'a-good-password' }],
    ['forgot', { email: 'ada@example.invalid' }],
    ['reset-password', { password: 'a-good-password' }],
  ])(
    '%s locks its fields until the answer and keeps them after a failure',
    async (page, values) => {
      configure();
      const answer = new Subject<never>();
      api.register.mockReturnValue(answer);
      auth.login.mockReturnValue(answer);
      auth.forgotPassword.mockReturnValue(answer);
      auth.resetPassword.mockReturnValue(answer);
      const root = await open(page, page === 'reset-password' ? '?token=synthetic' : '');
      for (const [name, value] of Object.entries(values)) type(root, name, value);
      await send(root);
      const form = find(root, 'form');
      expect(new Set(fieldLocks(form))).toEqual(new Set([true]));

      answer.error(new ApiError(500));
      await quiet();
      expect(new Set(fieldLocks(form))).toEqual(new Set([false]));
      const name = Object.keys(values)[0] ?? '';
      expect(find<HTMLInputElement>(form, 'input[name="' + name + '"]').value).toBe(
        Object.values(values)[0],
      );
    },
  );

  it.each(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as const)(
    'keeps %s in the administration sign-in link',
    async locale => {
      configure();
      const root = await open('sign-in');
      await useLanguage(locale);
      await quiet();
      expect(root.querySelector('a[href^="/admin/login"]')?.getAttribute('href')).toBe(
        '/admin/login?lang=' + locale,
      );
    },
  );
  it('keeps the staff link when Customers is off', async () => {
    configure(of({ ...SITE, modules: [] }));
    const root = await open('sign-in');
    expect(find(root, 'a[href^="/admin/login"]').getAttribute('href')).toBe('/admin/login?lang=en');
  });

  it.each(['register', 'sign-in', 'forgot'])(
    '%s preserves every typed field through late token, text and settings answers',
    async task => {
      const settings = new ReplaySubject<SitePublic>(1);
      settings.next(SITE);
      configure(settings);
      const pending = new Subject<FormToken>();
      const texts = new Subject<Translation>();
      auth.formToken.mockReturnValue(pending);
      TestBed.overrideProvider(TRANSLOCO_LOADER, {
        useValue: { getTranslation: () => texts },
      });
      harness = await RouterTestingHarness.create();
      const root = harness.fixture.nativeElement as HTMLElement;
      document.body.append(root);
      await harness.navigateByUrl('/en/' + pageSegments('account/' + task, 'en').join('/'));
      await quiet();
      const values: Record<string, string> =
        task === 'register'
          ? { name: 'Ada Lovelace', email: 'ada@example.invalid' }
          : task === 'sign-in'
            ? { email: 'ada@example.invalid', password: 'a-good-password' }
            : { email: 'ada@example.invalid' };
      const fields = Object.entries(values).map(([name, value]) => {
        type(root, name, value);
        return find<HTMLInputElement>(root, 'input[name="' + name + '"]');
      });
      settings.next({ ...SITE, siteName: 'Updated' });
      texts.next((await import('@basic/i18n/en/core.json')).default);
      texts.complete();
      pending.next(TOKEN);
      pending.complete();
      await quiet();
      for (const [index, [name, value]] of Object.entries(values).entries()) {
        const field = find<HTMLInputElement>(root, 'input[name="' + name + '"]');
        expect(field).toBe(fields[index]);
        expect(field.value).toBe(value);
      }
      await send(root);
      const request =
        task === 'register' ? api.register : task === 'sign-in' ? auth.login : auth.forgotPassword;
      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith(expect.objectContaining(values));
    },
  );

  it('waits visibly for a form token and sends one registration after the answer', async () => {
    configure();
    const pending = new Subject<FormToken>();
    auth.formToken.mockReturnValue(pending);
    const root = await open('register');
    type(root, 'email', 'ada@example.invalid');
    await send(root);
    expect(api.register).not.toHaveBeenCalled();
    expect(find(root, 'form').getAttribute('aria-busy')).toBe('true');
    pending.next(TOKEN);
    pending.complete();
    await quiet();
    expect(api.register).toHaveBeenCalledTimes(1);
    expect(api.register).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'ada@example.invalid' }),
    );
  });

  it.each(['sent', 'late'])(
    'opens a fresh registration after returning when the first answer is %s',
    async answer => {
      configure();
      const pending = new Subject<void>();
      if (answer === 'late') api.register.mockReturnValueOnce(pending);
      const root = await open('register');
      type(root, 'name', 'First visitor');
      type(root, 'email', 'first@example.invalid');
      await send(root);
      await harness.navigateByUrl('/en/account/sign-in');
      await harness.navigateByUrl('/en/account/register');
      await quiet();
      expect(find<HTMLInputElement>(root, 'input[name="name"]').value).toBe('');
      expect(find<HTMLInputElement>(root, 'input[name="email"]').value).toBe('');
      type(root, 'name', 'Second visitor');
      type(root, 'email', 'second@example.invalid');
      pending.next();
      pending.complete();
      await quiet();
      expect(find<HTMLInputElement>(root, 'input[name="email"]').value).toBe(
        'second@example.invalid',
      );
      await send(root);
      expect(api.register).toHaveBeenCalledTimes(2);
      expect(api.register).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: 'Second visitor', email: 'second@example.invalid' }),
      );
    },
  );

  it('keeps the registration form hidden until the module and public policy arrive', async () => {
    const pending = new ReplaySubject<SitePublic>(1);
    configure(pending);
    await useLanguage('en');
    harness = await RouterTestingHarness.create();
    document.body.append(harness.fixture.nativeElement as HTMLElement);
    const navigation = harness.navigateByUrl('/en/account/register');
    await frame();
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.querySelector('form')).toBeNull();
    expect(auth.formToken).not.toHaveBeenCalled();
    pending.next(SITE);
    pending.complete();
    await navigation;
    await quiet();
    expect(root.querySelector('form')).not.toBeNull();
    expect(auth.formToken).toHaveBeenCalledWith('register', undefined);
  });
  it.each(['register', 'sign-in', 'forgot'])(
    '%s shows no text of its own when the backend refuses the page address',
    async page => {
      configure();
      const refused = throwError(() => new ApiError(403, { code: 'origin_refused' }));
      api.register.mockReturnValue(refused);
      auth.login.mockReturnValue(refused);
      auth.forgotPassword.mockReturnValue(refused);
      const root = await open(page);
      type(root, 'email', 'ada@example.invalid');
      if (page === 'sign-in') type(root, 'password', 'a-good-password');
      await send(root);
      expect(root.querySelector('.outcome')).toBeNull();
      expect(root.textContent).not.toContain('try again in a moment');
      expect(root.textContent).not.toContain('not correct');
    },
  );
  it.each(['confirm', 'reset'])(
    '%s shows no text of its own when the backend refuses the page address',
    async purpose => {
      configure();
      const refused = throwError(() => new ApiError(403, { code: 'origin_refused' }));
      api.confirm.mockReturnValue(refused);
      auth.resetPassword.mockReturnValue(refused);
      const root = await open(purpose, '?token=synthetic');
      type(root, 'password', 'a-good-password');
      await send(root);
      expect(root.querySelector('.outcome')).toBeNull();
      expect(root.textContent).not.toContain('try again in a moment');
    },
  );
  it('a link check refused for the page address still opens the password form', async () => {
    configure();
    api.check.mockReturnValue(throwError(() => new ApiError(403, { code: 'origin_refused' })));
    const root = await open('confirm', '?token=synthetic');
    expect(root.querySelector('form')).not.toBeNull();
    expect(root.querySelector('.outcome')).toBeNull();
  });
  it.each(['', 'invalid-address'])(
    'forgot rejects malformed input %s before an account request',
    async address => {
      configure();
      const root = await open('forgot');
      type(root, 'email', address);
      await send(root);
      expect(auth.forgotPassword).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(find(root, 'input[type="email"]'));
      expect(root.textContent).toContain('Enter a valid e-mail address.');
    },
  );
  it.each(['register', 'confirm'])(
    '%s re-reads the mode when registration closes during the task',
    async page => {
      configure();
      policyRefresh.mockReturnValue(
        of({ ...SITE, account: { headerLink: true, registration: 'invitation' } }),
      );
      const root = await open(page, page === 'confirm' ? '?token=synthetic' : '');
      if (page === 'confirm') {
        api.confirm.mockReturnValue(throwError(() => new ApiError(409)));
        type(root, 'password', 'a-good-password');
      } else {
        api.register.mockReturnValue(throwError(() => new ApiError(409)));
        type(root, 'email', 'ada@example.invalid');
      }
      await send(root);
      expect(policyRefresh).toHaveBeenCalledTimes(1);
      expect(root.textContent).toContain('You need an invitation');
      expect(document.activeElement).toBe(find(root, 'h1'));
      expect(root.querySelector('form')).toBeNull();
    },
  );
  it.each(['en', 'pl'] as const)(
    'the reserved %s root asks for sign-in with its return path',
    async locale => {
      configure();
      await open('', '', locale);
      expect(TestBed.inject(Router).url).toBe(
        '/' +
          locale +
          '/' +
          pageSegments('account/sign-in', locale).join('/') +
          '?notice=account&returnTo=' +
          encodeURIComponent(
            '/' + locale + '/' + pageSegments('account/profile', locale).join('/'),
          ),
      );
    },
  );
  describe.each([true, false])('neutral account with Customers enabled = %s', enabled => {
    it.each([null, CUSTOMER, FAKE_ADMIN])('settles for session %p', async session => {
      configure(of({ ...SITE, modules: enabled ? ['customers'] : [] }), session);
      harness = await RouterTestingHarness.create();
      const router = TestBed.inject(Router);
      for (const locale of SUPPORTED_LOCALES) {
        await useLanguage(locale);
        await harness.navigateByUrl('/' + locale + '/account');
        await quiet();
        const page = session === null ? 'account/sign-in' : 'account/profile';
        expect(router.url.split('?')[0]).toBe(
          '/' + locale + '/' + pageSegments(page, locale).join('/'),
        );
      }
    });
  });

  it('does not adopt a sign-in reply received after sign-out', async () => {
    configure();
    const pending = new Subject<AdminMe>();
    auth.login.mockReturnValue(pending);
    const root = await open('sign-in');
    type(root, 'email', 'ada@example.invalid');
    type(root, 'password', 'secret');
    await send(root);
    await TestBed.inject(AccountState).signOut();
    pending.next(CUSTOMER);
    pending.complete();
    await quiet();
    expect(TestBed.inject(AccountState).signedIn()).toBe(false);
    expect(TestBed.inject(Router).url).toBe('/en/account/sign-in');
  });

  it.each(['invitation', 'off'] as const)(
    'confirmation in %s mode never checks or redeems the token',
    async registration => {
      configure(of({ ...SITE, account: { headerLink: true, registration } }));
      const root = await open('confirm', '?token=synthetic');
      expect(find(root, 'h1').textContent).toBe('Registration is closed');
      expect(root.querySelector('form')).toBeNull();
      expect(api.check).not.toHaveBeenCalled();
      expect(api.confirm).not.toHaveBeenCalled();
    },
  );

  it.each(['confirm', 'reset'])(
    '%s without a token is a dead link without an API call',
    async purpose => {
      configure();
      const root = await open(purpose);
      expect(find(root, 'h1').textContent).toBe('Link invalid or expired');
      expect(api.check).not.toHaveBeenCalled();
    },
  );

  it('shows a compromised password on its field and focuses it', async () => {
    configure();
    const root = await open('confirm', '?token=synthetic');
    api.confirm.mockReturnValue(
      throwError(
        () =>
          new ApiError(422, {
            code: 'validation',
            violations: [{ field: 'password', code: 'compromised' }],
          }),
      ),
    );
    type(root, 'password', 'a-good-password');
    await send(root);
    expect(root.textContent).toContain('known data leaks');
    expect(document.activeElement).toBe(find(root, 'input[name="password"]'));
  });
  it.each(['sign-in', 'register', 'forgot'])('keeps %s available without Customers', async page => {
    configure(of({ ...SITE, modules: [] }));
    const root = await open(page);
    expect(root.querySelector('form')).not.toBeNull();
    expect(TestBed.inject(RESPONSE_INIT)?.status).not.toBe(404);
  });

  it.each(['invitation', 'off'] as const)(
    'policy %s: no registration form or Create link',
    async registration => {
      configure(of({ ...SITE, account: { headerLink: true, registration } }));
      const root = await open('register');
      expect(find(root, 'h1').textContent).toBe('Registration is closed');
      expect(root.querySelector('form')).toBeNull();
      expect(document.activeElement).not.toBe(find(root, 'h1'));
      await harness.navigateByUrl('/en/account/sign-in');
      await quiet();
      expect(root.querySelector('a[href="/en/account/register"]')).toBeNull();
    },
  );

  it('a failed public policy never opens registration', async () => {
    configure(throwError(() => new ApiError(503)));
    const root = await open('register');
    expect(root.querySelector('form')).toBeNull();
    expect(auth.formToken).not.toHaveBeenCalled();
  });

  it.each(['en', 'pl'] as const)(
    'registers in %s without a password, shows the address only in memory and focuses the new heading',
    async locale => {
      configure();
      const pending = new Subject<void>();
      api.register.mockReturnValue(pending);
      const root = await open('register', '', locale);
      type(root, 'name', 'Ada');
      type(root, 'email', 'ada@example.invalid');
      expect(root.querySelector('input[type="password"]')).toBeNull();
      await send(root);
      expect(find(root, 'form').getAttribute('aria-busy')).toBe('true');
      expect(find(root, 'button[type="submit"]').getAttribute('aria-busy')).toBe('true');
      await send(root);
      expect(api.register).toHaveBeenCalledTimes(1);
      expect(api.register).toHaveBeenCalledWith({
        name: 'Ada',
        email: 'ada@example.invalid',
        locale,
        hp: '',
        ...TOKEN,
      });
      pending.next();
      pending.complete();
      await quiet();
      expect(root.querySelector('form')).toBeNull();
      expect(root.textContent).toContain('ada@example.invalid');
      expect(TestBed.inject(Router).url).not.toContain('ada');
      expect(document.activeElement).toBe(find(root, 'h1'));
    },
  );

  it('focuses the first invalid field, rejects long names, and never submits invalid registration', async () => {
    configure();
    const root = await open('register');
    type(root, 'name', 'a'.repeat(101));
    type(root, 'email', 'bad');
    await send(root);
    expect(document.activeElement).toBe(find(root, 'input[name="name"]'));
    expect(find(root, 'input[name="name"]').getAttribute('aria-describedby')).not.toBeNull();
    expect(api.register).not.toHaveBeenCalled();
  });

  it('refreshes an expired form token silently once and sends the trap unchanged', async () => {
    configure();
    const root = await open('register');
    type(root, 'email', 'ada@example.invalid');
    type(root, 'site_ref', 'bot');
    const trap = find(root, 'input[name="site_ref"]');
    expect(trap.getAttribute('tabindex')).toBe('-1');
    expect(trap.getAttribute('aria-hidden')).toBe('true');
    expect(find(root, 'input[name="sig"]').getAttribute('value')).toBe('signed');
    api.register.mockReturnValueOnce(
      throwError(() => new ApiError(422, { code: 'token_expired' })),
    );
    await send(root);
    expect(api.register).toHaveBeenCalledTimes(2);
    expect(api.register.mock.calls[1]?.[0]).toMatchObject({ hp: 'bot' });
    expect(auth.formToken).toHaveBeenLastCalledWith('register', TOKEN);
    expect(find(root, 'h1').textContent).toBe('Check your mail');
  });

  it('focuses the outcome message after Enter in the password field and a refused sign-in', async () => {
    configure();
    const pending = new Subject<AdminMe>();
    auth.login.mockReturnValue(pending);
    const root = await open('sign-in');
    type(root, 'email', 'ada@example.invalid');
    type(root, 'password', 'secret');
    const password = find<HTMLInputElement>(root, 'input[name="password"]');
    password.focus();
    expect(document.activeElement).toBe(password);
    const accepted = password.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(accepted).toBe(true);
    // JSDOM does not perform Enter's implicit form submission.
    find<HTMLFormElement>(root, 'form').requestSubmit();
    await quiet();
    expect(auth.login).toHaveBeenCalledTimes(1);
    expect(auth.login).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'ada@example.invalid', password: 'secret' }),
    );
    expect(document.activeElement).toBe(password);
    pending.error(new ApiError(401));
    await quiet();
    const message = find(root, '.outcome [role="alert"]');
    expect(message.textContent).toContain('Sign-in failed');
    expect(document.activeElement).toBe(message);
  });

  it.each([false, true])('sends the explicit remembered-sign-in choice %s', async remember => {
    configure();
    const root = await open('sign-in');
    const checkbox = find<HTMLInputElement>(root, 'input[type="checkbox"]');
    expect(checkbox.checked).toBe(false);
    expect(root.textContent).toContain('Only on a device that is yours.');
    if (remember) checkbox.click();
    type(root, 'email', 'ada@example.invalid');
    type(root, 'password', 'secret');
    await send(root);
    expect(auth.login).toHaveBeenLastCalledWith(expect.objectContaining({ remember }));
  });

  it.each([401, 503, 429])(
    'sign-in %s keeps geometry, focuses its error and clears a definite refusal',
    async status => {
      configure();
      const root = await open('sign-in');
      expect(find(root, 'bx-auth-shell').hasAttribute('data-page')).toBe(false);
      expect(find(root, '.card').contains(find(root, 'a[href="/admin/login?lang=en"]'))).toBe(
        false,
      );
      auth.login.mockReturnValue(throwError(() => new ApiError(status, { retryAfter: 120 })));
      type(root, 'email', 'ada@example.invalid');
      type(root, 'password', 'secret');
      await send(root);
      expect(document.activeElement).toBe(find(root, '.outcome [role]'));
      expect(root.querySelector('form')).not.toBeNull();
      expect(find<HTMLInputElement>(root, 'input[name="password"]').value).toBe(
        status === 401 ? '' : 'secret',
      );
      expect(auth.formToken).toHaveBeenCalledWith('account-login', undefined);
      expect(TestBed.inject(AccountState).signedIn()).toBe(false);
      expect(root.textContent).not.toContain('Enter your password.');
    },
  );

  it.each([
    ['/pl/kontakt?topic=a', '/pl/kontakt?topic=a'],
    ['//foreign.invalid', '/en/account/profile'],
    ['/en/my-account/security?tab=a', '/en/account/security?tab=a'],
    ['/en/my-account/%73ign-in/', '/en/account/profile'],
    ['/en/my-account/sign-in', '/en/account/profile'],
    ['/admin/users', '/en/account/profile'],
    ['/en/account/sign-in', '/en/account/profile'],
  ])('sign-in return %s opens %s', async (returnTo, target) => {
    configure();
    const root = await open('sign-in', '?returnTo=' + encodeURIComponent(returnTo));
    type(root, 'email', 'ada@example.invalid');
    type(root, 'password', 'secret');
    await send(root);
    expect(TestBed.inject(Router).url).toBe(target);
    expect(TestBed.inject(AccountState).signedIn()).toBe(true);
  });

  it.each([202, 429, 503])(
    'forgot handles the %s state without exposing whether the address exists',
    async status => {
      configure();
      const root = await open('forgot');
      if (status !== 202)
        auth.forgotPassword.mockReturnValue(
          throwError(() => new ApiError(status, { retryAfter: 60 })),
        );
      type(root, 'email', 'unknown@example.invalid');
      await send(root);
      expect(auth.forgotPassword).toHaveBeenCalledWith({
        email: 'unknown@example.invalid',
        hp: '',
        ...TOKEN,
      });
      expect(auth.formToken).toHaveBeenCalledWith('account-forgot', undefined);
      if (status === 202) {
        expect(find(root, 'h1').textContent).toBe('Check your inbox');
        expect(document.activeElement).toBe(find(root, 'h1'));
      } else expect(document.activeElement).toBe(find(root, '.outcome [role]'));
    },
  );

  it('passes an encoded token from an old mail to the read-only check exactly once', async () => {
    configure();
    await open('sign-in');
    await harness.navigateByUrl('/en/my-account/confirm-address?token=a%2Bb%2Fc%3D');
    await quiet();
    expect(api.check).toHaveBeenCalledTimes(1);
    expect(api.check).toHaveBeenCalledWith('a+b/c=', TOKEN, '', true);
    expect(api.confirm).not.toHaveBeenCalled();
    expect(TestBed.inject(Router).url).toBe('/en/account/confirm-address');
  });

  it.each(['confirm', 'reset'])(
    'a late %s redemption cannot leave the new task or clear its token',
    async purpose => {
      configure();
      const root = await open(purpose, '?token=synthetic');
      const pending = new Subject<void>();
      const redeem = purpose === 'confirm' ? api.confirm : auth.resetPassword;
      redeem.mockReturnValueOnce(pending);
      type(root, 'password', 'a-good-password');
      await send(root);
      expect(redeem).toHaveBeenCalledTimes(1);

      const next = purpose === 'confirm' ? 'reset' : 'confirm';
      const nextPath = '/en/' + pageSegments('account/' + next, 'en').join('/');
      await harness.navigateByUrl(nextPath + '?token=newer-token');
      await quiet();
      pending.next();
      pending.complete();
      await quiet();
      expect(TestBed.inject(Router).url).toBe(nextPath);
      find(root, 'a[hreflang="de"]').click();
      await quiet();
      expect(api.check).toHaveBeenLastCalledWith('newer-token', TOKEN, '', next === 'confirm');
      expect(root.querySelector('input[name="password"]')).not.toBeNull();
    },
  );

  it.each(['confirm', 'reset', 'invite'])(
    '%s: strips the token, checks read-only, then redeems explicitly and creates no session',
    async purpose => {
      configure();
      const root = await open(purpose, '?token=synthetic');
      expect(TestBed.inject(Router).url).not.toContain('token');
      if (purpose === 'invite') expect(auth.checkInvitation).toHaveBeenCalledWith('synthetic');
      else expect(api.check).toHaveBeenCalledWith('synthetic', TOKEN, '', purpose === 'confirm');
      expect(api.confirm).not.toHaveBeenCalled();
      expect(auth.resetPassword).not.toHaveBeenCalled();
      type(root, 'password', 'a-good-password');
      await send(root);
      const redeem =
        purpose === 'confirm'
          ? api.confirm
          : purpose === 'invite'
            ? auth.acceptInvitation
            : auth.resetPassword;
      expect(redeem).toHaveBeenCalledWith({
        token: 'synthetic',
        password: 'a-good-password',
        hp: '',
        ...TOKEN,
      });
      expect(TestBed.inject(Router).url).toBe(
        '/en/account/sign-in?notice=' + (purpose === 'confirm' ? 'confirmed' : 'passwordSet'),
      );
      expect(TestBed.inject(AccountState).signedIn()).toBe(false);
    },
  );

  it.each([410, 429, 503])(
    'link check %s is a dead link or a retry, never a password form',
    async status => {
      configure();
      api.check.mockReturnValue(throwError(() => new ApiError(status, { retryAfter: 120 })));
      const root = await open('confirm', '?token=synthetic');
      expect(root.querySelector('form')).toBeNull();
      expect(root.textContent).toContain(
        status === 410
          ? 'invalid or expired'
          : status === 429
            ? 'Too many requests'
            : 'could not be checked',
      );
      expect(document.activeElement).toBe(find(root, status === 410 ? 'h1' : '.outcome [role]'));
      if (status === 503) {
        api.check.mockReturnValue(of(undefined));
        find<HTMLButtonElement>(root, 'button').click();
        await quiet();
        expect(root.querySelector('form')).not.toBeNull();
      }
    },
  );

  it('shows the labelled skeleton until the read-only check answers', async () => {
    configure();
    const pending = new Subject<void>();
    api.check.mockReturnValue(pending);
    const root = await open('reset', '?token=synthetic');
    expect(find(root, '[aria-busy="true"]').getAttribute('aria-label')).toBe('Checking your link…');
    expect(root.querySelector('form')).toBeNull();
    pending.next();
    pending.complete();
    await quiet();
    expect(root.querySelector('form')).not.toBeNull();
  });

  it.each([409, 410, 429, 503, 422])(
    'confirmation redemption %s preserves the correct retry or terminal state',
    async status => {
      configure();
      const root = await open('confirm', '?token=synthetic');
      api.confirm.mockReturnValue(
        throwError(
          () =>
            new ApiError(
              status,
              status === 422 ? { code: 'password_check_unavailable' } : { retryAfter: 120 },
            ),
        ),
      );
      type(root, 'password', 'a-good-password');
      await send(root);
      expect(root.querySelector('form') === null).toBe(status === 409 || status === 410);
      if (status === 422)
        expect(find<HTMLInputElement>(root, 'input[name="password"]').value).toBe(
          'a-good-password',
        );
      expect(TestBed.inject(AccountState).signedIn()).toBe(false);
    },
  );

  it.each(['confirm', 'reset'])(
    'keeps an unconsumed %s token through the rendered language switch',
    async purpose => {
      configure();
      const root = await open(purpose, '?token=synthetic');
      const links = root.querySelectorAll<HTMLAnchorElement>('bx-language-switch a');
      expect(links).toHaveLength(7);
      for (const link of links) expect(link.href).not.toContain('token=');
      await useLanguage('pl');
      find<HTMLAnchorElement>(root, 'a[hreflang="pl"]').click();
      await quiet();
      expect(api.check).toHaveBeenLastCalledWith('synthetic', TOKEN, '', purpose === 'confirm');
      expect(TestBed.inject(Router).url).toBe(
        '/pl/' + pageSegments('account/' + purpose, 'pl').join('/'),
      );
      expect(root.querySelectorAll('a[href*="synthetic"]')).toHaveLength(0);
    },
  );

  it.each(['sign-in', 'register', 'forgot', 'confirm', 'reset'])(
    '%s leaves focus in place on the initial render',
    async task => {
      configure();
      const root = await open(
        task,
        task === 'confirm' || task === 'reset' ? '?token=synthetic' : '',
      );
      expect(document.activeElement).not.toBe(find(root, 'h1'));
    },
  );

  it.each([
    [null, '/en/account/sign-in'],
    [CUSTOMER, '/en/account/profile'],
    [
      {
        ...FAKE_ADMIN,
        profiles: ['ROLE_ADMIN', 'ROLE_CUSTOMER'],
        permissions: ['admin.access', 'account.access'],
      },
      '/en/account/profile',
    ],
    [FAKE_ADMIN, '/en/account/profile'],
  ] as const)('uses browser session %s only after hydration', async (session, target) => {
    configure(of(SITE), session);
    const root = await open('sign-in');
    expect(TestBed.inject(Router).url).toBe(target);
    expect(root.querySelector('bx-customer-sign-in form') !== null).toBe(session === null);
  });

  it('keeps an invited customer on the website while staff is signed in', async () => {
    configure(of(SITE), FAKE_ADMIN);
    const root = await open('invite', '?token=synthetic');
    expect(auth.checkInvitation).toHaveBeenCalledWith('synthetic');
    type(root, 'password', 'a sufficiently long password');
    await send(root);
    expect(auth.acceptInvitation).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(Router).url).toBe('/en/account/profile');
    expect(root.textContent).toContain(FAKE_ADMIN.email);
    expect(root.querySelector('bx-account-details')).not.toBeNull();
  });

  it('uses the safe return path for an already signed-in customer', async () => {
    configure(of(SITE), CUSTOMER);
    await open('sign-in', '?returnTo=' + encodeURIComponent('/pl/kontakt?topic=a'));
    expect(TestBed.inject(Router).url).toBe('/pl/kontakt?topic=a');
  });

  it.each([null, CUSTOMER, FAKE_ADMIN])(
    'renders the anonymous server sign-in form for session %s',
    async session => {
      const runtime = globalThis as { ngServerMode?: boolean };
      const previous = runtime.ngServerMode;
      runtime.ngServerMode = true;
      try {
        configure(of(SITE), session);
        const root = await open('sign-in');
        expect(root.querySelector('form')).not.toBeNull();
        expect(root.textContent).not.toContain(CUSTOMER.email);
        expect(TestBed.inject(Router).url).toBe('/en/account/sign-in');
      } finally {
        runtime.ngServerMode = previous;
      }
    },
  );

  it('renders anonymously on the server without token, account, session or permission calls', async () => {
    const runtime = globalThis as { ngServerMode?: boolean };
    runtime.ngServerMode = true;
    try {
      configure();
      const root = await open('confirm', '?token=synthetic');
      expect(root.textContent).not.toContain(CUSTOMER.email);
      expect(auth.formToken).not.toHaveBeenCalled();
      expect(api.check).not.toHaveBeenCalled();
      // The Express tokenPageHeaders middleware covers cache headers before Angular renders.
      expect(root.innerHTML).not.toContain('synthetic');
    } finally {
      delete runtime.ngServerMode;
    }
  });
});
