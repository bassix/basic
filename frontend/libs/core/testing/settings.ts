import { provideHttpClientTesting } from '@angular/common/http/testing';
import { type Provider, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, type Routes } from '@angular/router';
import {
  type AdminMe,
  AuthApi,
  HttpMeApi,
  LegalAdminApi,
  MailAccountApi,
  MeApi,
  MediaAdminApi,
  ModulesAdminApi,
  provideApi,
  SettingsAdminApi,
  SiteApi,
  type SitePublic,
} from '@basic/api';
import { FAKE_ADMIN, FAKE_API_OPTIONS, FakeSettingsAdminApi } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { of } from 'rxjs';

import { polyfillDialog } from './dialog';
import { find } from './dom';

/** The stored site as `/api/site` reports it: its name labels the active logo. */
const SITE: SitePublic = {
  siteName: 'Acme Studio',
  defaultLocale: 'en',
  locales: ['en'],
  theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null },
  legal: { templateNotice: false },
};

export const READER: AdminMe = {
  ...FAKE_ADMIN,
  permissions: ['me.read', 'settings.identity.read', 'settings.content.read'],
};

export let host: HTMLElement;
export let detect: () => void;

export async function update(): Promise<void> {
  for (let round = 0; round < 4; round++) {
    detect();
    await new Promise(resolve => setTimeout(resolve));
  }
  detect();
}

interface RenderOptions {
  account?: AdminMe;
  locale?: (typeof SUPPORTED_LOCALES)[number];
  routes?: Routes;
  providers?: Provider[];
  includeLegal?: boolean;
}

export async function renderSettings<T>(
  page: Type<T>,
  path: string,
  {
    account = FAKE_ADMIN,
    locale = 'en',
    routes = [],
    providers = [],
    includeLegal = false,
  }: RenderOptions = {},
): Promise<FakeSettingsAdminApi> {
  TestBed.configureTestingModule({
    providers: [
      provideApi(),
      provideHttpClientTesting(),
      { provide: MeApi, useClass: HttpMeApi },
      provideRouter(routes),
      {
        provide: AuthApi,
        useValue: {
          me: () =>
            of({
              ...account,
              permissions: account.permissions.filter(
                p => p !== 'operator.read' && (includeLegal || p !== 'legal.read'),
              ),
            }),
        },
      },
      {
        provide: ModulesAdminApi,
        useValue: {
          list: () =>
            of([
              {
                id: 'blog',
                requires: ['pages'],
                available: true,
                active: account.modules?.includes('blog') === true,
              },
              {
                id: 'customers',
                requires: [],
                available: true,
                active: account.modules?.includes('customers') === true,
              },
            ]),
        },
      },
      {
        provide: LegalAdminApi,
        useValue: {
          documents: () =>
            of([
              { locale: 'en', draft: { outdated: true } },
              { locale: 'de', draft: { outdated: false } },
            ]),
        },
      },
      { provide: MailAccountApi, useValue: { get: () => of({ smtp: { verified: false } }) } },
      { provide: SiteApi, useValue: { get: () => of(SITE) } },
      { provide: SettingsAdminApi, useClass: FakeSettingsAdminApi },
      { provide: MediaAdminApi, useValue: {} },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
      ...providers,
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminSession).load();
  await TestBed.inject(AdminLanguage).choose(locale);
  Object.defineProperty(TestBed.inject(ActivatedRoute).snapshot, 'routeConfig', {
    value: { path },
  });
  const fixture = TestBed.createComponent(page);

  host = fixture.nativeElement as HTMLElement;
  detect = () => fixture.detectChanges();
  await update();

  return TestBed.inject(SettingsAdminApi) as FakeSettingsAdminApi;
}

export const texts = (selector: string): string[] =>
  Array.from(host.querySelectorAll(selector)).map(element => element.textContent?.trim() ?? '');

export function field(label: string): HTMLElement {
  const match = Array.from(host.querySelectorAll<HTMLElement>('bx-form-field')).find(
    element =>
      element
        .querySelector('label')
        ?.textContent?.trim()
        .replace(/\s*\*$/, '') === label,
  );

  if (match === undefined) {
    throw new Error(`no field labelled "${label}"`);
  }

  return match;
}

export const control = (label: string): HTMLInputElement | HTMLTextAreaElement =>
  find<HTMLInputElement | HTMLTextAreaElement>(field(label), 'input, select, textarea');

export async function type(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): Promise<void> {
  element.value = value;
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input'));
  await update();
}

export function checkbox(text: string): HTMLInputElement {
  const label = Array.from(host.querySelectorAll('label')).find(
    element =>
      (element.querySelector('.text')?.textContent ?? element.textContent)?.trim() === text,
  );

  return find<HTMLInputElement>(label ?? host, 'input[type="checkbox"]');
}

export function button(text: string): HTMLButtonElement {
  const match = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
    element => (element.textContent?.trim() || element.getAttribute('aria-label')) === text,
  );

  if (match === undefined) {
    throw new Error(`no button "${text}"`);
  }

  return match;
}

export async function submit(): Promise<void> {
  find<HTMLFormElement>(host, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await update();
}

beforeAll(() => polyfillDialog());
