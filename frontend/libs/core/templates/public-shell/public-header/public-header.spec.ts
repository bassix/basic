import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { SessionApi, type SessionPublic, SiteApi } from '@basic/api';
import { BRAND_CONFIG, type Navigation, SCHEME_PIN, THEMES } from '@basic/components';
import { DEFAULT_LOCALE, defineLocales, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, type Observable, of } from 'rxjs';

import { ProfileEditing } from '../../../contexts/accounts/shared/profile-editing';
import { CoreTexts } from '../../../testing/core-texts';
import { polyfillDialog } from '../../../testing/dialog';
import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideHeaderOptions } from '../header-options';
import { type ShellLink } from '../shell-links';

import { PageEditState } from './page-edit-state';
import { PublicHeader, toRem } from './public-header';

const ITEMS: readonly ShellLink[] = [
  { labelKey: 'shell.home', path: '' },
  { labelKey: 'shell.legalTitle', path: 'legal' },
];
const ANNA: SessionPublic = { authenticated: true, displayName: 'Anna' };
const getSession = jest.fn<Observable<SessionPublic>, []>();

async function render(
  items: readonly ShellLink[] = ITEMS,
  inputs: Readonly<Record<string, unknown>> = {},
): Promise<{ fixture: ComponentFixture<PublicHeader>; root: HTMLElement }> {
  await firstValueFrom(TestBed.inject(TranslocoService).load('en'));
  const fixture = TestBed.createComponent(PublicHeader);

  fixture.componentRef.setInput('siteName', 'Ada Studio');
  fixture.componentRef.setInput('locale', 'en');
  fixture.componentRef.setInput('items', items);

  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }

  await settle(fixture);
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

beforeAll(polyfillDialog);

beforeEach(() => {
  getSession.mockReset().mockReturnValue(of({ authenticated: false }));
  TestBed.configureTestingModule({
    providers: [
      {
        provide: SiteApi,
        useValue: { get: () => of({ account: { headerLink: true }, modules: [] }) },
      },
      {
        provide: SessionApi,
        useValue: {
          get: getSession,
          logout: () => of(undefined),
          me: () => of({ permissions: [] }),
        },
      },
      provideRouter([{ path: ':lang', children: [{ path: '**', children: [] }] }]),
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: CoreTexts,
      }),
    ],
  });
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('style');
});

describe('PublicHeader', () => {
  it.each(['inline', 'menu'] as const)(
    'omits the %s language switch and drawer list on a German-only site',
    async languageSwitch => {
      const locales = [...SUPPORTED_LOCALES];
      const defaultLocale = DEFAULT_LOCALE;
      try {
        defineLocales({ locales: ['de'], defaultLocale: 'de' });
        const { root } = await render(ITEMS, { locale: 'de', languageSwitch });
        expect(root.querySelector('bx-language-menu, bx-language-switch')).toBeNull();
      } finally {
        defineLocales({ locales, defaultLocale });
      }
    },
  );

  it('keeps the empty cart slot after the account and before the phone menu', async () => {
    @Component({ selector: 'bx-test-cart', template: 'Cart' })
    class Cart {}
    const { root } = await render(ITEMS, { cart: Cart });
    const tools = find(root, 'bx-test-cart').parentElement;
    expect(tools?.querySelector('bx-account-entry')?.nextElementSibling?.tagName).toBe(
      'BX-TEST-CART',
    );
  });
  it('offers one same-tab edit link, moving it into the account menu only in a narrow bar', async () => {
    const href = signal('/admin/content/record?lang=en');
    TestBed.overrideProvider(PageEditState, { useValue: { href } });
    getSession.mockReturnValue(of(ANNA));
    const original = globalThis.ResizeObserver;
    const callbacks: ResizeObserverCallback[] = [];
    const observer: ResizeObserver = {
      observe: jest.fn(),
      unobserve: jest.fn(),
      disconnect: jest.fn(),
    };
    globalThis.ResizeObserver = jest.fn(callback => {
      callbacks.push(callback);
      return observer;
    });
    try {
      const { fixture, root } = await render();
      const link = find<HTMLAnchorElement>(root, '.edit-tool');
      expect(find(root, '.tools').firstElementChild).toBe(link);
      expect(link.getAttribute('target')).toBeNull();
      expect(link.getAttribute('aria-label')).toBe('Edit this page');
      jest
        .spyOn(find(root, '.bar'), 'getBoundingClientRect')
        .mockReturnValue({ width: 200 } as DOMRect);
      for (const callback of callbacks) callback([], observer);
      await settle(fixture);
      expect(root.querySelector('.edit-tool')).toBeNull();
      expect(
        root.querySelectorAll('bx-account-entry a[href="/admin/content/record?lang=en"]'),
      ).toHaveLength(1);
      fixture.componentRef.setInput('account', false);
      await settle(fixture);
      expect(find(root, '.edit-tool').getAttribute('href')).toBe(href());
      expect(root.querySelector('bx-account-entry')).toBeNull();
    } finally {
      globalThis.ResizeObserver = original;
    }
  });

  it('uses the provided phone height and lets the input restore the default', async () => {
    TestBed.configureTestingModule({
      providers: [provideHeaderOptions({ phoneHeight: 'compact' })],
    });
    const { fixture, root } = await render();
    expect(root.getAttribute('data-phone-height')).toBe('compact');
    fixture.componentRef.setInput('phoneHeight', 'default');
    await settle(fixture);
    expect(root.getAttribute('data-phone-height')).toBe('default');
  });

  it('measures the second row once and clears its offset when switching to one row', async () => {
    const original = globalThis.ResizeObserver;
    const callbacks: ResizeObserverCallback[] = [];
    const observer: ResizeObserver = {
      observe: jest.fn(),
      unobserve: jest.fn(),
      disconnect: jest.fn(),
    };
    globalThis.ResizeObserver = jest.fn(callback => {
      callbacks.push(callback);
      return observer;
    });
    try {
      const { fixture, root } = await render(ITEMS, { layout: 'two-row', phoneHeight: 'compact' });
      Object.defineProperty(find(root, 'header'), 'offsetHeight', { value: 112 });
      Object.defineProperty(find(root, '.bar'), 'offsetHeight', { value: 64 });
      document.documentElement.style.fontSize = '16px';
      for (const callback of callbacks) callback([], observer);
      expect(document.documentElement.style.getPropertyValue('--bx-header-extra')).toBe('3rem');
      fixture.componentRef.setInput('layout', 'single');
      await settle(fixture);
      for (const callback of callbacks) callback([], observer);
      expect(document.documentElement.style.getPropertyValue('--bx-header-extra')).toBe('');
      fixture.destroy();
      expect(observer.disconnect).toHaveBeenCalled();
    } finally {
      globalThis.ResizeObserver = original;
    }
  });

  it.each(['desktop', 'phone', 'menu'] as const)(
    '%s preview never observes or clears the real header offset',
    async preview => {
      const original = globalThis.ResizeObserver;
      const observed: Element[] = [];
      globalThis.ResizeObserver = jest.fn(() => ({
        observe: (target: Element): void => {
          observed.push(target);
        },
        unobserve: jest.fn(),
        disconnect: jest.fn(),
      }));
      document.documentElement.style.setProperty('--bx-header-extra', '3rem');
      try {
        const { fixture } = await render(ITEMS, {
          preview,
          layout: 'two-row',
          phoneHeight: 'compact',
        });
        expect(observed.filter(element => element.tagName === 'HEADER')).toEqual([]);
        expect(document.documentElement.style.getPropertyValue('--bx-header-extra')).toBe('3rem');
        fixture.destroy();
        expect(document.documentElement.style.getPropertyValue('--bx-header-extra')).toBe('3rem');
      } finally {
        globalThis.ResizeObserver = original;
      }
    },
  );

  describe('room for the navigation (issue 2683)', () => {
    const original = globalThis.ResizeObserver;
    let resized: () => void = () => undefined;

    beforeEach(() => {
      const callbacks: (() => void)[] = [];
      globalThis.ResizeObserver = jest.fn((callback: ResizeObserverCallback) => {
        const observer = { observe: jest.fn(), unobserve: jest.fn(), disconnect: jest.fn() };
        callbacks.push(() => callback([], observer));
        return observer;
      });
      resized = () => callbacks.forEach(callback => callback());
    });
    afterEach(() => {
      globalThis.ResizeObserver = original;
    });

    /** A bar of `bar` px with tools of `tools` px, in which the navigation reports `missing` px. */
    async function squeeze(preview?: 'desktop'): Promise<{
      root: HTMLElement;
      lay: (bar: number, tools: number) => Promise<void>;
      report: (missing: number) => Promise<void>;
      set: (name: string, value: unknown) => Promise<void>;
    }> {
      const { fixture, root } = await render(ITEMS, {
        preview,
        cta: { labelKey: 'shell.contact', path: 'contact' },
      });
      const navigation = fixture.debugElement.query(By.css('bx-navigation.nav'))
        .componentInstance as Navigation;

      return {
        root,
        lay: async (bar, tools) => {
          Object.defineProperty(find(root, '.bar'), 'clientWidth', {
            configurable: true,
            value: bar,
          });
          Object.defineProperty(find(root, '.tools'), 'offsetWidth', {
            configurable: true,
            value: tools,
          });
          resized();
          await settle(fixture);
        },
        report: async missing => {
          navigation.shortage.emit(missing);
          await settle(fixture);
        },
        set: async (name, value) => {
          fixture.componentRef.setInput(name, value);
          await settle(fixture);
        },
      };
    }

    it.each([undefined, 'desktop'] as const)(
      'puts the navigation behind the menu button while its shortest form does not fit (preview: %s)',
      async preview => {
        const { root, lay, report } = await squeeze(preview);

        await lay(700, 400);
        await report(0);
        expect(root.hasAttribute('data-crowded')).toBe(false);
        await report(22);
        expect(root.hasAttribute('data-crowded')).toBe(true);
        // the button and the other tools stay in the bar, the menu button is there to open the navigation
        expect(root.querySelector('.tools .cta')?.textContent.trim()).toBe('Contact');
        expect(root.querySelector('.menu-button button')).not.toBeNull();
        await lay(721, 400);
        expect(root.hasAttribute('data-crowded')).toBe(true);
        await lay(722, 400);
        expect(root.hasAttribute('data-crowded')).toBe(false);
      },
    );

    it('tries the navigation again when the language, the entries or the tools change', async () => {
      const { root, lay, report, set } = await squeeze();

      for (const change of [
        () => set('locale', 'de'),
        () => set('items', ITEMS.slice(0, 1)),
        () => lay(700, 380),
      ]) {
        await lay(700, 400);
        await report(22);
        expect(root.hasAttribute('data-crowded')).toBe(true);
        await change();
        expect(root.hasAttribute('data-crowded')).toBe(false);
      }
    });
  });

  it('shows the call to action in the bar and in the menu, with the localized path and its query', async () => {
    const cta = { labelKey: 'shell.home', path: 'contact', query: { topic: 'quote' } };
    const { root } = await render(ITEMS, { cta });
    const bar = find<HTMLAnchorElement>(root, '.tools a.cta');

    expect(bar.getAttribute('href')).toBe('/en/contact?topic=quote');
    expect(bar.textContent.trim()).toBe('Home');
    expect(find<HTMLAnchorElement>(root, '.menu a.cta').getAttribute('href')).toBe(
      '/en/contact?topic=quote',
    );
  });

  it('keeps the entry by default and restores it when the button goes away', async () => {
    const contact = { labelKey: 'shell.contact', path: 'contact' };
    const { fixture, root } = await render([contact], { cta: contact });
    const entries = (): number =>
      root.querySelectorAll('bx-navigation a[href="/en/contact"]').length;
    expect(entries()).toBe(2);
    fixture.componentRef.setInput('cta', { ...contact, replacesEntry: true });
    await settle(fixture);
    expect(entries()).toBe(0);
    fixture.componentRef.setInput('cta', null);
    await settle(fixture);
    expect(entries()).toBe(2);
    expect(root.querySelector('.cta')).toBeNull();
  });

  it.each([...SUPPORTED_LOCALES])(
    'replaces Contact in the %s two row header and phone preview',
    async locale => {
      const contact = { labelKey: 'shell.contact', path: 'contact' };
      const { root } = await render([...ITEMS, contact], {
        locale,
        layout: 'two-row',
        preview: 'menu',
        cta: { ...contact, replacesEntry: true },
      });
      for (const selector of ['.row', '.open-menu']) {
        const nav = find(root, selector + ' bx-navigation');
        expect(nav.textContent).toContain('Home');
        expect(nav.textContent).not.toContain('Contact');
      }
      expect(find(root, '.open-menu .cta').textContent.trim()).toBe('Contact');
    },
  );

  it('replaces only matching leaves in both places and marks the exact page', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/de/kontakt?topic=other#form');
    const { fixture, root } = await render(ITEMS, {
      locale: 'de',
      navigationItems: [
        { label: 'Duplicate', href: '/en/contact?from=nav#top' },
        {
          label: 'Parent',
          href: '/de/kontakt',
          linkParent: true,
          children: [{ label: 'Child', href: '/de/child' }],
        },
        { label: 'External', href: '/de/kontakt', external: true },
        { label: 'Other', href: '/de/kontakt/thanks' },
      ],
      cta: {
        labelKey: 'shell.contact',
        path: 'contact',
        replacesEntry: true,
        query: { topic: 'quote' },
      },
    });
    for (const selector of ['.bar', '.menu']) {
      const area = find(root, selector);
      const nav = find(area, 'bx-navigation');
      expect(nav.textContent).not.toContain('Duplicate');
      for (const label of ['Parent', 'External', 'Other']) expect(nav.textContent).toContain(label);
      expect(find(area, '.cta').getAttribute('aria-current')).toBe('page');
    }
    await router.navigateByUrl('/de/kontakt/thanks');
    await settle(fixture);
    expect(root.querySelector('.cta[aria-current]')).toBeNull();
  });

  it.each(['phone', 'menu', 'desktop'] as const)(
    'uses the configured compact logo in the %s preview',
    async preview => {
      TestBed.configureTestingModule({
        providers: [
          provideHeaderOptions({ logoCompact: 'mark' }),
          {
            provide: BRAND_CONFIG,
            useValue: {
              logo: {
                full: { light: 'header/full.svg', width: 500, height: 100 },
                mark: { light: 'header/mark.svg', width: 100, height: 100 },
              },
              icons: {},
            },
          },
        ],
      });
      const { root } = await render(ITEMS, { preview });
      expect(root.querySelectorAll('.brand img')).toHaveLength(1);
      expect(root.querySelector('.brand source[media="all"]')?.getAttribute('srcset') ?? null).toBe(
        preview === 'desktop' ? null : 'assets/brand/header/mark.svg',
      );
    },
  );

  it('shows no call to action by default', async () => {
    const { root } = await render();

    expect(root.querySelector('a.cta')).toBeNull();
  });

  it('shows the logo as the link to the start page of the active language, named after the site', async () => {
    const { root } = await render();
    const brand = find<HTMLAnchorElement>(root, 'header a.brand');

    expect(brand.getAttribute('href')).toBe('/en');
    expect(brand.getAttribute('aria-label')).toBe('Ada Studio - start page');
    expect(find(brand, 'bx-logo svg').getAttribute('role')).toBe('img');
    expect(find(brand, 'bx-logo svg').getAttribute('aria-label')).toBe('Ada Studio');
    // the height of the bar's logo comes from layout.logoHeight (h-logo of the link), not from the logo's own widths
    expect(find(brand, 'bx-logo').getAttribute('data-fit')).toBe('height');
  });

  it('builds the main navigation from the items: translated labels, language prefix, current page', async () => {
    const { fixture, root } = await render();

    await TestBed.inject(Router).navigateByUrl('/en');
    await settle(fixture);
    const links = Array.from(root.querySelectorAll('header bx-navigation a'));

    expect(links.map(link => link.textContent.trim())).toEqual(['Home', 'Legal']);
    expect(links.map(link => link.getAttribute('href'))).toEqual(['/en', '/en/legal']);
    expect(links.map(link => link.getAttribute('aria-current'))).toEqual(['page', null]);
    expect(find(root, 'header bx-navigation nav').getAttribute('aria-label')).toBe('Main');
  });

  it('moves the current mark when the visitor goes to another page', async () => {
    const { fixture, root } = await render();

    await TestBed.inject(Router).navigateByUrl('/en/legal');
    await settle(fixture);

    expect(find(root, 'header bx-navigation a[aria-current="page"]').textContent.trim()).toBe(
      'Legal',
    );
  });

  it('marks an entry current on the pages below it too, the start page only on itself (#298)', async () => {
    const { fixture, root } = await render([
      { labelKey: 'shell.home', path: '' },
      { labelKey: 'shell.contact', path: 'contact' },
    ]);

    await TestBed.inject(Router).navigateByUrl('/en/contact/thanks');
    await settle(fixture);
    const current = (): (string | null)[] =>
      Array.from(root.querySelectorAll('header bx-navigation a'), link =>
        link.getAttribute('aria-current'),
      );

    expect(current()).toEqual([null, 'page']);
    // a page whose address only starts with the same letters is not below it
    await TestBed.inject(Router).navigateByUrl('/en/contacts');
    await settle(fixture);
    expect(current()).toEqual([null, null]);
  });

  it('explains why the language menu is disabled during a profile edit', async () => {
    const { root, fixture } = await render();
    const release = TestBed.inject(ProfileEditing).register(
      () => true,
      () => false,
    );
    await settle(fixture);
    const trigger = find<HTMLButtonElement>(root, 'bx-language-menu button.trigger');
    trigger.focus();
    expect(root.ownerDocument.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await settle(fixture);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.click();
    await settle(fixture);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(find(root, '#' + trigger.getAttribute('aria-describedby')).textContent).toContain(
      'Save or discard your changes first.',
    );
    release();
    await settle(fixture);
    expect(trigger.hasAttribute('aria-disabled')).toBe(false);
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
  });

  it('removes language destinations while a profile draft blocks inline navigation', async () => {
    const { root, fixture } = await render(ITEMS, { languageSwitch: 'inline' });
    const release = TestBed.inject(ProfileEditing).register(
      () => true,
      () => false,
    );
    await settle(fixture);
    const router = TestBed.inject(Router);
    const navigate = jest.spyOn(router, 'navigateByUrl');
    const cookie = jest.spyOn(root.ownerDocument, 'cookie', 'set');
    for (const area of ['header', 'drawer']) {
      if (area === 'drawer') {
        find(root, '.menu-button button').click();
        await settle(fixture);
      }
      const container = area === 'header' ? 'header' : 'dialog';
      const link = find(root, container + ' bx-language-switch a[lang="de"]');
      expect(link.hasAttribute('href')).toBe(false);
      expect(link.tabIndex).toBe(0);
      link.focus();
      expect(root.ownerDocument.activeElement).toBe(link);
      expect(link.getAttribute('aria-disabled')).toBe('true');
      expect(link.getAttribute('aria-describedby')).toBe(area + '-language-hint');
      expect(find(root, '#' + area + '-language-hint').textContent).toContain(
        'Save or discard your changes first.',
      );
      link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      link.click();
      await settle(fixture);
    }
    expect(find<HTMLDialogElement>(root, 'dialog').open).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    cookie.mockRestore();
    const link = find(root, 'header bx-language-switch a');
    release();
    await settle(fixture);
    expect(link.hasAttribute('href')).toBe(true);
  });

  it('puts a language menu and an appearance menu in the header, not the full-size switchers', async () => {
    const { fixture, root } = await render();

    expect(root.querySelectorAll('header bx-language-menu a')).toHaveLength(7);
    expect(root.querySelector('header bx-language-menu a[lang="it"]')?.textContent?.trim()).toBe(
      'Italiano',
    );
    expect(find(root, 'header bx-language-menu .text').textContent).toBe('EN');
    find<HTMLButtonElement>(root, 'header bx-appearance-menu button.trigger').click();
    await settle(fixture);
    // System, Light and Dark, plus one entry per declared theme when there is a choice of themes
    expect(root.querySelectorAll('header bx-appearance-menu [role="menuitemradio"]')).toHaveLength(
      THEMES.length > 1 ? 3 + THEMES.length : 3,
    );
    expect(
      Array.from(root.querySelectorAll('header .tools button.trigger')).map(
        button => button.querySelector('.label')?.textContent,
      ),
    ).toEqual(['Language', 'Appearance']);
    expect(root.querySelector('header bx-language-switch')).toBeNull();
    expect(root.querySelector('header bx-theme-toggle')).toBeNull();
    expect(root.querySelector('header bx-theme-switcher')).toBeNull();
  });

  describe('account entry', () => {
    it('sits at the far right of the bar, after the two menus', async () => {
      const { root } = await render();
      const last = find(root, 'header .tools').lastElementChild;

      expect(last?.tagName).toBe('BX-ACCOUNT-ENTRY');
      expect(last?.querySelector('a')?.getAttribute('href')).toBe('/admin/login?lang=en');
    });

    it('stays in the bar on phones too, outside the wide part, and not in the overlay (SR-10)', async () => {
      getSession.mockReturnValue(of(ANNA));
      const { root } = await render();

      expect(getSession).toHaveBeenCalledTimes(1);
      expect(find(root, 'header .tools bx-account-entry').classList.contains('wide')).toBe(false);
      expect(find(root, 'header bx-account-entry .name').textContent).toBe('Anna');
      expect(find(root, 'dialog').querySelector('bx-account-entry')).toBeNull();
    });

    it('is empty when the operator switched it off in the site settings', async () => {
      TestBed.overrideProvider(SiteApi, {
        useValue: { get: () => of({ account: { headerLink: false } }) },
      });
      const { root } = await render();

      expect(root.querySelectorAll('bx-account-entry')).toHaveLength(1);
      expect(root.querySelectorAll('bx-account-entry *')).toHaveLength(0);
    });
  });

  describe('menu overlay', () => {
    it('is named for screen readers and closed at the start', async () => {
      const { root } = await render();
      const dialog = find<HTMLDialogElement>(root, 'dialog');

      expect(find(root, 'bx-icon-button.menu-button button').getAttribute('aria-label')).toBe(
        'Open menu',
      );
      // the full touch target of 48 x 48 px; the e2e test measures it at 390 px
      expect(find(root, 'bx-icon-button.menu-button bx-button').getAttribute('data-size')).toBe(
        'lg',
      );
      expect(dialog.getAttribute('aria-labelledby')).toBe(find(dialog, 'h2').id);
      expect(find(dialog, 'h2').textContent.trim()).toBe('Menu');
      expect(dialog.open).toBe(false);
    });

    it('opens as a full-screen modal dialog with navigation, languages and appearance, and locks the page scroll', async () => {
      const { fixture, root } = await render();
      const dialog = find<HTMLDialogElement>(root, 'dialog');
      const showModal = jest.spyOn(dialog, 'showModal');

      find<HTMLButtonElement>(root, '.menu-button button').click();
      await settle(fixture);

      expect(showModal).toHaveBeenCalledTimes(1);
      expect(dialog.getAttribute('data-placement')).toBe('fullscreen');
      expect(dialog.querySelectorAll('bx-navigation a')).toHaveLength(2);
      expect(dialog.querySelectorAll('bx-language-switch a')).toHaveLength(7);
      expect(dialog.querySelectorAll('bx-theme-toggle button')).toHaveLength(1);
      expect(dialog.querySelectorAll('bx-theme-switcher input[type="radio"]')).toHaveLength(
        THEMES.length > 1 ? THEMES.length : 0,
      );
      expect(document.documentElement.style.overflow).toBe('hidden');
    });

    it('gives focus back to the menu button and unlocks the scroll when it closes, as Escape does', async () => {
      const { fixture, root } = await render();
      const dialog = find<HTMLDialogElement>(root, 'dialog');
      const button = find<HTMLButtonElement>(root, '.menu-button button');

      // a click on a button does not focus it in every browser; the header focuses it itself, so the dialog remembers it
      button.click();
      await settle(fixture);
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).toBe(find(dialog, 'header button'));

      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      await settle(fixture);

      expect(dialog.open).toBe(false);
      expect(document.activeElement).toBe(button);
      expect(document.documentElement.style.overflow).toBe('');
    });

    it('closes after a navigation, so the visitor sees the new page', async () => {
      const { fixture, root } = await render();
      const dialog = find<HTMLDialogElement>(root, 'dialog');

      find<HTMLButtonElement>(root, '.menu-button button').click();
      await settle(fixture);
      await TestBed.inject(Router).navigateByUrl('/en/legal');
      await settle(fixture);

      expect(dialog.open).toBe(false);
    });

    it.each([
      ['the link to the current page', 'bx-navigation a[aria-current="page"]'],
      ['the link to the active language', 'bx-language-switch a[aria-current="true"]'],
    ])(
      'closes when %s is selected, although the router raises no navigation',
      async (_, selector) => {
        const { fixture, root } = await render();
        const dialog = find<HTMLDialogElement>(root, 'dialog');

        await TestBed.inject(Router).navigateByUrl('/en');
        await settle(fixture);
        find<HTMLButtonElement>(root, '.menu-button button').click();
        await settle(fixture);
        expect(dialog.open).toBe(true);

        const link = find<HTMLAnchorElement>(dialog, selector);

        link.addEventListener('click', event => event.preventDefault());
        link.click();
        await settle(fixture);

        expect(dialog.open).toBe(false);
        expect(document.documentElement.style.overflow).toBe('');
      },
    );

    it('stays open when the theme toggle is used', async () => {
      const { fixture, root } = await render();
      const dialog = find<HTMLDialogElement>(root, 'dialog');

      find<HTMLButtonElement>(root, '.menu-button button').click();
      await settle(fixture);
      find<HTMLButtonElement>(dialog, 'bx-theme-toggle button').click();
      await settle(fixture);

      expect(dialog.open).toBe(true);
    });

    it('removes the scroll lock when the header is destroyed while the overlay is open', async () => {
      const { fixture, root } = await render();

      find<HTMLButtonElement>(root, '.menu-button button').click();
      await settle(fixture);
      fixture.destroy();

      expect(document.documentElement.style.overflow).toBe('');
    });
  });

  describe('options', () => {
    it('defaults to the navigation beside the logo, the account entry and the brand logo', async () => {
      const { root } = await render();

      expect(root.getAttribute('data-nav')).toBe('start');
      expect(root.getAttribute('data-bar')).toBe('responsive');
      expect(root.getAttribute('data-phone-height')).toBe('default');
      expect(find(root, 'header bx-logo').getAttribute('data-variant')).toBe('full');
      expect(root.querySelectorAll('header bx-navigation')).toHaveLength(1);
      expect(root.querySelectorAll('header bx-account-entry')).toHaveLength(1);
      expect(root.querySelectorAll('header .menu-button')).toHaveLength(1);
    });

    it('takes the options the website provides once', async () => {
      TestBed.configureTestingModule({
        providers: [provideHeaderOptions({ align: 'center', account: false, logo: 'mark' })],
      });
      const { root } = await render();

      expect(root.getAttribute('data-nav')).toBe('center');
      expect(find(root, 'header bx-logo').getAttribute('data-variant')).toBe('mark');
      // The account stays hidden; the independent edit tool still checks the session.
      expect(root.querySelector('bx-account-entry')).toBeNull();
      expect(getSession).toHaveBeenCalledTimes(1);
    });

    it('lets an input override an option of the website', async () => {
      TestBed.configureTestingModule({ providers: [provideHeaderOptions({ align: 'center' })] });
      const { root } = await render(ITEMS, { align: 'start', logo: 'wordmark' });

      expect(root.getAttribute('data-nav')).toBe('start');
      expect(find(root, 'header bx-logo').getAttribute('data-variant')).toBe('wordmark');
    });

    it('without navigation is the focused header: no navigation, no menu button, no overlay', async () => {
      const { root } = await render(ITEMS, { navigation: false });

      expect(root.getAttribute('data-nav')).toBe('none');
      expect(root.querySelector('bx-navigation')).toBeNull();
      expect(root.querySelector('.menu-button')).toBeNull();
      expect(root.querySelector('dialog')).toBeNull();
      expect(
        root.querySelectorAll('header bx-language-menu, header bx-appearance-menu'),
      ).toHaveLength(2);
      expect(root.querySelectorAll('header bx-account-entry')).toHaveLength(1);
    });
  });

  describe('preview', () => {
    it.each([
      ['desktop', 'desktop'],
      ['phone', 'phone'],
      ['menu', 'menu'],
    ])('%s fixes the %s bar and makes the logo and the navigation inert', async (preview, bar) => {
      const { root } = await render(ITEMS, { preview });

      expect(root.getAttribute('data-bar')).toBe(bar);
      expect(find(root, 'header a.brand').hasAttribute('inert')).toBe(true);
      expect(find(root, 'header bx-navigation').hasAttribute('inert')).toBe(true);
      expect(find(root, 'header bx-language-menu').hasAttribute('inert')).toBe(false);
    });

    it('menu shows the open overlay as an inert picture instead of the dialog', async () => {
      const { root } = await render(ITEMS, { preview: 'menu' });
      const menu = find(root, '.open-menu');

      expect(root.querySelector('dialog')).toBeNull();
      expect(menu.hasAttribute('inert')).toBe(true);
      expect(find(menu, '.menu-title').textContent.trim()).toBe('Menu');
      expect(menu.querySelectorAll('bx-navigation a')).toHaveLength(2);
      expect(menu.querySelectorAll('bx-language-switch a')).toHaveLength(7);
    });

    it('menu makes its menu button inert, and a click neither opens a dialog nor locks the page scroll', async () => {
      const { fixture, root } = await render(ITEMS, { preview: 'menu' });

      expect(find(root, '.menu-button').hasAttribute('inert')).toBe(true);
      find<HTMLButtonElement>(root, '.menu-button button').click();
      await settle(fixture);

      expect(root.querySelector('dialog')).toBeNull();
      expect(document.documentElement.style.overflow).toBe('');
    });

    it('is not set on a page of the website, which keeps the logo and the navigation live', async () => {
      const { root } = await render();

      expect(find(root, 'header a.brand').hasAttribute('inert')).toBe(false);
      expect(find(root, 'header bx-navigation').hasAttribute('inert')).toBe(false);
    });
  });
});

describe('PublicHeader build-out options', () => {
  it('keeps one bar, the language menu and the appearance menu by default', async () => {
    const { root } = await render();

    expect(root.querySelector('.claim, .row')).toBeNull();
    expect(root.querySelector('bx-language-menu')).not.toBeNull();
    expect(root.querySelector('bx-appearance-menu')).not.toBeNull();
    expect(root.getAttribute('data-layout')).toBe('single');
  });

  it('shows a claim next to the logo as a translation key', async () => {
    const { root } = await render(ITEMS, { claim: 'shell.home' });

    expect(find(root, '.bar > .claim').textContent.trim()).toBe('Home');
  });

  it('shows a claim next to the logo as a project component', async () => {
    @Component({ selector: 'bx-test-claim', template: 'Claim component' })
    class ClaimComponent {}

    const { root } = await render(ITEMS, { claim: ClaimComponent });

    expect(find(root, '.bar > .claim').textContent.trim()).toBe('Claim component');
  });

  it('puts the navigation on a second full-width row with two rows', async () => {
    const { root } = await render(ITEMS, { layout: 'two-row' });

    expect(root.getAttribute('data-nav')).toBe('row');
    expect(root.querySelector('.bar bx-navigation.nav')).toBeNull();
    expect(find(root, 'bx-page-frame > .row bx-navigation.nav').querySelectorAll('a')).toHaveLength(
      2,
    );
    expect(root.querySelector('.bar .tools')).not.toBeNull();
  });

  it('renders the languages inline as DE | EN with aria-current and the links of the menu', async () => {
    const { root } = await render(ITEMS, { languageSwitch: 'inline' });
    const bar = find(root, '.tools bx-language-switch');

    expect(root.querySelector('.tools bx-language-menu')).toBeNull();
    expect(bar.querySelectorAll('a')).toHaveLength(7);
    expect(find(bar, 'a[aria-current="true"]').getAttribute('href')).toBe('/en');
    expect(find(bar, 'a[hreflang="de"]').getAttribute('href')).toBe('/de');
  });

  it('adds no host attribute for the row options by default', async () => {
    const { root } = await render();

    expect(root.hasAttribute('data-row-align')).toBe(false);
    expect(root.hasAttribute('data-row-band')).toBe(false);
  });

  it('lists the inline languages in the configured order, the others after them', async () => {
    const { root } = await render(ITEMS, { languageSwitch: 'inline', languageOrder: ['de', 'fr'] });
    const codes = Array.from(root.querySelectorAll('.tools bx-language-switch a')).map(a =>
      a.getAttribute('hreflang'),
    );

    expect(codes).toEqual(['de', 'fr', 'en', 'pl', 'es', 'nl', 'it']);
  });

  it('centres the second row and moves it onto a muted band outside the page frame', async () => {
    const { root } = await render(ITEMS, {
      layout: 'two-row',
      rowAlign: 'center',
      rowBand: 'muted',
    });

    expect(root.getAttribute('data-row-align')).toBe('center');
    expect(root.querySelector('.frame > .row')).toBeNull();
    expect(find(root, 'header > .band bx-page-frame > .row bx-navigation.nav')).not.toBeNull();
  });

  it('adds a trailing icon to the call to action and shows the logo of the language', async () => {
    const logo = { light: 'header/de.svg', width: 300, height: 60 };
    const { root } = await render(ITEMS, {
      cta: { labelKey: 'shell.contact', path: 'contact', icon: 'arrow_forward' },
      logoByLocale: { en: logo },
    });

    expect(find(root, '.tools .cta bx-icon svg')).not.toBeNull();
    expect(find(root, '.brand img').getAttribute('src')).toBe('assets/brand/header/de.svg');
  });

  it('hides the appearance menu with appearance false, in the bar and in the menu overlay', async () => {
    TestBed.configureTestingModule({ providers: [provideHeaderOptions({ appearance: false })] });

    const { fixture, root } = await render();

    find<HTMLButtonElement>(root, '.menu-button button').click();
    await settle(fixture);

    expect(root.querySelector('bx-appearance-menu, bx-theme-toggle, bx-theme-switcher')).toBeNull();
  });

  it('offers no appearance menu on a site pinned to light', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: SCHEME_PIN, useValue: 'light' }] });

    const { root } = await render();

    expect(root.querySelector('bx-appearance-menu')).toBeNull();
    expect(document.documentElement.getAttribute('data-scheme')).toBe('light');
  });
});

describe('toRem', () => {
  it('converts a measured px length to rem for the root font size', () => {
    expect(toRem(48, 16)).toBe('3rem');
    expect(toRem(30, 20)).toBe('1.5rem');
    expect(toRem(10, 0)).toBe('0.625rem');
  });
});
