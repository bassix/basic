/** @jest-environment node */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type Logger, compile, compileString } from 'sass';

import pairsJson from '../../../../design/contrast-pairs.json';
import tokensJson from '../../../../design/tokens.json';

import { resolveTokens } from './resolve.ts';
import type { ContrastPair, SchemeName, TokenBase } from './types.ts';

// R-93-05: Angular Material shows the same values as the utilities. The generated material-theme.scss (yarn
// tokens:build, which `yarn test` runs first) is compiled with Sass and every `--mat-sys-<role>` is compared with the
// `--bx-<role>` of tokens.css, once per scheme, and with the colour that resolveTokens computes for the role.
const frontend = join(__dirname, '..', '..', '..');
const generated = join(frontend, 'libs', 'project', 'basics-generated');
const resolved = resolveTokens(tokensJson as unknown as TokenBase, {}, pairsJson as ContrastPair[]);
const schemes: SchemeName[] = ['light', 'dark'];

const warnings: string[] = [];
const logger: Logger = {
  warn: (message: string) => void warnings.push(message),
  debug: () => undefined,
};
const loadPaths = [join(frontend, 'node_modules')];

/** Last declaration of every custom property, as the cascade sees it (mat.theme() defaults come first). */
function declarations(css: string, prefix: string): Map<string, string> {
  const found = new Map<string, string>();

  for (const match of css.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    const [, name = '', value = ''] = match;

    if (name.startsWith(prefix)) {
      found.set(name, value.trim());
    }
  }

  return found;
}

/** Variables of tokens.css for a scheme: the `:root` block (foundations), overlaid with the rule of the Basic theme. */
function bxVariables(scheme: SchemeName): Map<string, string> {
  const css = readFileSync(join(generated, 'tokens.css'), 'utf8');
  const block = (selector: string): string => {
    const start = css.indexOf(`${selector} {`);

    return css.slice(start, css.indexOf('}', start));
  };
  const vars = declarations(block(':root'), '--bx-');

  declarations(block(`html[data-theme="basic"][data-scheme="${scheme}"]`), '--bx-').forEach(
    (value, name) => vars.set(name, value),
  );

  return vars;
}

const mat = declarations(
  compile(join(generated, 'material-theme.scss'), { loadPaths, logger }).css,
  '--mat-sys-',
);

// What Material itself emits for a theme: names and, for colours, the `light-dark()` marker.
const probe = declarations(
  compileString(
    `@use '@angular/material' as mat;
     html { @include mat.theme((color: mat.$azure-palette, typography: Jost, density: 0)); }`,
    { loadPaths, logger },
  ).css,
  '--mat-sys-',
);
const materialColors = [...probe]
  .filter(([, value]) => value.startsWith('light-dark('))
  .map(([name]) => name);

/** Differences between `--mat-sys-<role>` and `--bx-<role>` for every colour role of Material and both schemes. */
function roleMismatches(
  theme: Map<string, string>,
  variables: (scheme: SchemeName) => Map<string, string> = bxVariables,
): string[] {
  const problems: string[] = [];

  for (const scheme of schemes) {
    const vars = variables(scheme);

    for (const sys of materialColors) {
      const role = sys.replace('--mat-sys-', '');
      const expected = resolved.schemes[scheme][role]?.hex;
      const value = theme.get(sys);
      const bx = value?.match(/^var\((--bx-[\w-]+)\)$/)?.[1];

      if (bx !== `--bx-${role}`) {
        problems.push(`${scheme} ${sys}: ${value ?? 'missing'}, expected var(--bx-${role})`);
      } else if (expected === undefined || vars.get(bx) !== expected) {
        problems.push(`${scheme} ${sys}: ${bx} is ${vars.get(bx)}, resolveTokens says ${expected}`);
      }
    }
  }

  return problems;
}

describe('material-theme.scss', () => {
  it('compiles without Sass warnings', () => {
    expect(warnings).toEqual([]);
  });

  it('sees the Material colour roles in the probe', () => {
    expect(materialColors.length).toBeGreaterThanOrEqual(49);
    expect(materialColors).toContain('--mat-sys-surface-container-lowest');
    expect(materialColors).toContain('--mat-sys-inverse-primary');
    expect(materialColors).toContain('--mat-sys-surface-tint');
  });

  it('maps every colour role to var(--bx-<role>) with the value of resolveTokens in light and dark', () => {
    expect(roleMismatches(mat)).toEqual([]);
  });

  it('fails when one role points at another', () => {
    const mutated = new Map(mat).set('--mat-sys-on-primary', 'var(--bx-on-secondary)');

    expect(roleMismatches(mutated)).toEqual([
      'light --mat-sys-on-primary: var(--bx-on-secondary), expected var(--bx-on-primary)',
      'dark --mat-sys-on-primary: var(--bx-on-secondary), expected var(--bx-on-primary)',
    ]);
  });

  it('fails when tokens.css holds another colour than resolveTokens computes', () => {
    const stale = (scheme: SchemeName): Map<string, string> =>
      new Map(bxVariables(scheme)).set('--bx-surface-container', '#123456');

    expect(roleMismatches(mat, stale)).toEqual([
      expect.stringContaining(
        'light --mat-sys-surface-container: --bx-surface-container is #123456',
      ),
      expect.stringContaining(
        'dark --mat-sys-surface-container: --bx-surface-container is #123456',
      ),
    ]);
  });

  it('covers every variable Material emits; only the state layer opacities keep the Material values', () => {
    const open = [...probe.keys()].filter(name => !mat.get(name)?.includes('var('));

    expect(open.sort()).toEqual(
      [
        '--mat-sys-dragged-state-layer-opacity',
        '--mat-sys-focus-state-layer-opacity',
        '--mat-sys-hover-state-layer-opacity',
        '--mat-sys-pressed-state-layer-opacity',
      ].sort(),
    );
    expect([...mat.keys()].filter(name => !probe.has(name))).toEqual([]);
  });

  it('reads the two palette values Material components use directly from the palettes', () => {
    const vars = bxVariables('light');

    expect(vars.get('--bx-palette-neutral-10')).toBe(resolved.palettes['neutral']?.[10]);
    expect(vars.get('--bx-palette-neutral-variant-20')).toBe(
      resolved.palettes['neutral-variant']?.[20],
    );
    expect(mat.get('--mat-sys-neutral10')).toBe('var(--bx-palette-neutral-10)');
    expect(mat.get('--mat-sys-neutral-variant20')).toBe('var(--bx-palette-neutral-variant-20)');
  });

  it('references only variables that exist (tokens.css or the Material variables themselves)', () => {
    const known = bxVariables('light');
    const dangling: string[] = [];

    for (const [name, value] of mat) {
      for (const ref of value.matchAll(/var\((--[\w-]+)\)/g)) {
        const target = ref[1] ?? '';

        if (!known.has(target) && !mat.has(target)) {
          dangling.push(`${name} -> ${target}`);
        }
      }
    }

    expect(dangling).toEqual([]);
  });

  it('takes typography and shape from the type scale and the radius tokens', () => {
    expect(mat.get('--mat-sys-body-large-size')).toBe('var(--bx-type-body-1-size)');
    expect(mat.get('--mat-sys-headline-small-weight')).toBe('var(--bx-type-headline-5-weight)');
    expect(mat.get('--mat-sys-title-medium-font')).toBe('var(--bx-font-heading)');
    expect(mat.get('--mat-sys-label-large-font')).toBe('var(--bx-font-body)');
    expect(mat.get('--mat-sys-corner-small')).toBe('var(--bx-radius-md)');
    expect(mat.get('--mat-sys-level3')).toBe('var(--bx-shadow-medium)');
  });
});
