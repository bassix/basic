import { type ThemeSource, type TokenBase } from '@basic/basics';

import defaultTokens from '../../../../../../../design/tokens.default.json';

import { themePreview } from './theme-preview';

const NO_SEEDS = { primary: '', secondary: '', tertiary: '' };

function fixture(): ThemeSource {
  const base = JSON.parse(JSON.stringify(defaultTokens)) as TokenBase;
  const indigo = base.themes.indigo;

  if (indigo === undefined) {
    throw new Error('the token file declares no Indigo theme');
  }

  base.themes.basic.surface = { light: '#fafafa', dark: '#101010' };
  indigo.surface = { light: '#eeeeff', dark: '#181828' };

  return { base, pairs: [] };
}

function declarationsOf(css: string, scheme: 'light' | 'dark'): Map<string, string> {
  const selector = `[data-settings-preview="${scheme}"]`;
  const open = css.indexOf(`${selector}{`);

  if (open === -1) {
    throw new Error(`the preview CSS has no block ${selector}`);
  }

  const close = css.indexOf('}', open);

  if (close === -1) {
    throw new Error(`the block ${selector} of the preview CSS is not closed`);
  }

  const declarations = new Map<string, string>();

  for (const part of css.slice(open + selector.length + 1, close).split(';')) {
    const colon = part.indexOf(':');

    if (colon > 0) {
      declarations.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
    }
  }

  return declarations;
}

describe('themePreview theme selection', () => {
  it('previews the surface of the selected theme in each scheme', () => {
    const basic = themePreview(fixture(), 'basic', NO_SEEDS, null);
    const indigo = themePreview(fixture(), 'indigo', NO_SEEDS, null);

    if (basic === null) {
      throw new Error('themePreview returned no preview for the Basic theme');
    }

    if (indigo === null) {
      throw new Error('themePreview returned no preview for the Indigo theme');
    }

    const basicLight = declarationsOf(basic.css, 'light');
    const basicDark = declarationsOf(basic.css, 'dark');
    const indigoLight = declarationsOf(indigo.css, 'light');
    const indigoDark = declarationsOf(indigo.css, 'dark');

    expect(basicLight.get('--bx-surface')).toBe('#fafafa');
    expect(basicDark.get('--bx-surface')).toBe('#101010');
    expect(indigoLight.get('--bx-surface')).toBe('#eeeeff');
    expect(indigoDark.get('--bx-surface')).toBe('#181828');

    expect(basicLight.get('color-scheme')).toBe('light');
    expect(basicDark.get('color-scheme')).toBe('dark');
    expect(indigoLight.get('color-scheme')).toBe('light');
    expect(indigoDark.get('color-scheme')).toBe('dark');
  });
});
