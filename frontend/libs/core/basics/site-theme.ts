// The theme contract of the site settings (R-93-07, issue 361): the stored theme, colour seeds and typeface preset,
// becomes token values in this one place. The website server, the admin and the settings preview all call it; none of
// them maps a seed or a preset on its own.
import { resolveTheme } from './resolve.ts';
import { type SiteTheme, type ThemeSource, presetOf, siteOverrides } from './site-theme-values.ts';
import { type Declaration, fontDeclarations, schemeDeclarations, schemeRule } from './theme-css.ts';
import type { ContrastPair, ResolvedTokens, SchemeName, ThemeId, TokenBase } from './types.ts';

export {
  FONT_PRESETS,
  type FontPreset,
  type SiteTheme,
  type ThemeSource,
  hasSiteTheme,
  siteOverrides,
} from './site-theme-values.ts';

/**
 * The effective tokens of a theme with the stored site theme, contrast correction against `pairs` included. Throws like
 * `resolveTheme` when a colour cannot reach the contrast of a pair.
 */
export const resolveSiteTheme = (
  base: TokenBase,
  theme: ThemeId,
  site: SiteTheme,
  pairs: readonly ContrastPair[] = [],
): ResolvedTokens => resolveTheme(base, theme, siteOverrides(site), pairs);

/** The font roles of every theme and scheme: more specific than `:root` of tokens.css, so a theme switch keeps them. */
export const FONT_SELECTOR = 'html[data-theme]';

/** The rules of the stored theme for a page head: one per scheme with the selectors of tokens.css, and the fonts. */
export interface SiteThemeRules {
  readonly light: string;
  readonly dark: string;
  /** Empty without a preset: the fonts of tokens.css apply. */
  readonly font: string;
}

const block = (selector: string, declarations: readonly Declaration[]): string =>
  `${selector}{${declarations.map(([name, value]) => `${name}:${value}`).join(';')}}`;

export function siteThemeRules(
  source: ThemeSource,
  theme: ThemeId,
  site: SiteTheme,
): SiteThemeRules {
  const tokens = resolveSiteTheme(source.base, theme, site, source.pairs);

  return {
    light: schemeRule(tokens, 'light'),
    dark: schemeRule(tokens, 'dark'),
    font: presetOf(site) === null ? '' : block(FONT_SELECTOR, fontDeclarations(tokens)),
  };
}

/** One scheme of the tokens with the fonts under another selector (the settings preview). */
export const themeBlock = (selector: string, tokens: ResolvedTokens, scheme: SchemeName): string =>
  block(selector, [...schemeDeclarations(tokens, scheme), ...fontDeclarations(tokens)]);
