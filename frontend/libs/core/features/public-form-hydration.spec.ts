import {
  type ApplicationConfig,
  type ApplicationRef,
  Component,
  destroyPlatform,
  inject,
  provideAppInitializer,
  reflectComponentType,
  signal,
  type Type,
} from '@angular/core';
import { bootstrapAppScopedEarlyEventContract } from '@angular/core/primitives/event-dispatch';
import { TestBed } from '@angular/core/testing';
import {
  bootstrapApplication,
  provideClientHydration,
  withIncrementalHydration,
} from '@angular/platform-browser';
import {
  ɵENABLE_DOM_EMULATION as ENABLE_DOM_EMULATION,
  provideServerRendering,
  renderApplication,
} from '@angular/platform-server';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
  RouterOutlet,
  withDisabledInitialNavigation,
} from '@angular/router';
import { ApiError, AuthApi, PublicModuleState, SiteApi } from '@basic/api';
import { CONTACT_FORM_FIELDS, ContactApi, ContactForm } from '@basic/contexts/contact';
import { CustomerAccountApi } from '@basic/contexts/customers/api';
import { AdminSite } from '@basic/contexts/website/admin/site';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, of, throwError } from 'rxjs';

import { injectHydratedSubmit } from '../components/form-field/hydrated-submit';
import { AdminLogin } from '../contexts/accounts/admin/auth/admin-login';
import { AdminSession } from '../contexts/accounts/admin/auth/admin-session';
import { CustomerPolicy } from '../contexts/customers/public/customer-policy';
import { CustomerRegister } from '../contexts/customers/public/customer-register/customer-register';
import { CustomerSignIn } from '../contexts/customers/public/customer-sign-in/customer-sign-in';
import { AccountState } from '../templates/public-shell/account-state';
import { find } from '../testing/dom';
import { provideCoreTexts } from '../testing/texts';

const TOKEN = { ts0: 1, ts: 1, nonce: 'synthetic', sig: 'synthetic' };
const ADDRESS = 'early@example.invalid';
const PASSWORD = 'synthetic typed password';
const HONEYPOT = 'filled before activation';
const TOKEN_AGE_MS = 4000;

/** Real SSR and bootstrap: edits happen before Angular creates the form controls, with no live input listeners. */
async function hydrate(
  component: Type<unknown>,
  kind: string,
  check: (
    app: ApplicationRef,
    root: HTMLElement,
    sent: jest.Mock<unknown, [unknown]>,
  ) => Promise<void> | void,
  earlySubmit = false,
  routed = false,
): Promise<void> {
  TestBed.resetTestingModule();
  const runtime = globalThis as typeof globalThis & { ngServerMode?: boolean };
  const previousServerMode = runtime.ngServerMode;
  const originalHead = document.head.innerHTML;
  const originalBody = document.body.innerHTML;
  const originalUrl = document.location.href;
  const selector = reflectComponentType(component)?.selector ?? '';
  @Component({
    imports: [component, RouterOutlet],
    selector: 'bx-hydration-test',
    template: routed ? '<router-outlet />' : `<${selector}></${selector}>`,
  })
  class HydrationHost {
    constructor() {
      injectHydratedSubmit();
    }
  }
  const sent = jest.fn((_request: unknown) => of(undefined));
  const providers = (): ApplicationConfig => ({
    providers: [
      kind === 'admin-login'
        ? provideTransloco({
            config: { availableLangs: ['en'], defaultLang: 'en' },
            loader: AdminTranslationLoader,
          })
        : provideCoreTexts(),
      { provide: AdminSite, useValue: { name: signal('basic') } },
      { provide: PublicModuleState, useValue: { publicActive: () => of(true) } },
      {
        provide: SiteApi,
        useValue: { get: () => of({ contact: { requireAcknowledgement: false } }) },
      },
      {
        provide: AdminLanguage,
        useValue: { locale: signal('en'), website: signal('/en') },
      },
      {
        provide: AdminSession,
        useValue: {
          signIn: (request: unknown): Promise<never> => {
            sent(request);
            return Promise.reject(new ApiError(503));
          },
        },
      },
      provideAppInitializer(() => firstValueFrom(inject(TranslocoService).load('en'))),
      provideRouter(
        routed
          ? [{ path: '**', loadComponent: () => Promise.resolve(component), data: { form: kind } }]
          : [],
        ...(routed ? [] : [withDisabledInitialNavigation()]),
      ),
      ...(routed
        ? []
        : [
            {
              provide: ActivatedRoute,
              useValue: {
                snapshot: { data: { form: kind }, queryParamMap: convertToParamMap({}) },
              },
            },
          ]),
      {
        provide: CustomerPolicy,
        useValue: {
          loading: signal(false),
          open: signal(true),
          locale: signal('en'),
          path: (page: string) => '/en/' + page,
        },
      },
      {
        provide: AccountState,
        useValue: { ready: signal(false), signedIn: signal(false), generation: () => 0 },
      },
      {
        provide: AuthApi,
        useValue: {
          formToken: () => of(TOKEN),
          login: (request: unknown) => {
            sent(request);
            return throwError(() => new ApiError(503));
          },
        },
      },
      {
        provide: CustomerAccountApi,
        useValue: {
          register: (request: unknown) => {
            sent(request);
            return earlySubmit ? throwError(() => new ApiError(503)) : of(undefined);
          },
        },
      },
      {
        provide: ContactApi,
        useValue: {
          token: () => of(TOKEN),
          send: (request: unknown) => {
            sent(request);
            return earlySubmit ? throwError(() => new ApiError(503)) : of(undefined);
          },
        },
      },
      {
        provide: CONTACT_FORM_FIELDS,
        useValue: ['select', 'radio'].map(type => ({
          name: type,
          type,
          labelKey: 'contact.form.subject',
          initial: 'first',
          options: [
            { value: 'first', labelKey: 'shell.home' },
            { value: 'second', labelKey: 'shell.contact' },
          ],
        })),
      },
      provideClientHydration(withIncrementalHydration()),
    ],
  });
  let app: ApplicationRef | undefined;
  try {
    history.replaceState(null, '', '/en');
    runtime.ngServerMode = true;
    document.body.innerHTML = '<bx-hydration-test></bx-hydration-test>';
    const html = await renderApplication(
      context =>
        bootstrapApplication(
          HydrationHost,
          { providers: [providers().providers, provideServerRendering()] },
          context,
        ),
      {
        document,
        url: 'http://localhost/en',
        allowedHosts: ['localhost'],
        platformProviders: [{ provide: ENABLE_DOM_EMULATION, useValue: false }],
      },
    );
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    document.body.innerHTML = parsed.body.innerHTML;
    const root = find<HTMLElement>(document, selector);
    jest.isolateModules(() => {
      jest.requireActual('../../../assets/early-forms.js');
    });
    bootstrapAppScopedEarlyEventContract(
      document.body,
      'ng',
      ['input', 'change', 'click', 'submit'],
      [],
    );
    const email = find<HTMLInputElement>(root, 'input[name="email"]');
    email.value = ADDRESS;
    const name = root.querySelector<HTMLInputElement>('input[name="name"]');
    if (name) name.value = 'Early Visitor';
    const password = root.querySelector<HTMLInputElement>('input[name="password"]');
    if (password) password.value = PASSWORD;
    const remember = root.querySelector<HTMLInputElement>(
      kind === 'admin-login' ? 'bx-checkbox input' : 'input[name="remember"]',
    );
    if (remember) remember.checked = true;
    const message = root.querySelector<HTMLTextAreaElement>('textarea[name="message"]');
    if (message) message.value = 'This message was typed before the page became active.';
    const consent = root.querySelector<HTMLInputElement>('input[name="consent"]');
    if (consent) consent.checked = true;
    const select = root.querySelector<HTMLSelectElement>('select');
    if (select) select.value = 'second';
    const radio = root.querySelector<HTMLInputElement>('input[type="radio"][value="second"]');
    if (radio) radio.checked = true;
    const honeypot = root.querySelector<HTMLInputElement>('input.hp');
    if (honeypot) honeypot.value = HONEYPOT;
    email.dispatchEvent(new Event('input', { bubbles: true }));
    if (earlySubmit) {
      const form = find<HTMLFormElement>(root, 'form');
      expect(form.method).toBe('post');
      expect(form.action).not.toContain(ADDRESS);
      for (const _attempt of [1, 2]) {
        const event = new Event('submit', { bubbles: true, cancelable: true });
        expect(form.dispatchEvent(event)).toBe(false);
        expect(event.defaultPrevented).toBe(true);
      }
      expect(sent).not.toHaveBeenCalled();
    }
    runtime.ngServerMode = false;
    app = await bootstrapApplication(HydrationHost, providers());
    await app.whenStable();
    await app.whenStable();
    expect(document.querySelector(selector)).toBe(root);
    expect(find(root, 'input[name="email"]')).toBe(email);
    expect(email.value).toBe(ADDRESS);
    await check(app, root, sent);
  } finally {
    document.dispatchEvent(new Event('bx-forms-ready'));
    app?.destroy();
    destroyPlatform();
    runtime.ngServerMode = previousServerMode;
    document.head.innerHTML = originalHead;
    document.body.innerHTML = originalBody;
    history.replaceState(null, '', originalUrl);
    jest.restoreAllMocks();
  }
}

it('submits the registration name and address typed into the server render', async () => {
  await hydrate(CustomerRegister, 'register', async (app, root, sent) => {
    find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await app.whenStable();
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({ email: ADDRESS, name: 'Early Visitor', hp: HONEYPOT }),
    );
  });
});

it.each([
  [CustomerRegister, 'register'],
  [CustomerSignIn, 'sign-in'],
  [AdminLogin, 'admin-login'],
] as const)(
  'holds an early %s submit and sends it once after restoring the fields',
  async (component, kind) => {
    const address = new URL('/en', document.location.href).href;
    await hydrate(
      component,
      kind,
      async (app, root, sent) => {
        await app.whenStable();
        expect(sent).toHaveBeenCalledTimes(1);
        expect(sent).toHaveBeenCalledWith(
          expect.objectContaining({ email: ADDRESS, hp: HONEYPOT }),
        );
        expect(document.location.href).toBe(address);
        if (kind === 'sign-in' || kind === 'admin-login') {
          expect(sent).toHaveBeenCalledWith(
            expect.objectContaining({ password: PASSWORD, remember: true }),
          );
          expect(find<HTMLInputElement>(root, 'input[name="password"]').value).toBe(PASSWORD);
        }
      },
      true,
    );
  },
);

it('submits the sign-in address, password and remember choice typed into the server render', async () => {
  await hydrate(CustomerSignIn, 'sign-in', async (app, root, sent) => {
    find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await app.whenStable();
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({ email: ADDRESS, password: PASSWORD, remember: true, hp: HONEYPOT }),
    );
    expect(find<HTMLInputElement>(root, 'input[name="password"]').value).toBe(PASSWORD);
  });
});

it('waits for the initial lazy route before releasing its early sign-in', async () => {
  await hydrate(
    CustomerSignIn,
    'sign-in',
    (_app, root, sent) => {
      expect(sent).toHaveBeenCalledTimes(1);
      expect(sent).toHaveBeenCalledWith(
        expect.objectContaining({ email: ADDRESS, password: PASSWORD }),
      );
      expect(find<HTMLInputElement>(root, 'input[name="password"]').value).toBe(PASSWORD);
    },
    true,
    true,
  );
});

it('keeps an early contact submit and its values after the API fails', async () => {
  const clock = jest.spyOn(performance, 'now').mockReturnValue(0);
  document.addEventListener('bx-forms-ready', () => clock.mockReturnValue(TOKEN_AGE_MS), {
    once: true,
  });
  await hydrate(
    ContactForm,
    'contact',
    (_app, root, sent) => {
      expect(sent).toHaveBeenCalledTimes(1);
      expect(sent.mock.calls[0]?.[0]).not.toHaveProperty('consent');
      expect(root.querySelector('input[name="consent"]')).toBeNull();
      expect(sent).toHaveBeenCalledWith(
        expect.objectContaining({
          email: ADDRESS,
          name: 'Early Visitor',
          hp: HONEYPOT,
          message: 'This message was typed before the page became active.',
        }),
      );
      expect(find<HTMLTextAreaElement>(root, 'textarea[name="message"]').value).toBe(
        'This message was typed before the page became active.',
      );
      expect(root.textContent).toContain('could not be sent');
    },
    true,
  );
});

it('submits the contact text typed into the server render', async () => {
  const clock = jest.spyOn(performance, 'now').mockReturnValue(0);
  await hydrate(ContactForm, 'contact', async (app, root, sent) => {
    jest.spyOn(app.injector.get(Router), 'navigate').mockResolvedValue(true);
    clock.mockReturnValue(TOKEN_AGE_MS);
    find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await app.whenStable();
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({
        email: ADDRESS,
        name: 'Early Visitor',
        message: 'This message was typed before the page became active.',
        extra: { select: 'second', radio: 'second' },
        hp: HONEYPOT,
      }),
    );
  });
});
