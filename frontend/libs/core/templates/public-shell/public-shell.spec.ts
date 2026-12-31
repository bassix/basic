import { provideHttpClient, withFetch } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { OperatorApi, OriginRefusal, SessionApi, SiteApi, maskContact } from '@basic/api';
import { AppearanceMenu, ContactLink, LanguageSwitch, Navigation } from '@basic/components';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import {
  AccountEntry,
  CookieSettingsLink,
  LegalNavigation,
  Logo,
  NavigationOverlay,
  OperatorBlock,
  PUBLIC_SHELL,
  PublicShell,
  shellLinks,
} from '@basic/templates';
import { TranslocoPipe, TranslocoService, provideTransloco } from '@jsverse/transloco';
import { firstValueFrom, of } from 'rxjs';

import { CoreTexts } from '../../testing/core-texts';
import { polyfillDialog } from '../../testing/dialog';
import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { shellFixture } from '../../testing/shell-fixture';
import { shellProblems } from '../../testing/shell-obligations';

@Component({
  imports: [PublicShell],
  template: `<bx-public-shell
    siteName="Ada Studio"
    locale="en"
    [focused]="focused()"
    [navItems]="[{ labelKey: 'shell.home', path: '' }]"
    ><p id="page">Page content</p></bx-public-shell
  >`,
})
class Host {
  public readonly focused = signal(false);
}

/** Minimal composition fixture: it reuses controls and leaves their layout to the project. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AccountEntry,
    AppearanceMenu,
    Logo,
    Navigation,
    NavigationOverlay,
    LanguageSwitch,
    TranslocoPipe,
  ],
  selector: 'bx-fixture-header',
  template: `<header>
    {{ shell.siteName() }}
    <bx-logo [label]="shell.siteName()" />
    @if (!shell.focused()) {
      <bx-navigation [label]="'shell.navLabel' | transloco" [items]="shell.navigationItems() ?? links()" />
      <button #opener type="button" (click)="overlay.show(opener)">{{ 'shell.menuOpen' | transloco }}</button>
      <bx-navigation-overlay #overlay [items]="shell.navigationItems() ?? links()">
        <bx-language-switch [active]="shell.locale()" />
      </bx-navigation-overlay>
      <bx-account-entry [locale]="shell.locale()" />
    }
    <bx-language-switch [active]="shell.locale()" />
    <bx-appearance-menu>
      <span appearance-label>{{ 'appearance.label' | transloco }}</span>
      <span appearance-icon aria-hidden="true">◐</span>
    </bx-appearance-menu>
  </header>`,
})
class ReplacementHeader {
  protected readonly shell = inject(PUBLIC_SHELL);
  protected readonly links = shellLinks(this.shell.navItems, this.shell.locale);
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LegalNavigation, CookieSettingsLink, LanguageSwitch, OperatorBlock, ContactLink],
  selector: 'bx-fixture-footer',
  template: `<footer>
    {{ shell.siteName() }}
    <bx-legal-navigation />
    <bx-cookie-settings-link />
    <bx-language-switch [active]="shell.locale()" />
    <bx-operator-block columns [hiddenColumns]="['contact']" />
    <bx-contact-link kind="phone" />
    <bx-contact-link kind="email" />
  </footer>`,
})
class ReplacementFooter {
  protected readonly shell = inject(PUBLIC_SHELL);
}

describe('PublicShell', () => {
  beforeAll(polyfillDialog);

  it('shows the shared notice after an origin refusal', async () => {
    const { fixture } = await shellFixture();
    TestBed.inject(OriginRefusal).record();
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('bx-origin-refusal-notice [role="alert"]')).not.toBeNull();
  });

  it('composes the public exports with masked contact lines, appearance slots and a working mobile overlay', async () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: OperatorApi,
          useValue: {
            get: () =>
              of({
                legalName: 'Ada Studio',
                address: {
                  street: 'Example Street',
                  houseNumber: '7',
                  city: 'Berlin',
                  postalCode: '10115',
                  countryCode: 'DE',
                },
                contacts: {
                  email: maskContact('email', 'public@example.invalid'),
                  phone: maskContact('phone', '+49 30 5550123'),
                },
              }),
          },
        },
        {
          provide: SiteApi,
          useValue: { get: () => of({ account: { headerLink: true }, modules: [] }) },
        },
        {
          provide: SessionApi,
          useValue: { get: () => of({ authenticated: false }), me: () => of(null) },
        },
      ],
    });
    const { fixture } = await shellFixture(
      { component: ReplacementHeader },
      { component: ReplacementFooter },
    );
    const root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    expect(root.querySelector('bx-logo svg, bx-logo img')).not.toBeNull();
    expect(find(root, 'header bx-account-entry a').getAttribute('href')).toBe(
      '/admin/login?lang=en',
    );
    expect(find(root, 'bx-operator-block address').textContent).toContain('Example Street 7');
    expect(find(root, 'bx-contact-link[data-kind="email"] a').getAttribute('href')).toBe(
      'mailto:public@example.invalid',
    );
    expect(find(root, 'bx-contact-link[data-kind="phone"] a').getAttribute('href')).toBe(
      'tel:+49305550123',
    );
    expect(find(root, '[appearance-icon]').textContent).toBe('◐');
    const opener = find(root, 'header > button');
    opener.click();
    await settle(fixture);
    const dialog = find<HTMLDialogElement>(root, 'bx-navigation-overlay dialog');
    expect(dialog.open).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(find(dialog, 'header button'));
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    await settle(fixture);
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(opener);
    opener.click();
    await settle(fixture);
    expect(dialog.open).toBe(true);
    fixture.componentRef.setInput('focused', true);
    await settle(fixture);
    expect(root.querySelector('bx-navigation-overlay, bx-account-entry')).toBeNull();
    expect(document.documentElement.style.overflow).toBe('');
    // The app layout owns the skip link; this shell supplies its single focusable target.
    expect(root.querySelectorAll('main#main')).toHaveLength(1);
    find(root, 'main#main').focus();
    expect(document.activeElement).toBe(root.querySelector('main#main'));
    fixture.destroy();
    root.remove();
  });
  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])('injects replacement header %s and footer %s independently', async (header, footer) => {
    const { fixture } = await shellFixture(
      { component: header ? ReplacementHeader : null },
      { component: footer ? ReplacementFooter : null },
    );
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelectorAll('bx-fixture-header')).toHaveLength(header ? 1 : 0);
    expect(root.querySelectorAll('bx-public-header')).toHaveLength(header ? 0 : 1);
    expect(root.querySelectorAll('bx-fixture-footer')).toHaveLength(footer ? 1 : 0);
    expect(root.querySelectorAll('bx-public-footer')).toHaveLength(footer ? 0 : 1);
    expect(root.querySelectorAll('bx-cookie-notice-host')).toHaveLength(1);
    expect(
      shellProblems(root, {
        locale: 'en',
        locales: SUPPORTED_LOCALES,
        cookieSettings: TestBed.inject(TranslocoService).translate('consent.settings'),
      }),
    ).toEqual([]);
  });

  it('keeps replacement data live, fragments intact and focused navigation absent', async () => {
    const { fixture, eligible, open } = await shellFixture(
      { component: ReplacementHeader },
      { component: ReplacementFooter },
    );
    const root = fixture.nativeElement as HTMLElement;

    fixture.componentRef.setInput('siteName', 'Changed studio');
    fixture.componentRef.setInput('navigationItems', [
      { label: 'Contact section', href: '/en/contact?topic=test#contact-form' },
    ]);
    await settle(fixture);
    expect(root.querySelector('header')?.textContent).toContain('Changed studio');
    expect(root.querySelector('header nav a')?.getAttribute('href')).toBe(
      '/en/contact?topic=test#contact-form',
    );
    find(root, 'bx-cookie-settings-link button').click();
    expect(open).toHaveBeenCalledTimes(1);
    eligible.set(false);
    fixture.componentRef.setInput('focused', true);
    fixture.componentRef.setInput('locale', 'de');
    await settle(fixture);
    expect(root.querySelector('header bx-navigation')).toBeNull();
    expect(root.querySelector('header bx-navigation-overlay, header bx-account-entry')).toBeNull();
    expect(root.querySelector('bx-cookie-settings-link button')).toBeNull();
    expect(root.querySelector('footer a')?.getAttribute('href')).toBe('/de/impressum');
    expect(root.querySelector('main')?.getAttribute('id')).toBe('main');
  });

  it('wraps the page in the landmarks banner, navigation, main and contentinfo, content only in main', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withFetch()),
        provideHttpClientTesting(),
        provideRouter([]),
        provideTransloco({
          config: { availableLangs: ['en'], defaultLang: 'en' },
          loader: CoreTexts,
        }),
      ],
    });
    await firstValueFrom(TestBed.inject(TranslocoService).load('en'));
    const fixture = TestBed.createComponent(Host);

    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const main = find(root, 'main#main');

    expect(root.querySelectorAll('header, nav, main, footer').length).toBeGreaterThanOrEqual(4);
    expect(find(root, 'bx-public-header header')).not.toBeNull();
    expect(find(root, 'bx-public-footer footer')).not.toBeNull();
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(find(main, '#page').textContent).toBe('Page content');
    expect(root.querySelectorAll('main #page')).toHaveLength(1);
    fixture.componentInstance.focused.set(true);
    await settle(fixture);
    expect(
      root.querySelector('bx-public-header nav, bx-public-header bx-account-entry'),
    ).toBeNull();
    expect(root.querySelector('bx-public-header bx-language-menu')).not.toBeNull();
    expect(root.querySelector('bx-public-footer footer')).not.toBeNull();
  });
});
