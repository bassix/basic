import { TestBed } from '@angular/core/testing';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { CoreTexts } from '../../testing/core-texts';
import { settle } from '../../testing/settle';
import { AppearanceMenu } from '../appearance-menu/appearance-menu';
import { SCHEME_COOKIE } from '../theme-toggle/scheme';
import { isTheme, readThemeCookie, THEME_COOKIE, THEMES } from '../theme-toggle/theme';
import { ThemeService } from '../theme-toggle/theme-service';

import { ThemeSwitcher } from './theme-switcher';

// A build-out with one brand (issue 1099): design/tokens.json declares `basic` only, so `yarn tokens:build` writes one theme
// to theme-swatches.json. The whole file runs against that list.
jest.mock('#theme-swatches', () => [{ id: 'basic', primary: '#0b2239', secondary: '#1d6fb8' }]);

afterEach(() => {
  document.body.replaceChildren();
  document.cookie = `${THEME_COOKIE}=; Path=/; Max-Age=0`;
  document.cookie = `${SCHEME_COOKIE}=; Path=/; Max-Age=0`;
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-scheme');
  document.documentElement.removeAttribute('style');
});

describe('a project with a single theme', () => {
  it('knows only the declared theme, whatever the starter offers', () => {
    expect(THEMES).toEqual(['basic']);
    expect(['basic', 'indigo', 'terracotta', 'sunset'].map(isTheme)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it('ignores a stored preference for a theme that no longer exists', () => {
    expect(readThemeCookie('bx_theme=terracotta')).toBeNull();
    expect(readThemeCookie('bx_theme=basic')).toBe('basic');
  });

  it('falls back to the default theme without an error when the cookie names a removed theme', () => {
    document.cookie = `${THEME_COOKIE}=sunset`;

    const theme = TestBed.inject(ThemeService);

    expect(theme.theme()).toBe('basic');
    expect(document.documentElement.getAttribute('data-theme')).toBe('basic');
  });

  it('shows no theme switcher: the light/dark toggle is the whole choice', () => {
    TestBed.configureTestingModule({
      providers: [provideTransloco({ config: { availableLangs: ['en'] } })],
    });

    const fixture = TestBed.createComponent(ThemeSwitcher);

    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('fieldset, input')).toBeNull();
    expect(element.textContent.trim()).toBe('');
  });

  it('offers only the scheme choice in the appearance menu', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideTransloco({
          config: { availableLangs: ['en'], defaultLang: 'en' },
          loader: CoreTexts,
        }),
      ],
    });
    await firstValueFrom(TestBed.inject(TranslocoService).load('en'));

    const fixture = TestBed.createComponent(AppearanceMenu);

    await settle(fixture);

    const root = fixture.nativeElement as HTMLElement;
    root.querySelector('button')?.click();
    await settle(fixture);
    const groups = Array.from(root.querySelectorAll('[role="group"]'));

    expect(groups).toHaveLength(1);
    expect(
      Array.from(groups[0]?.querySelectorAll('[role="menuitemradio"]') ?? []).map(item =>
        item.textContent.trim(),
      ),
    ).toEqual(['System', 'Light', 'Dark']);
    expect(root.querySelectorAll('.swatch')).toHaveLength(0);
  });
});
