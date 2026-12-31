import { DOCUMENT } from '@angular/common';
import { RESPONSE_INIT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  type AdminMe,
  ApiError,
  AuthApi,
  EmailChangeApi,
  MeApi,
  SessionApi,
  SiteApi,
  type ProfileChange,
  type SignedInDevices,
  type SessionPublic,
  type FormToken,
  type AuthForm,
  type LoginRequest,
} from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { type Observable, of, throwError } from 'rxjs';

import { polyfillDialog } from './dialog';
import { find, frame } from './dom';
import { settle } from './settle';
import { provideCoreTexts, useLanguage } from './texts';

export const CUSTOMER: AdminMe = {
  ...FAKE_ADMIN,
  displayName: 'Ada Lovelace',
  email: 'account-canary@example.invalid',
  profiles: ['ROLE_CUSTOMER'],
  permissions: [
    'account.access',
    'account.close',
    'account.export',
    'me.update',
    'me.email',
    'me.password',
  ],
  version: 'version-one',
};
export const DEVICES: SignedInDevices = {
  total: 2,
  page: 1,
  pages: 1,
  items: [
    {
      id: 'here',
      label: 'Firefox',
      current: true,
      createdAt: '2026-11-30T12:00:00Z',
      lastUsedAt: '2026-11-30T12:00:00Z',
      rememberedUntil: null,
    },
    {
      id: 'elsewhere',
      label: 'Chrome',
      current: false,
      createdAt: '2026-11-30T12:00:00Z',
      lastUsedAt: '2026-11-30T12:00:00Z',
      rememberedUntil: '2026-12-10T12:00:00Z',
    },
  ],
};
const TOKEN = { ts0: 1, ts: Math.floor(Date.now() / 1000), nonce: 'synthetic', sig: 'signed' };

interface AccountMocks {
  readonly sessions: {
    get: jest.Mock<Observable<SessionPublic>, []>;
    me: jest.Mock<Observable<AdminMe>, []>;
    logout: jest.Mock<Observable<undefined>, []>;
  };
  readonly api: {
    update: jest.Mock<Observable<AdminMe>, [ProfileChange]>;
    changePassword: jest.Mock<Observable<void>, [unknown]>;
    devices: jest.Mock<Observable<SignedInDevices>, [number?]>;
    endDevice: jest.Mock<Observable<void>, [string]>;
    endOtherDevices: jest.Mock<Observable<void>, []>;
    confirmPassword: jest.Mock<Observable<void>, [string]>;
  };
  readonly auth: {
    formToken: jest.Mock<Observable<FormToken>, [AuthForm, FormToken?]>;
    login: jest.Mock<Observable<AdminMe>, [LoginRequest]>;
  };
  readonly email: {
    request: jest.Mock<Observable<void>, [string, string, string]>;
    check: jest.Mock<Observable<{ newEmail: string }>, [string, unknown]>;
    confirm: jest.Mock<Observable<void>, [string, unknown]>;
  };
}

interface AccountHarness {
  readonly root: HTMLElement;
  readonly harness: RouterTestingHarness;
  readonly quiet: () => Promise<void>;
  readonly submit: (selector?: string) => Promise<void>;
  readonly router: Router;
}

/** Shared HTTP mocks for account controls and route integration tests. */
export function configureAccountMocks(me: AdminMe | null, active = false): AccountMocks {
  polyfillDialog();
  const sessions = {
    get: jest.fn<Observable<SessionPublic>, []>(() =>
      of(
        me === null
          ? { authenticated: false }
          : { authenticated: true, displayName: me.displayName },
      ),
    ),
    me: jest.fn<Observable<AdminMe>, []>(() =>
      me === null ? throwError(() => new ApiError(401)) : of(me),
    ),
    logout: jest.fn(() => of(undefined)),
  };
  const api = {
    update: jest.fn<Observable<AdminMe>, [ProfileChange]>(change =>
      of({ ...CUSTOMER, ...change, displayName: change.displayName ?? '', version: 'version-two' }),
    ),
    changePassword: jest.fn<Observable<void>, [unknown]>(() => of(undefined)),
    devices: jest.fn<Observable<SignedInDevices>, [number?]>(() => of(DEVICES)),
    endDevice: jest.fn<Observable<void>, [string]>(() => of(undefined)),
    endOtherDevices: jest.fn<Observable<void>, []>(() => of(undefined)),
    confirmPassword: jest.fn<Observable<void>, [string]>(() => of(undefined)),
  };
  const auth = {
    formToken: jest.fn<Observable<FormToken>, [AuthForm, FormToken?]>(() => of(TOKEN)),
    login: jest.fn<Observable<AdminMe>, [LoginRequest]>(() => of(CUSTOMER)),
  };
  const email = {
    request: jest.fn<Observable<void>, [string, string, string]>(() => of(undefined)),
    check: jest.fn<Observable<{ newEmail: string }>, [string, unknown]>(() =>
      of({ newEmail: 'new@example.invalid' }),
    ),
    confirm: jest.fn<Observable<void>, [string, unknown]>(() => of(undefined)),
  };
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      { provide: RESPONSE_INIT, useValue: {} },
      {
        provide: SiteApi,
        useValue: {
          get: () =>
            of({ modules: active ? ['customers'] : [], account: { registration: 'open' } }),
        },
      },
      { provide: SessionApi, useValue: sessions },
      { provide: MeApi, useValue: api },
      { provide: AuthApi, useValue: auth },
      { provide: EmailChangeApi, useValue: email },
    ],
  });
  return { api, auth, email, sessions };
}

export async function openAccount(path = '/en/account'): Promise<AccountHarness> {
  await useLanguage('en');
  const harness = await RouterTestingHarness.create();
  TestBed.inject(DOCUMENT).body.append(harness.fixture.nativeElement as HTMLElement);
  await harness.navigateByUrl(path);
  const quiet = async (): Promise<void> => {
    for (let round = 0; round < 3; round += 1) await settle(harness.fixture);
    await frame();
    await settle(harness.fixture);
  };
  await quiet();
  const root = harness.fixture.nativeElement as HTMLElement;
  const submit = async (selector = 'form'): Promise<void> => {
    find(root, selector).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await quiet();
  };
  return { root, harness, quiet, submit, router: TestBed.inject(Router) };
}

export function enter(root: HTMLElement, selector: string, value: string): void {
  const field = find<HTMLInputElement>(root, selector);
  field.value = value;
  field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input'));
  field.dispatchEvent(new Event('blur'));
}
