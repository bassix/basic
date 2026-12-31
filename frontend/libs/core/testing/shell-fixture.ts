import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { type Type, Injectable, isStandalone, reflectComponentType, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ConsentState } from '@basic/components';
import { type Locale } from '@basic/i18n';
import {
  LEGAL_LINKS,
  PublicShell,
  type FooterOptions,
  type HeaderOptions,
  provideFooterOptions,
  provideHeaderOptions,
} from '@basic/templates';
import {
  TranslocoService,
  type Translation,
  type TranslocoLoader,
  provideTransloco,
} from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { settle } from './settle';
import { availableShellElements, shellProblems } from './shell-obligations';

/** Core-only default; the public app supplies its loader to include project overrides. */
@Injectable()
class ShellTexts implements TranslocoLoader {
  public async getTranslation(locale: string): Promise<Translation> {
    const catalogue = (await import(`../i18n/${locale}/core.json`)) as { default: Translation };

    return catalogue.default;
  }
}

export function requireShellPart(component: Type<unknown> | null | undefined): void {
  if (component === null || component === undefined) return;
  const metadata = reflectComponentType(component);

  if (!isStandalone(component) || metadata === null) {
    throw new Error('Shell replacements must be standalone components');
  }
}

/** The actual shell with isolated HTTP; settings can change without clock or network dependencies. */
export async function shellFixture(
  header: Partial<HeaderOptions> = {},
  footer: FooterOptions = {},
  locale: Locale = 'en',
  loader: Type<TranslocoLoader> = ShellTexts,
): Promise<{
  fixture: ComponentFixture<PublicShell>;
  eligible: ReturnType<typeof signal<boolean>>;
  open: jest.Mock;
}> {
  requireShellPart(header.component);
  requireShellPart(footer.component);
  const eligible = signal(true);
  const open = jest.fn();

  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      provideHeaderOptions(header),
      provideFooterOptions(footer),
      {
        provide: ConsentState,
        useValue: { eligible, visible: signal(false), open },
      },
      provideTransloco({
        config: { availableLangs: [locale], defaultLang: locale },
        loader,
      }),
    ],
  });
  await firstValueFrom(TestBed.inject(TranslocoService).load(locale));
  const fixture = TestBed.createComponent(PublicShell);

  fixture.componentRef.setInput('siteName', 'Ada Studio');
  fixture.componentRef.setInput('locale', locale);
  fixture.componentRef.setInput('navItems', []);
  fixture.componentRef.setInput('legalLinks', LEGAL_LINKS);
  await settle(fixture);

  return { fixture, eligible, open };
}

/** The configured shell and negative fixtures use this same behavioural contract in every state. */
export async function shellConformance(
  context: Awaited<ReturnType<typeof shellFixture>>,
  locale: Locale,
  locales: readonly Locale[],
): Promise<string[]> {
  const { fixture, eligible, open } = context;
  const root = fixture.nativeElement as HTMLElement;
  const label = TestBed.inject(TranslocoService).translate('consent.settings');
  const problems: string[] = [];

  for (const focused of [false, true]) {
    fixture.componentRef.setInput('focused', focused);
    // Re-enable eligibility too: controls must work after settings change without a new shell.
    for (const enabled of [true, false, true]) {
      eligible.set(enabled);
      await settle(fixture);
      // LanguageMenu is an accepted alternative to inline links. Open only accessible language triggers.
      for (const trigger of availableShellElements(
        root,
        'button[aria-haspopup="menu"][aria-expanded="false"]',
      )) {
        const menu = Array.from(root.querySelectorAll('[id]')).find(
          element => element.id === trigger.getAttribute('aria-controls'),
        );
        if (menu?.querySelector('a[hreflang]')) {
          trigger.click();
          await settle(fixture);
        }
      }
      const state = focused ? 'focused' : 'ordinary';
      problems.push(
        ...shellProblems(root, { locale, locales, cookieSettings: enabled ? label : null }).map(
          problem => `${state}:${problem}`,
        ),
      );
      if (!enabled) continue;
      for (const control of availableShellElements(root, 'button:not(:disabled), a[href]').filter(
        element => element.textContent?.trim() === label,
      )) {
        open.mockClear();
        control.click();
        await settle(fixture);
        if (open.mock.calls.length !== 1) problems.push(`${state}:cookie-settings-reopen`);
      }
    }
  }
  return problems;
}
