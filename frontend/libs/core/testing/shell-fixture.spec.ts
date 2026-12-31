import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ConsentState, LanguageMenu } from '@basic/components';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, defineLocales } from '@basic/i18n';
import { CookieSettingsLink, LegalNavigation, PUBLIC_SHELL } from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { shellConformance, shellFixture } from './shell-fixture';
import { shellProblems } from './shell-obligations';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LanguageMenu],
  selector: 'bx-menu-shell-header',
  template: '<header><bx-language-menu [active]="shell.locale()" /></header>',
})
class MenuHeader {
  protected readonly shell = inject(PUBLIC_SHELL);
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-broken-menu-shell-header',
  template: `<header>
    <button type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="broken-languages">Languages</button>
    <div id="broken-languages" role="menu" hidden>
      @for (locale of locales; track locale) {
        <a [href]="'/' + locale" [hreflang]="locale">{{ locale }}</a>
      }
    </div>
  </header>`,
})
class BrokenMenuHeader {
  protected readonly locales = SUPPORTED_LOCALES;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LegalNavigation, CookieSettingsLink],
  selector: 'bx-composed-shell-footer',
  template: '<footer><bx-legal-navigation /><bx-cookie-settings-link /></footer>',
})
class ComposedFooter {}

/** Review reproduction: a correctly labelled focused-page button silently does nothing. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LegalNavigation, TranslocoPipe],
  selector: 'bx-broken-shell-footer',
  template: `<footer>
    <bx-legal-navigation />
    @if (consent.eligible()) {
      <button type="button" (click)="shell.focused() ? null : consent.open()">
        {{ 'consent.settings' | transloco }}
      </button>
    }
  </footer>`,
})
class BrokenFocusedFooter {
  protected readonly shell = inject(PUBLIC_SHELL);
  protected readonly consent = inject(ConsentState);
}

describe('shell conformance fixtures', () => {
  const locales = [...SUPPORTED_LOCALES];
  const defaultLocale = DEFAULT_LOCALE;

  afterEach(() => defineLocales({ locales, defaultLocale }));

  it('opens the documented LanguageMenu when it is the only language control', async () => {
    const context = await shellFixture({ component: MenuHeader }, { component: ComposedFooter });
    const root = context.fixture.nativeElement as HTMLElement;

    expect(shellProblems(root, { locale: 'en', locales, cookieSettings: null })).toEqual([
      'languages',
    ]);
    expect(await shellConformance(context, 'en', locales)).toEqual([]);
  });

  it('rejects a labelled no-op replacement in every eligible focused state', async () => {
    const context = await shellFixture(
      { component: MenuHeader },
      { component: BrokenFocusedFooter },
    );

    expect(await shellConformance(context, 'en', locales)).toEqual([
      'focused:cookie-settings-reopen',
      'focused:cookie-settings-reopen',
    ]);
  });

  it('rejects language destinations behind a no-op menu trigger', async () => {
    const context = await shellFixture(
      { component: BrokenMenuHeader },
      { component: ComposedFooter },
    );

    expect(await shellConformance(context, 'en', locales)).toEqual([
      'ordinary:languages',
      'ordinary:languages',
      'ordinary:languages',
      'focused:languages',
      'focused:languages',
      'focused:languages',
    ]);
  });

  it('loads German controls and accepts a single-language shell without a switch', async () => {
    defineLocales({ locales: ['de'], defaultLocale: 'de' });
    const context = await shellFixture(
      { component: MenuHeader },
      { component: ComposedFooter },
      'de',
    );

    expect(TestBed.inject(TranslocoService).translate('consent.settings')).toBe(
      'Cookie-Einstellungen',
    );
    expect((context.fixture.nativeElement as HTMLElement).querySelector('a[hreflang]')).toBeNull();
    expect(await shellConformance(context, 'de', ['de'])).toEqual([]);
  });
});
