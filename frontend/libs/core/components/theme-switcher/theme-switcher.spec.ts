import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TestBed } from '@angular/core/testing';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';

import { itStarter } from '../../testing/starter-themes';
import { SCHEME_COOKIE } from '../theme-toggle/scheme';
import { THEMES, THEME_COOKIE } from '../theme-toggle/theme';

import { ThemeSwitcher } from './theme-switcher';

function render(): {
  fixture: ReturnType<typeof TestBed.createComponent<ThemeSwitcher>>;
  element: HTMLElement;
  radios: HTMLInputElement[];
} {
  TestBed.configureTestingModule({
    providers: [provideTransloco({ config: { availableLangs: ['en'] } })],
  });

  const fixture = TestBed.createComponent(ThemeSwitcher);

  fixture.detectChanges();

  const element = fixture.nativeElement as HTMLElement;

  return {
    fixture,
    element,
    radios: [...element.querySelectorAll<HTMLInputElement>('input[type="radio"]')],
  };
}

afterEach(() => {
  document.cookie = `${THEME_COOKIE}=; Path=/; Max-Age=0`;
  document.cookie = `${SCHEME_COOKIE}=; Path=/; Max-Age=0`;
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-scheme');
  document.documentElement.removeAttribute('style');
});

describe('ThemeSwitcher', () => {
  itStarter('is a fieldset with a legend and one native radio button per theme', () => {
    const { element, radios } = render();

    expect(element.querySelector('fieldset > legend')?.textContent).toContain(
      'theme.switcher.label',
    );
    expect(radios.map(radio => radio.value)).toEqual([...THEMES]);
    expect(new Set(radios.map(radio => radio.name)).size).toBe(1);
  });

  itStarter('paints the swatches with the seeds of the generated themes', () => {
    const { element } = render();
    const painted = [...element.querySelectorAll<HTMLElement>('label.option')].map(option =>
      [...option.querySelectorAll<HTMLElement>('.swatch')].map(swatch => swatch.style.color),
    );

    expect(painted).toHaveLength(THEMES.length);
    expect(new Set(painted.map(pair => pair.join())).size).toBe(THEMES.length);
    expect(painted.every(pair => pair.every(color => color !== ''))).toBe(true);
  });

  itStarter('gives every option a visible swatch pair and a name', () => {
    const { element } = render();
    const options = [...element.querySelectorAll('label.option')];

    expect(options).toHaveLength(THEMES.length);

    for (const option of options) {
      expect(option.querySelectorAll('.swatch')).toHaveLength(2);
      expect(option.querySelector('.name')?.textContent).toMatch(/theme\.switcher\.\w+/);
    }
  });

  itStarter('checks the active theme (the default without a cookie)', () => {
    const { radios } = render();

    expect(radios.filter(radio => radio.checked).map(radio => radio.value)).toEqual(['basic']);
  });

  itStarter('applies the theme and writes the cookie on change', () => {
    const { fixture, radios } = render();
    const indigo = radios.find(radio => radio.value === 'indigo');

    indigo?.click();
    fixture.detectChanges();

    expect(document.documentElement.getAttribute('data-theme')).toBe('indigo');
    expect(document.cookie).toContain(`${THEME_COOKIE}=indigo`);
    expect(indigo?.checked).toBe(true);
  });

  itStarter('gives two switchers on one page two separate radio groups', () => {
    const first = render();
    const second = TestBed.createComponent(ThemeSwitcher);

    second.detectChanges();

    const other = second.nativeElement as HTMLElement;

    expect(other.querySelector<HTMLInputElement>('input')?.name).not.toBe(first.radios[0]?.name);
  });

  itStarter(
    'keeps the names visible unless compact (compact hides them visually, not from assistive technology)',
    () => {
      const { fixture, element } = render();

      expect(element.querySelector('fieldset.compact')).toBeNull();

      fixture.componentRef.setInput('compact', true);
      fixture.detectChanges();

      expect(element.querySelector('fieldset.compact')).not.toBeNull();
      expect(element.querySelectorAll('.name')).toHaveLength(THEMES.length);
    },
  );
});

describe('ThemeSwitcher texts', () => {
  const dir = join(__dirname, '..', '..', 'i18n');
  const lookup = (catalogue: unknown, key: string): unknown =>
    key
      .split('.')
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown> | undefined)?.[part],
        catalogue,
      );

  it.each(SUPPORTED_LOCALES)('has the legend and every theme name as text in %s', locale => {
    const catalogue: unknown = JSON.parse(readFileSync(join(dir, locale, 'core.json'), 'utf8'));

    for (const key of ['label', ...THEMES].map(name => `theme.switcher.${name}`)) {
      const text = lookup(catalogue, key);

      expect(typeof text === 'string' && text.trim().length > 0).toBe(true);
    }
  });
});
