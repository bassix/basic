import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { type AdminMe, ApiError, AuthApi, MeApi } from '@basic/api';
import {
  FAKE_ADMIN,
  FAKE_API_OPTIONS,
  FAKE_PASSWORD,
  FakeAuthApi,
  FakeMeApi,
} from '@basic/api/fake';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { defineLocales, KNOWN_LOCALES, LANGUAGE_NAMES, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { of, Subject, throwError } from 'rxjs';

import { find, frame } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';

import { AdminProfile } from './profile';

const TOKEN = { ts0: 1, ts: 1, nonce: '0'.repeat(32), sig: '0'.repeat(64) };
let harness: RouterTestingHarness;

async function open(): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([{ path: 'profile', component: AdminProfile }]),
      { provide: AuthApi, useClass: FakeAuthApi },
      { provide: MeApi, useClass: FakeMeApi },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
      provideTransloco({
        config: { availableLangs: [...KNOWN_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).follow('en');
  await TestBed.inject(AdminSession).signIn({
    email: FAKE_ADMIN.email,
    password: FAKE_PASSWORD,
    hp: '',
    ...TOKEN,
  });
  harness = await RouterTestingHarness.create('/profile');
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

function type(root: HTMLElement, selector: string, value: string): void {
  const input = find<HTMLInputElement>(root, selector);

  input.value = value;
  input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input'));
  input.dispatchEvent(new Event('blur'));
}

afterEach(() => {
  sessionStorage.clear();
  jest.restoreAllMocks();
});

describe('AdminProfile', () => {
  it('renders one address, keeps credentials collapsed and saves only the dirty name', async () => {
    const root = await open();
    const update = jest.spyOn(TestBed.inject(MeApi), 'update');
    expect(root.textContent?.split(FAKE_ADMIN.email)).toHaveLength(2);
    expect(root.querySelector('bx-profile-save-bar,input[type=password]')).toBeNull();
    type(root, 'input[name=name]', '  Ada  ');
    await quiet();
    expect(root.querySelector('bx-profile-save-bar')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
    await quiet();
    expect(update).toHaveBeenCalledWith({ displayName: 'Ada', version: FAKE_ADMIN.version });
    expect(root.querySelector('bx-profile-save-bar')).toBeNull();
    expect(find(root, 'header.identity .name').textContent?.trim()).toBe('Ada');
    type(root, 'input[name=name]', 'Grace');
    await quiet();
    expect(find(root, 'bx-profile-save-bar small').textContent).toMatch(/Last saved \d\d:\d\d/);
  });

  it('retains the staff draft and retries only on request after a timeout', async () => {
    const root = await open();
    const update = jest
      .spyOn(TestBed.inject(MeApi), 'update')
      .mockReturnValueOnce(throwError(() => new ApiError(0, { code: 'mutation_timeout' })));
    type(root, 'input[name=name]', 'Grace');
    await quiet();
    find(root, 'bx-profile-save-bar bx-button:last-child button').click();
    await quiet();
    expect(update).toHaveBeenCalledTimes(1);
    expect(find<HTMLInputElement>(root, 'input[name=name]').value).toBe('Grace');
    expect(root.querySelector('bx-profile-save-bar small')).toBeNull();
    find(root, 'bx-admin-save-recovery button').click();
    await quiet();
    expect(update).toHaveBeenCalledTimes(2);
    expect(root.querySelector('bx-admin-save-recovery button')).toBeNull();
    expect(find(root, 'header.identity .name').textContent?.trim()).toBe('Grace');
  });

  it('says only how long to wait when the save is limited', async () => {
    const root = await open();
    jest
      .spyOn(TestBed.inject(MeApi), 'update')
      .mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));
    type(root, 'input[name=name]', 'Grace');
    await quiet();
    find(root, 'bx-profile-save-bar bx-button:last-child button').click();
    await quiet();
    expect(root.querySelectorAll('bx-alert')).toHaveLength(1);
    expect(root.querySelector('bx-admin-save-recovery bx-rate-limit-notice')).not.toBeNull();
    expect(find<HTMLInputElement>(root, 'input[name=name]').value).toBe('Grace');
  });

  it('saves the language separately and offers the website preference', async () => {
    const root = await open();
    const update = jest.spyOn(TestBed.inject(MeApi), 'update');
    find(root, '.change-language button').click();
    await quiet();
    expect(find<HTMLSelectElement>(root, 'select').value).toBe('website');
    type(root, 'select', 'de');
    await quiet();
    find(root, 'bx-profile-save-bar bx-button:last-child button').click();
    await quiet();
    expect(update).toHaveBeenCalledWith({
      locale: 'de',
      localeChosen: true,
      version: FAKE_ADMIN.version,
    });
    expect(root.querySelector('bx-profile-save-bar')).toBeNull();
  });

  it('saves the name after the header changed the language, and keeps what was typed (issue 3014)', async () => {
    const root = await open();
    const update = jest.spyOn(TestBed.inject(MeApi), 'update');
    const answers = (version: string, change: Partial<AdminMe>): void => {
      update.mockReturnValueOnce(of({ ...FAKE_ADMIN, version, ...change }));
    };
    type(root, 'input[name=name]', 'Grace');
    await quiet();
    answers('after-header', { locale: 'fr' });
    await TestBed.inject(AdminSession).saveLanguage('fr');
    await quiet();
    expect(find<HTMLInputElement>(root, 'input[name=name]').value).toBe('Grace');
    expect(root.querySelector('.change-language')?.closest('.row')?.textContent).toContain(
      'Français',
    );

    answers('after-name', { locale: 'fr', displayName: 'Grace' });
    find(root, 'bx-profile-save-bar bx-button:last-child button').click();
    await quiet();
    expect(update).toHaveBeenLastCalledWith({ displayName: 'Grace', version: 'after-header' });
    expect(root.querySelector('.outcome bx-alert')).toBeNull();
    expect(TestBed.inject(AdminLanguage).locale()).toBe('fr');

    // Nothing typed: the field follows the account.
    answers('elsewhere', { locale: 'de', displayName: 'Ada from another tab' });
    await TestBed.inject(AdminSession).saveLanguage('de');
    await quiet();
    expect(find<HTMLInputElement>(root, 'input[name=name]').value).toBe('Ada from another tab');
    expect(root.querySelector('bx-profile-save-bar')).toBeNull();
  });

  it('still asks when the name was changed elsewhere as well (issue 3014)', async () => {
    const root = await open();
    const update = jest.spyOn(TestBed.inject(MeApi), 'update');
    type(root, 'input[name=name]', 'Grace');
    await quiet();
    update.mockReturnValueOnce(
      of({ ...FAKE_ADMIN, version: 'newer', locale: 'fr', displayName: 'Somebody else' }),
    );
    await TestBed.inject(AdminSession).saveLanguage('fr');
    await quiet();
    update.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'version_conflict' })));
    find(root, 'bx-profile-save-bar bx-button:last-child button').click();
    await quiet();
    expect(update).toHaveBeenLastCalledWith({
      displayName: 'Grace',
      version: FAKE_ADMIN.version,
    });
    expect(root.querySelector('.outcome bx-alert')).not.toBeNull();
    expect(find<HTMLInputElement>(root, 'input[name=name]').value).toBe('Grace');
  });

  it('saves the name after the language of the header has been answered, with its version (issue 3014)', async () => {
    const root = await open();
    const header = new Subject<AdminMe>();
    const update = jest.spyOn(TestBed.inject(MeApi), 'update').mockReturnValueOnce(header);
    const chosen = TestBed.inject(AdminSession).saveLanguage('fr');
    type(root, 'input[name=name]', 'Grace');
    await quiet();
    const button = find<HTMLButtonElement>(root, 'bx-profile-save-bar bx-button:last-child button');
    button.click();
    await quiet();
    expect(update).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-busy') ?? button.getAttribute('aria-disabled')).toBe('true');

    const french: AdminMe = {
      ...FAKE_ADMIN,
      version: 'after-header',
      locale: 'fr',
      localeChosen: true,
    };
    update.mockReturnValueOnce(of({ ...french, version: 'after-name', displayName: 'Grace' }));
    header.next(french);
    header.complete();
    await chosen;
    await quiet();
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenLastCalledWith({ displayName: 'Grace', version: 'after-header' });
    expect(root.querySelector('.outcome bx-alert')).toBeNull();
    expect(TestBed.inject(AdminSession).me()?.displayName).toBe('Grace');
  });

  it('sends nothing for a session that has ended while the save waited (issue 3014)', async () => {
    const root = await open();
    const header = new Subject<AdminMe>();
    const update = jest.spyOn(TestBed.inject(MeApi), 'update').mockReturnValueOnce(header);
    const chosen = TestBed.inject(AdminSession).saveLanguage('fr');
    type(root, 'input[name=name]', 'Grace');
    await quiet();
    find(root, 'bx-profile-save-bar bx-button:last-child button').click();
    await quiet();
    TestBed.inject(AdminSession).clear();
    header.next({ ...FAKE_ADMIN, version: 'after-header', locale: 'fr' });
    header.complete();
    await chosen;
    await quiet();
    expect(update).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(AdminSession).me()).toBeNull();
  });

  it('sends a language of the header after the name that is being saved (issue 3014)', async () => {
    const root = await open();
    const name = new Subject<AdminMe>();
    const update = jest.spyOn(TestBed.inject(MeApi), 'update').mockReturnValueOnce(name);
    type(root, 'input[name=name]', 'Grace');
    await quiet();
    find(root, 'bx-profile-save-bar bx-button:last-child button').click();
    await quiet();
    const grace: AdminMe = { ...FAKE_ADMIN, version: 'after-name', displayName: 'Grace' };
    update.mockReturnValueOnce(
      of({ ...grace, version: 'after-header', locale: 'fr', localeChosen: true }),
    );
    const chosen = TestBed.inject(AdminSession).saveLanguage('fr');
    await quiet();
    expect(update).toHaveBeenCalledTimes(1);
    name.next(grace);
    name.complete();
    await chosen;
    await quiet();
    expect(update).toHaveBeenLastCalledWith({ locale: 'fr' });
    const me = TestBed.inject(AdminSession).me();
    expect([me?.version, me?.displayName, me?.locale]).toEqual(['after-header', 'Grace', 'fr']);
  });

  it('discards to the newest account and edits that one next (issue 3014)', async () => {
    const root = await open();
    const update = jest.spyOn(TestBed.inject(MeApi), 'update');
    type(root, 'input[name=name]', 'Grace');
    await quiet();
    const elsewhere: AdminMe = {
      ...FAKE_ADMIN,
      version: 'elsewhere',
      displayName: 'Ada from another tab',
    };
    await TestBed.inject(AdminSession).update(elsewhere);
    await quiet();
    update.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'version_conflict' })));
    find(root, 'bx-profile-save-bar bx-button:last-child button').click();
    await quiet();
    expect(root.querySelector('.outcome bx-alert')).not.toBeNull();

    find(root, 'bx-profile-save-bar bx-button:not(:last-child) button').click();
    await quiet();
    expect(find<HTMLInputElement>(root, 'input[name=name]').value).toBe('Ada from another tab');
    expect(root.querySelector('.outcome bx-alert')).toBeNull();
    type(root, 'input[name=name]', 'Grace');
    await quiet();
    update.mockReturnValueOnce(of({ ...elsewhere, version: 'saved', displayName: 'Grace' }));
    find(root, 'bx-profile-save-bar bx-button:last-child button').click();
    await quiet();
    expect(update).toHaveBeenLastCalledWith({ displayName: 'Grace', version: 'elsewhere' });
    expect(root.querySelector('.outcome bx-alert')).toBeNull();
  });

  // Each field of the form is compared the same way (issue 3014).
  it.each([
    {
      other: 'another language',
      elsewhere: { locale: 'de', localeChosen: true },
      sends: { version: FAKE_ADMIN.version },
      conflict: true,
    },
    {
      other: 'the same language',
      elsewhere: { locale: 'fr', localeChosen: true },
      sends: null,
      conflict: false,
    },
    {
      other: 'only another name',
      elsewhere: { displayName: 'Ada from another tab' },
      sends: { version: 'elsewhere' },
      conflict: false,
    },
  ] as const)('keeps a chosen language when $other was set elsewhere', async row => {
    const root = await open();
    const update = jest.spyOn(TestBed.inject(MeApi), 'update');
    find(root, '.change-language button').click();
    await quiet();
    type(root, 'select', 'fr');
    await quiet();
    await TestBed.inject(AdminSession).update({
      ...FAKE_ADMIN,
      version: 'elsewhere',
      ...row.elsewhere,
    });
    await quiet();
    expect(find<HTMLSelectElement>(root, 'select').value).toBe('fr');
    if (row.sends === null) {
      expect(root.querySelector('bx-profile-save-bar')).toBeNull();
      return;
    }
    update.mockReturnValueOnce(
      row.conflict
        ? throwError(() => new ApiError(409, { code: 'version_conflict' }))
        : of({ ...FAKE_ADMIN, version: 'saved', locale: 'fr', localeChosen: true }),
    );
    find(root, 'bx-profile-save-bar bx-button:last-child button').click();
    await quiet();
    expect(update).toHaveBeenLastCalledWith({ locale: 'fr', localeChosen: true, ...row.sends });
    expect(root.querySelector('.outcome bx-alert') !== null).toBe(row.conflict);
  });

  it('offers staff all languages also where the website has one (issue 3014)', async () => {
    const all = [...SUPPORTED_LOCALES];
    try {
      defineLocales({ locales: ['de'], defaultLocale: 'de' });
      const root = await open();
      find(root, '.change-language button').click();
      await quiet();
      expect(
        [...root.querySelectorAll('select option')].map(option => option.textContent?.trim()),
      ).toEqual(['Same as the website', ...KNOWN_LOCALES.map(locale => LANGUAGE_NAMES[locale])]);
    } finally {
      defineLocales({ locales: all, defaultLocale: 'en' });
    }
  });

  it('keeps credentials out of shortcut saves and ignores late password success', async () => {
    const root = await open();
    const api = TestBed.inject(MeApi);
    const late = new Subject<void>();
    const change = jest.spyOn(api, 'changePassword').mockReturnValue(late);
    const loads = jest.spyOn(api, 'devices');
    find(root, '.change-password button').click();
    await quiet();
    type(root, 'input[autocomplete=current-password]', FAKE_PASSWORD);
    type(root, 'input[autocomplete=new-password]', 'different passphrase');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true }));
    expect(change).not.toHaveBeenCalled();
    expect(root.querySelector('bx-profile-save-bar')).toBeNull();
    find(root, 'bx-account-password button[type=submit]').click();
    await quiet();
    expect(change).toHaveBeenCalledTimes(1);
    TestBed.inject(AdminSession).clear();
    late.next();
    late.complete();
    await quiet();
    expect(loads).not.toHaveBeenCalled();
    expect(TestBed.inject(ToastService).toasts()).toHaveLength(0);
  });

  it('sends the admin entry from the shared e-mail form', async () => {
    const root = await open();
    find(root, '.change-email button').click();
    await quiet();
    type(root, 'bx-email-change-form input[type="email"]', 'new@example.invalid');
    type(root, 'bx-email-change-form input[type="password"]', 'current password');
    find(root, 'bx-email-change-form form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    await quiet();
    const http = TestBed.inject(HttpTestingController);
    const request = http.expectOne('/api/me/email');
    expect(request.request.body).toEqual({
      newEmail: 'new@example.invalid',
      password: 'current password',
      entry: 'admin',
    });
    request.flush(null, { status: 202, statusText: 'Accepted' });
    await quiet();
    expect(root.textContent).toContain('Check your new inbox');
  });
  it('asks before leaving unsaved changes and lets the person stay', async () => {
    const root = await open();
    const page = harness.routeDebugElement?.componentInstance as AdminProfile;

    // jsdom has no modal dialogs
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
      close(this: HTMLDialogElement) {
        this.removeAttribute('open');
      },
    });
    expect(page.canLeave()).toBe(true);
    type(root, 'input[autocomplete="name"]', 'Ada');
    const answer = page.canLeave() as Promise<boolean>;

    await quiet();
    expect(document.body.textContent).toContain('Your changes have not been saved.');
    find<HTMLButtonElement>(
      document.body,
      'dialog[open] bx-button[variant="secondary"] button',
    ).click();
    expect(await answer).toBe(false);
  });
});
