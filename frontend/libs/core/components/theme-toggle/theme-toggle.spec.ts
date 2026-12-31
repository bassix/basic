import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TestBed } from '@angular/core/testing';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';

import { SCHEME_COOKIE } from './scheme';
import { ThemeToggle } from './theme-toggle';

function render(): {
  fixture: ReturnType<typeof TestBed.createComponent<ThemeToggle>>;
  button: HTMLButtonElement;
} {
  TestBed.configureTestingModule({
    providers: [provideTransloco({ config: { availableLangs: ['en'] } })],
  });

  const fixture = TestBed.createComponent(ThemeToggle);

  fixture.detectChanges();

  const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button');

  if (!button) {
    throw new Error('the toggle renders no button');
  }

  return { fixture, button };
}

afterEach(() => {
  document.cookie = `${SCHEME_COOKIE}=; Path=/; Max-Age=0`;
  document.documentElement.removeAttribute('data-scheme');
  document.documentElement.removeAttribute('style');
});

describe('ThemeToggle', () => {
  it('is a real button of type button that is not pressed in the light theme', () => {
    const { button } = render();

    expect(button.tagName).toBe('BUTTON');
    expect(button.type).toBe('button');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.textContent).toContain('theme.label');
    expect(button.textContent).toContain('theme.off');
  });

  it('presses and releases on click: aria-pressed, state text, data-scheme on html and cookie', () => {
    const { fixture, button } = render();

    button.click();
    fixture.detectChanges();

    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.textContent).toContain('theme.on');
    expect(document.documentElement.getAttribute('data-scheme')).toBe('dark');
    expect(document.cookie).toContain(`${SCHEME_COOKIE}=dark`);

    button.click();
    fixture.detectChanges();

    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(document.documentElement.getAttribute('data-scheme')).toBe('light');
    expect(document.cookie).toContain(`${SCHEME_COOKIE}=light`);
  });

  it('marks the state text compact only on request and keeps it in the DOM', () => {
    const { fixture, button } = render();
    const state = button.querySelector('.state');

    expect(state?.classList.contains('compact')).toBe(false);

    fixture.componentRef.setInput('compact', true);
    fixture.detectChanges();

    expect(state?.classList.contains('compact')).toBe(true);
    expect(state?.getAttribute('aria-hidden')).toBe('true');
    expect(button.textContent).toContain('theme.off');
  });

  it('marks the touch target only on request', () => {
    const { fixture } = render();
    const host = fixture.nativeElement as HTMLElement;

    expect(host.classList.contains('touch')).toBe(false);

    fixture.componentRef.setInput('touch', true);
    fixture.detectChanges();

    expect(host.classList.contains('touch')).toBe(true);
  });

  it('keeps one label while the state changes (a pressed button does not rename itself)', () => {
    const { fixture, button } = render();
    const label = (): string | undefined => button.querySelector('.label')?.textContent?.trim();
    const before = label();

    button.click();
    fixture.detectChanges();

    expect(label()).toBe(before);
  });

  it('is operable by keyboard because it is a native button (focusable, in the tab order)', () => {
    const { button } = render();

    expect(button.tabIndex).toBe(0);
    expect(button.disabled).toBe(false);
  });
});

describe('ThemeToggle texts', () => {
  const dir = join(__dirname, '..', '..', 'i18n');
  const template = readFileSync(join(__dirname, 'theme-toggle.html'), 'utf8');
  const keys = [
    ...new Set([...template.matchAll(/'(theme\.[A-Za-z]+)'/g)].map(match => match[1] ?? '')),
  ];
  const lookup = (catalogue: unknown, key: string): unknown =>
    key
      .split('.')
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown> | undefined)?.[part],
        catalogue,
      );

  it('uses the keys label, on and off', () => {
    expect(keys.sort()).toEqual(['theme.label', 'theme.off', 'theme.on']);
  });

  it.each(SUPPORTED_LOCALES)('has every used key as a non-empty text in %s', locale => {
    const catalogue: unknown = JSON.parse(readFileSync(join(dir, locale, 'core.json'), 'utf8'));

    for (const key of keys) {
      const text = lookup(catalogue, key);

      expect(typeof text === 'string' && text.trim().length > 0).toBe(true);
    }
  });

  it('has a different label in each of the seven languages (none is a copy of English)', () => {
    const labels = SUPPORTED_LOCALES.map(locale =>
      lookup(JSON.parse(readFileSync(join(dir, locale, 'core.json'), 'utf8')), 'theme.label'),
    );

    expect(new Set(labels).size).toBe(SUPPORTED_LOCALES.length);
  });
});
