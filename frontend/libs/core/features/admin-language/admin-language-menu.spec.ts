import { TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';

import { AdminLanguage } from './admin-language';
import { AdminLanguageMenu } from './admin-language-menu';
import { AdminTranslationLoader } from './admin-translation-loader';

async function render(): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({
        config: { availableLangs: ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).init();
  const fixture = TestBed.createComponent(AdminLanguageMenu);

  await settle(fixture);

  return fixture.nativeElement as HTMLElement;
}

afterEach(() => localStorage.clear());

describe('AdminLanguageMenu', () => {
  it('offers the seven languages by their own name as buttons, the active one checked', async () => {
    const root = await render();
    const items = Array.from(root.querySelectorAll<HTMLButtonElement>('button[bxMenuRadio]'));

    expect(items.map(item => item.textContent?.trim())).toEqual([
      'English',
      'Deutsch',
      'Polski',
      'Français',
      'Español',
      'Nederlands',
      'Italiano',
    ]);
    expect(items.map(item => item.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
      'false',
      'false',
    ]);
  });

  it('switches the admin language on a click', async () => {
    const root = await render();

    find(root, 'button[lang="pl"]').click();
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(TestBed.inject(AdminLanguage).locale()).toBe('pl');
    expect(document.documentElement.getAttribute('lang')).toBe('pl');
    expect(localStorage.getItem('bx_admin_lang')).toBe('pl');
  });

  it('selects Italian and marks the selected language for assistive technology', async () => {
    const root = await render();

    find(root, 'button[lang="it"]').click();
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(TestBed.inject(AdminLanguage).locale()).toBe('it');
    expect(document.documentElement.getAttribute('lang')).toBe('it');
    expect(find<HTMLButtonElement>(root, 'button[lang="it"]').getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(find(root, 'button[lang="it"]').textContent?.trim()).toBe('Italiano');
  });
});
