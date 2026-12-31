import pairsJson from '../../../../design/contrast-pairs.json';
import tokensJson from '../../../../design/tokens.default.json';

import { resolveTheme } from './resolve.ts';
import {
  FONT_PRESETS,
  FONT_SELECTOR,
  hasSiteTheme,
  resolveSiteTheme,
  siteOverrides,
  siteThemeRules,
  themeBlock,
} from './site-theme.ts';
import { fontDeclarations, schemeRule } from './theme-css.ts';
import type { ContrastPair, TokenBase } from './types.ts';

const base = tokensJson as unknown as TokenBase;
const pairs = pairsJson as ContrastPair[];
const source = { base, pairs };
const NO_SEEDS = { primary: null, secondary: null, tertiary: null };
const fontsOf = (rule: string): Record<string, string> =>
  Object.fromEntries(
    [...rule.matchAll(/(--bx-font-[a-z]+):([^;}]+)/g)].map(([, name = '', value = '']) => [
      name,
      value,
    ]),
  );

describe('the theme contract of the site settings', () => {
  it('turns well-formed seeds and a known preset into the override, and ignores everything else', () => {
    expect(
      siteOverrides({
        seeds: { primary: '#B91C1C', secondary: 'red', tertiary: null },
        fontPreset: 'serif',
      }),
    ).toEqual({
      seed: { primary: '#B91C1C' },
      font: {
        heading: { family: 'Georgia', fallbacks: ['Times New Roman', 'serif'] },
        body: { family: 'Georgia', fallbacks: ['Times New Roman', 'serif'] },
      },
    });
    expect(siteOverrides({ seeds: NO_SEEDS, fontPreset: 'comic' })).toEqual({ seed: {}, font: {} });
    expect(siteOverrides({})).toEqual({ seed: {}, font: {} });
    expect(siteOverrides({ seeds: null, fontPreset: 'system' }).seed).toEqual({});
    // a key that is no site seed never reaches the resolver (it would throw)
    const odd = { seeds: { neutral: '#123456' } as never, fontPreset: null };

    expect(siteOverrides(odd)).toEqual({ seed: {}, font: {} });
    expect(() => resolveSiteTheme(base, 'basic', odd, pairs)).not.toThrow();
  });

  it('says whether the stored theme changes anything against the token file', () => {
    expect(hasSiteTheme({ seeds: NO_SEEDS, fontPreset: null })).toBe(false);
    expect(hasSiteTheme({ seeds: { primary: '#12345' }, fontPreset: 'comic' })).toBe(false);
    expect(hasSiteTheme({ seeds: { tertiary: '#4f46e5' } })).toBe(true);
    expect(hasSiteTheme({ fontPreset: 'system' })).toBe(true);
  });

  it('resolves like the token library with the override, contrast correction included', () => {
    const site = { seeds: { primary: '#0f766e' }, fontPreset: 'serif' };

    expect(resolveSiteTheme(base, 'indigo', site, pairs)).toEqual(
      resolveTheme(base, 'indigo', siteOverrides(site), pairs),
    );
  });

  it.each(FONT_PRESETS)(
    'gives the %s preset to heading and body and keeps mono and the colours',
    preset => {
      const plain = resolveSiteTheme(base, 'basic', {}, pairs);
      const tokens = resolveSiteTheme(base, 'basic', { fontPreset: preset }, pairs);

      expect(tokens.font.heading).toEqual(tokens.font.body);
      expect(tokens.font.body).not.toEqual(plain.font.body);
      expect(tokens.font.mono).toEqual(plain.font.mono);
      expect(tokens.schemes).toEqual(plain.schemes);
    },
  );

  it('writes both schemes with the selectors of tokens.css and the fonts for every theme', () => {
    const site = { seeds: { primary: '#9d174d' }, fontPreset: 'serif' };
    const rules = siteThemeRules(source, 'sunset', site);
    const tokens = resolveSiteTheme(base, 'sunset', site, pairs);

    expect(rules.light).toBe(schemeRule(tokens, 'light'));
    expect(rules.dark).toBe(schemeRule(tokens, 'dark'));
    expect(rules.font.startsWith(`${FONT_SELECTOR}{`)).toBe(true);
    expect(fontsOf(rules.font)).toEqual({
      '--bx-font-accent': 'Georgia, "Times New Roman", serif',
      '--bx-font-heading': 'Georgia, "Times New Roman", serif',
      '--bx-font-body': 'Georgia, "Times New Roman", serif',
      '--bx-font-mono': Object.fromEntries(fontDeclarations(tokens))['--bx-font-mono'],
    });
    expect(`${rules.light}${rules.dark}${rules.font}`).not.toMatch(/[<>]/);
  });

  it('writes no font rule without a preset, so the fonts of tokens.css apply', () => {
    const rules = siteThemeRules(source, 'basic', { seeds: { primary: '#9d174d' } });

    expect(rules.font).toBe('');
    expect(rules.light).toContain('--bx-primary:');
  });

  it('writes the system preset as system fonts only', () => {
    expect(fontsOf(siteThemeRules(source, 'basic', { fontPreset: 'system' }).font)).toMatchObject({
      '--bx-font-heading': 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      '--bx-font-body': 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    });
  });

  it('writes one scheme with the fonts under another selector for the preview', () => {
    const tokens = resolveSiteTheme(base, 'basic', { fontPreset: 'serif' }, pairs);
    const block = themeBlock('[data-settings-preview="dark"]', tokens, 'dark');

    expect(block.startsWith('[data-settings-preview="dark"]{color-scheme:dark;--bx-primary:')).toBe(
      true,
    );
    expect(fontsOf(block)['--bx-font-body']).toBe('Georgia, "Times New Roman", serif');
  });
});
