import { type SettingsSeed } from '@basic/api';
import {
  type ContrastPair,
  contrastRatio,
  resolveSiteTheme,
  resolveTokens,
  type SchemeName,
  type ThemeSource,
  type TokenBase,
} from '@basic/basics';

import pairs from '../../../../../../../design/contrast-pairs.json';
import tokens from '../../../../../../../design/tokens.json';

import { themePreview } from './theme-preview';

const NO_SEEDS = { primary: '', secondary: '', tertiary: '' };

function source(change: (base: TokenBase) => void = () => undefined): ThemeSource {
  const base = JSON.parse(JSON.stringify(tokens)) as TokenBase;

  change(base);

  return { base, pairs: pairs as ContrastPair[] };
}

function blockDeclarations(css: string, selector: string): Map<string, string> {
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

function declarationOf(css: string, selector: string, name: string): string {
  const value = blockDeclarations(css, selector).get(name);

  if (value === undefined) {
    throw new Error(`${selector} has no ${name} declaration`);
  }

  return value;
}

describe('themePreview', () => {
  it('resolves the seeds like resolveTokens, for light and dark, as preview variables', () => {
    const preview = themePreview(source(), 'basic', { ...NO_SEEDS, primary: '#0f766e' }, null);
    const resolved = resolveTokens(
      source().base,
      { seed: { primary: '#0f766e' } },
      pairs as ContrastPair[],
    );

    expect(preview?.css).toContain(
      `[data-settings-preview="light"]{color-scheme:light;--bx-primary:${resolved.schemes.light['primary']?.hex}`,
    );
    expect(preview?.css).toContain(
      `[data-settings-preview="dark"]{color-scheme:dark;--bx-primary:${resolved.schemes.dark['primary']?.hex}`,
    );
  });

  it('keeps the theme colour for a seed that is still being typed', () => {
    expect(themePreview(source(), 'basic', { ...NO_SEEDS, primary: '#0f7' }, null)?.css).toBe(
      themePreview(source(), 'basic', NO_SEEDS, null)?.css,
    );
  });

  it('rates every seed against the page surface of both schemes with pass or fail', () => {
    const preview = themePreview(source(), 'basic', NO_SEEDS, null);
    const resolved = resolveTokens(source().base, {}, pairs as ContrastPair[]);
    const light = resolved.schemes.light;

    expect(preview?.seeds.map(item => [item.scheme, item.seed])).toEqual([
      ['light', 'primary'],
      ['light', 'secondary'],
      ['light', 'tertiary'],
      ['dark', 'primary'],
      ['dark', 'secondary'],
      ['dark', 'tertiary'],
    ]);
    expect(preview?.seeds[0]).toEqual({
      scheme: 'light',
      seed: 'primary',
      ratio: contrastRatio(light['primary']?.hex ?? '', light['surface']?.hex ?? ''),
      pass: contrastRatio(light['primary']?.hex ?? '', light['surface']?.hex ?? '') >= 4.5,
    });
  });

  it('names a corrected role with the contrast of its pair before and after (AK-32-02)', () => {
    const preview = themePreview(
      source(base => {
        // pinned to the pair that misses its contrast, so a build-out with a dark primary role stays green (#1225)
        base.roles.light['primary'] = { palette: 'primary', tone: 40 };
        base.roles.light['on-primary'] = { palette: 'primary', tone: 80 };
      }),
      'basic',
      NO_SEEDS,
      null,
    );
    const [correction] = preview?.corrections ?? [];

    expect(correction).toMatchObject({
      scheme: 'light',
      role: 'on-primary',
      pair: 'on-primary on primary',
    });
    expect(correction?.before).toBeLessThan(4.5);
    expect(correction?.after).toBeGreaterThanOrEqual(4.5);
  });

  it('writes the typeface of a preset into the preview', () => {
    const css = themePreview(source(), 'basic', NO_SEEDS, 'serif')?.css ?? '';

    expect(css).toContain('--bx-font-heading:Georgia, "Times New Roman", serif');
    expect(css).toContain('--bx-font-body:Georgia, "Times New Roman", serif');
  });

  it('is null when the colours cannot reach the contrast of a pair', () => {
    const impossible = source(base => {
      base.roles.light['on-primary'] = { palette: 'primary', tone: 50 };
      base.roles.light['primary'] = { palette: 'primary', tone: 50 };
    });

    expect(
      themePreview(
        { ...impossible, pairs: [{ ...pairs[0], minRatio: 21 } as ContrastPair] },
        'basic',
        NO_SEEDS,
        null,
      ),
    ).toBeNull();
  });

  it('checks all six seed rows against the reference roles of resolveSiteTheme', () => {
    const src = source();
    const preview = themePreview(src, 'basic', NO_SEEDS, null);
    const reference = resolveSiteTheme(
      src.base,
      'basic',
      { seeds: NO_SEEDS, fontPreset: null },
      src.pairs,
    );
    const rows: readonly (readonly [SchemeName, SettingsSeed])[] = [
      ['light', 'primary'],
      ['light', 'secondary'],
      ['light', 'tertiary'],
      ['dark', 'primary'],
      ['dark', 'secondary'],
      ['dark', 'tertiary'],
    ];

    if (preview === null) {
      throw new Error('the complete tokens must give a preview');
    }

    expect(preview.seeds).toHaveLength(rows.length);
    expect(preview.seeds.map(row => [row.scheme, row.seed])).toEqual(rows);

    for (const [index, [scheme, seed]] of rows.entries()) {
      const row = preview.seeds[index];
      const role = reference.schemes[scheme][seed];
      const surface = reference.schemes[scheme]['surface'];

      if (row === undefined || role === undefined || surface === undefined) {
        throw new Error(`no preview row or reference role for ${scheme} ${seed}`);
      }

      const ratio = contrastRatio(role.hex, surface.hex);

      expect(row.ratio).toBeCloseTo(ratio);
      expect(row.pass).toBe(ratio >= 4.5);
    }
  });

  it('keeps seeds, corrections and the mono font when a preset replaces heading and body', () => {
    const src = source();
    const baseline = themePreview(src, 'basic', NO_SEEDS, null);
    const system = themePreview(src, 'basic', NO_SEEDS, 'system');
    const serif = themePreview(src, 'basic', NO_SEEDS, 'serif');

    if (baseline === null || system === null || serif === null) {
      throw new Error('every font choice must give a preview');
    }

    expect(system.seeds).toEqual(baseline.seeds);
    expect(system.corrections).toEqual(baseline.corrections);
    expect(serif.seeds).toEqual(baseline.seeds);
    expect(serif.corrections).toEqual(baseline.corrections);

    const systemStack = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const serifStack = 'Georgia, "Times New Roman", serif';
    const selectors = ['[data-settings-preview="light"]', '[data-settings-preview="dark"]'];

    for (const selector of selectors) {
      const mono = declarationOf(baseline.css, selector, '--bx-font-mono');

      expect(mono).not.toBe('');
      expect(declarationOf(system.css, selector, '--bx-font-heading')).toBe(systemStack);
      expect(declarationOf(system.css, selector, '--bx-font-body')).toBe(systemStack);
      expect(declarationOf(serif.css, selector, '--bx-font-heading')).toBe(serifStack);
      expect(declarationOf(serif.css, selector, '--bx-font-body')).toBe(serifStack);
      expect(declarationOf(system.css, selector, '--bx-font-mono')).toBe(mono);
      expect(declarationOf(serif.css, selector, '--bx-font-mono')).toBe(mono);
    }
  });

  it('gives the same preview for repeated calls and leaves source and seeds untouched', () => {
    const src = source();
    const seeds = { ...NO_SEEDS };
    const sourceBefore = JSON.stringify(src);
    const seedsBefore = JSON.stringify(seeds);
    const baseline = themePreview(src, 'basic', seeds, null);

    if (baseline === null) {
      throw new Error('the baseline must give a preview');
    }

    themePreview(src, 'basic', seeds, 'serif');
    themePreview(src, 'basic', seeds, 'system');
    const again = themePreview(src, 'basic', seeds, null);

    expect(again).toEqual(baseline);
    expect(JSON.stringify(src)).toBe(sourceBefore);
    expect(JSON.stringify(seeds)).toBe(seedsBefore);
  });
});
