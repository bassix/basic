import { DOCUMENT } from '@angular/common';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import {
  LANGUAGE_COOKIE,
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  defineLocales,
  type Locale,
} from '@basic/i18n';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { CoreTexts } from '../../testing/core-texts';
import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';

import { LanguageMenu } from './language-menu';

async function render(
  active: Locale,
): Promise<{ fixture: ComponentFixture<LanguageMenu>; root: HTMLElement }> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        {
          path: ':lang',
          children: [
            { path: '', children: [] },
            { path: 'legal', children: [] },
          ],
        },
      ]),
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: CoreTexts,
      }),
    ],
  });
  await firstValueFrom(TestBed.inject(TranslocoService).load('en'));
  const fixture = TestBed.createComponent(LanguageMenu);

  fixture.componentRef.setInput('active', active);
  await settle(fixture);
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

const links = (root: HTMLElement): HTMLAnchorElement[] =>
  Array.from(root.querySelectorAll<HTMLAnchorElement>('a'));

afterEach(() => {
  document.body.replaceChildren();
  document.cookie = `${LANGUAGE_COOKIE}=; Path=/; Max-Age=0`;
});

describe('LanguageMenu', () => {
  it.each(['http:', 'https:'])(
    'writes language attributes for %s through the control',
    async protocol => {
      const doc = new Proxy(document, {
        get(target, property): unknown {
          if (property === 'location') return new URL(`${protocol}//localhost/`);
          const value: unknown = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, property, value): boolean {
          return Reflect.set(target, property, value, target);
        },
      });
      TestBed.overrideProvider(DOCUMENT, { useValue: doc });
      const write = jest.spyOn(document, 'cookie', 'set').mockImplementation(() => undefined);
      try {
        const { fixture, root } = await render('en');
        find<HTMLButtonElement>(root, 'button.trigger').click();
        await settle(fixture);
        find<HTMLAnchorElement>(root, 'a[lang="de"]').click();
        await settle(fixture);
        expect(find<HTMLButtonElement>(root, 'button.trigger').getAttribute('aria-expanded')).toBe(
          'false',
        );
        expect(write).toHaveBeenCalledWith(
          `bx_lang=de; Path=/; Max-Age=31536000; SameSite=Lax${protocol === 'https:' ? '; Secure' : ''}`,
        );
      } finally {
        write.mockRestore();
      }
    },
  );

  it('offers exactly the configured subset without English', async () => {
    const locales = [...SUPPORTED_LOCALES];
    const defaultLocale = DEFAULT_LOCALE;
    try {
      defineLocales({ locales: ['de', 'fr'], defaultLocale: 'de' });
      const root = (await render('de')).root;
      expect([...root.querySelectorAll('a')].map(link => link.getAttribute('hreflang'))).toEqual([
        'de',
        'fr',
      ]);
    } finally {
      defineLocales({ locales, defaultLocale });
    }
  });

  it('renders no language control for a German-only site', async () => {
    const locales = [...SUPPORTED_LOCALES];
    const defaultLocale = DEFAULT_LOCALE;
    try {
      defineLocales({ locales: ['de'], defaultLocale: 'de' });
      const root = (await render('de')).root;
      expect(root.querySelector('nav, button, a')).toBeNull();
    } finally {
      defineLocales({ locales, defaultLocale });
    }
  });

  it('is a menu button named "Language" that shows the language icon and the current code', async () => {
    const { root } = await render('de');
    const button = find<HTMLButtonElement>(root, 'button.trigger');

    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(find(root, '.label').textContent).toBe('Language');
    expect(find(root, '.text').textContent).toBe('DE');
    expect(button.querySelector('bx-icon svg')).not.toBeNull();
  });

  it('lists the seven languages by native name as links with hreflang, lang and aria-current', async () => {
    const { root } = await render('pl');

    expect(links(root).map(link => link.textContent.trim())).toEqual([
      'English',
      'Deutsch',
      'Polski',
      'Français',
      'Español',
      'Nederlands',
      'Italiano',
    ]);
    expect(links(root).map(link => link.getAttribute('href'))).toEqual([
      '/en',
      '/de',
      '/pl',
      '/fr',
      '/es',
      '/nl',
      '/it',
    ]);
    expect(links(root).map(link => link.getAttribute('hreflang'))).toEqual(
      links(root).map(link => link.getAttribute('lang')),
    );
    expect(links(root).map(link => link.getAttribute('aria-current'))).toEqual([
      null,
      null,
      'true',
      null,
      null,
      null,
      null,
    ]);
    expect(links(root).map(link => link.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'true',
      'false',
      'false',
      'false',
      'false',
    ]);
    expect(links(root).every(link => link.getAttribute('role') === 'menuitemradio')).toBe(true);
  });

  it('lists the languages of the order option first and the others after them', async () => {
    const { fixture, root } = await render('de');

    fixture.componentRef.setInput('order', ['it', 'nl']);
    await settle(fixture);

    expect(
      Array.from(root.querySelectorAll('a[hreflang]'))
        .map(a => a.getAttribute('hreflang'))
        .slice(0, 3),
    ).toEqual(['it', 'nl', 'en']);
  });

  it('keeps the sub-path, the query and the fragment of the page in every link', async () => {
    const { fixture, root } = await render('en');

    await TestBed.inject(Router).navigateByUrl('/en/legal?x=1#top');
    await settle(fixture);

    expect(links(root).map(link => link.getAttribute('href'))).toEqual([
      '/en/legal?x=1#top',
      '/de/legal?x=1#top',
      '/pl/legal?x=1#top',
      '/fr/legal?x=1#top',
      '/es/legal?x=1#top',
      '/nl/legal?x=1#top',
      '/it/legal?x=1#top',
    ]);
  });

  it('opens to the left of the button by default and to the right with align="start"', async () => {
    const { fixture, root } = await render('en');

    expect(find(root, '[role="menu"]').classList.contains('end')).toBe(true);

    fixture.componentRef.setInput('align', 'start');
    await settle(fixture);

    expect(find(root, '[role="menu"]').classList.contains('end')).toBe(false);
  });

  it('remembers the choice in the language cookie and closes the menu', async () => {
    const { fixture, root } = await render('en');
    const button = find<HTMLButtonElement>(root, 'button.trigger');

    button.click();
    await settle(fixture);

    expect(button.getAttribute('aria-expanded')).toBe('true');

    links(root)[1]?.click();
    await settle(fixture);

    expect(document.cookie).toContain(`${LANGUAGE_COOKIE}=de`);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });
});
