import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { THEMES } from '@basic/components';

import { itStarter } from '../../../../libs/core/testing/starter-themes';

import { themeStyle } from './theme-style';

// The server block must say what tokens.css says: same selectors, same variables, same values.
const tokens = readFileSync(
  join(__dirname, '..', '..', '..', '..', 'libs', 'project', 'basics-generated', 'tokens.css'),
  'utf8',
);
const selector = (theme: string, scheme: string): string =>
  `html[data-theme="${theme}"][data-scheme="${scheme}"]`;

/** Declarations of the first rule with this selector as `name:value` strings. */
function declarations(css: string, rule: string): string[] {
  const start = Math.max(css.indexOf(`${rule}{`), css.indexOf(`${rule} {`));
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));

  return body
    .split(';')
    .map(part => part.replace(/\s*:\s*/, ':').trim())
    .filter(part => part.startsWith('color-scheme') || part.startsWith('--bx-'));
}

describe('themeStyle', () => {
  it.each(THEMES)('writes only the %s theme, exactly as tokens.css has it', theme => {
    for (const scheme of ['light', 'dark'] as const) {
      const css = themeStyle(theme, scheme);
      const expected = declarations(tokens, selector(theme, scheme));

      expect(expected.length).toBeGreaterThan(50);
      expect(
        css.startsWith(`${selector(theme, scheme)}{color-scheme:${scheme};--bx-primary:`),
      ).toBe(true);
      expect(css.split('{')).toHaveLength(2);
      expect(declarations(css, selector(theme, scheme))).toEqual(expected);
    }
  });

  itStarter('carries the colours of its own theme (indigo is not basic)', () => {
    expect(themeStyle('indigo', 'dark')).not.toBe(
      themeStyle('basic', 'dark').replaceAll('basic', 'indigo'),
    );
  });

  itStarter(
    'writes both schemes of the theme and no other theme when the scheme is unknown (system)',
    () => {
      const css = themeStyle('sunset', null);

      expect(css).toBe(`${themeStyle('sunset', 'light')}${themeStyle('sunset', 'dark')}`);
      expect(css).toContain('html[data-theme="sunset"][data-scheme="light"]{color-scheme:light;');
      expect(css).toContain('html[data-theme="sunset"][data-scheme="dark"]{color-scheme:dark;');
      expect(css).not.toContain('data-theme="basic"');
      expect(css).not.toContain('.dark');
    },
  );

  it('recolours the theme with the seeds of the site settings and keeps the selectors', () => {
    const plain = themeStyle('basic', 'light');
    const seeded = themeStyle('basic', 'light', { seeds: { primary: '#b91c1c' } });

    expect(seeded).not.toBe(plain);
    expect(
      seeded.startsWith(`${selector('basic', 'light')}{color-scheme:light;--bx-primary:`),
    ).toBe(true);
    expect(seeded.split('{')).toHaveLength(2);
    expect(themeStyle('basic', 'light', {})).toBe(plain);
  });

  it('adds the fonts of a typeface preset for every theme after the scheme rules', () => {
    const css = themeStyle('basic', null, { fontPreset: 'serif' });

    expect(css.startsWith(themeStyle('basic', null))).toBe(true);
    expect(css).toContain('html[data-theme]{--bx-font-heading:Georgia, "Times New Roman", serif;');
    expect(css).toContain('--bx-font-body:Georgia, "Times New Roman", serif;');
    expect(themeStyle('basic', 'dark', { fontPreset: 'system' })).toContain(
      'html[data-theme]{--bx-font-heading:system-ui,',
    );
  });

  it('keeps stored themes apart that differ only in malformed values', () => {
    const odd = themeStyle('basic', 'light', {
      seeds: { primary: '#111111|#222222' },
      fontPreset: 'serif',
    });
    const plain = themeStyle('basic', 'light', {
      seeds: { primary: '#111111', secondary: '#222222' },
      fontPreset: '|serif',
    });

    expect(odd).toBe(themeStyle('basic', 'light', { fontPreset: 'serif' }));
    expect(plain).not.toBe(odd);
    expect(plain).not.toContain('--bx-font-');
  });

  it('contains no markup that could end the style element', () => {
    expect(themeStyle('basic', null)).not.toMatch(/[<>]/);
  });
});
