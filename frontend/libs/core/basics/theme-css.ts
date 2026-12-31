// The theme as CSS declarations (R-93-06): the scheme dependent part (`color-scheme` and one `--bx-<role>` variable per
// role), accessible syntax aliases and the font roles. The generator writes it into tokens.css, and the runtime (SSR
// server, admin, settings preview) writes the same declarations into its `<style>` blocks.
import { CODE_COLOR_ROLES, codeColorRole } from './code-colors.ts';
import type { FontName, FontToken, ResolvedTokens, SchemeName } from './types.ts';

export type Declaration = readonly [name: string, value: string];

const FONT_ROLES: readonly FontName[] = ['heading', 'body', 'mono'];

/** A font as a CSS `font-family` list: a name with other characters than letters, digits and dashes is quoted. */
export const fontStack = ({ family, fallbacks }: FontToken): string =>
  [family, ...fallbacks].map(name => (/^[\w-]+$/.test(name) ? name : `"${name}"`)).join(', ');

/** One variable per font role; an absent accent uses the effective heading face. */
export const fontDeclarations = (tokens: ResolvedTokens): Declaration[] => [
  ...FONT_ROLES.map((role): Declaration => [`--bx-font-${role}`, fontStack(tokens.font[role])]),
  ['--bx-font-accent', fontStack(tokens.font.accent ?? tokens.font.heading)],
];

export function schemeDeclarations(tokens: ResolvedTokens, scheme: SchemeName): Declaration[] {
  return [
    ['color-scheme', scheme],
    ...Object.entries(tokens.schemes[scheme]).map(
      ([role, { hex, css }]): Declaration => [`--bx-${role}`, css ?? hex],
    ),
    ...Object.entries(tokens.schemes[scheme])
      .filter(([, role]) => role.css !== undefined)
      .map(([name, role]): Declaration => [`--bx-${name}-solid`, role.hex]),
    ...CODE_COLOR_ROLES.map(
      (role): Declaration => [
        `--bx-code-${role}`,
        `var(--bx-${codeColorRole(tokens, scheme, role)})`,
      ],
    ),
  ];
}

/** Selector of one theme and scheme: `html[data-theme="indigo"][data-scheme="dark"]` (R-21-62, R-93-06). */
export const themeSelector = (theme: string, scheme: SchemeName): string =>
  `html[data-theme="${theme}"][data-scheme="${scheme}"]`;

/** Compact rule of one scheme of the theme for inline `<style>` blocks, with the selector of tokens.css. */
export function schemeRule(tokens: ResolvedTokens, scheme: SchemeName): string {
  const body = schemeDeclarations(tokens, scheme)
    .map(([name, value]) => `${name}:${value}`)
    .join(';');

  return `${themeSelector(tokens.theme, scheme)}{${body}}`;
}
