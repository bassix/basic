// The only implementation of the token model (R-93-07): base tokens plus a runtime override (colour seeds and font
// choice) give the effective tokens with tonal palettes, roles per scheme and the contrast correction. The build calls
// it for every theme (R-21-62) with empty overrides; website, admin and style guide call it for the default theme with
// the seeds from /api/site. The background and surface roles are the fixed surface colour of the theme; the other
// surface roles are tones of a palette with the hue and chroma of that background (offset roles).
import { withAdminDefaults, withAdminPairs } from './admin-defaults.ts';
import { bandEffectPairs, resolveBandEffects } from './band-effects.ts';
import { categoricalColors, categoricalPairs, categoricalRoles } from './categorical.ts';
import { correctScheme, contrastRatio, type Roles, roleOf } from './contrast.ts';
import { buildPalettes, buildSurfacePalette, normalizeHex, toneOf } from './palette.ts';
import { projectColorPairs, projectColorRoles } from './project-colors.ts';
import { isAlias, isBandFill, mergePairs, projectPairs } from './project-roles.ts';
import { resolveBandFill } from './surface-effects.ts';
import {
  type AliasRole,
  type ContrastPair,
  DEFAULT_THEME,
  type FontName,
  type Overrides,
  type Pairing,
  type ResolvedRole,
  type ResolvedTokens,
  type RoleDef,
  type SchemeName,
  type Theme,
  THEME_IDS,
  type ThemeId,
  type TokenBase,
} from './types.ts';

const SCHEMES: SchemeName[] = ['light', 'dark'];
// Font names are written into CSS: letters, digits, space, dot, dash and underscore only.
const FONT_NAME = /^[\p{L}\p{N} ._-]+$/u;

const FONT_NAMES: FontName[] = ['heading', 'body', 'mono'];

/** Expands the aliases of the base font roles (`{ "use": "sans" }`) to copies of the shared definition. */
function expandFonts(base: TokenBase['font']): ResolvedTokens['font'] {
  const font = {} as ResolvedTokens['font'];

  for (const name of FONT_NAMES) {
    const entry = base[name];
    const target = 'use' in entry ? base[entry.use] : entry;

    if (target === undefined || 'use' in target) {
      throw new Error(`font "${name}" uses an unknown or aliased font`);
    }

    font[name] = { ...target, fallbacks: [...target.fallbacks] };
  }

  // An explicit accent family stays optional; CSS supplies the heading fallback.
  if (base.accent !== undefined) {
    font.accent = { ...base.accent, fallbacks: [...base.accent.fallbacks] };
  }

  return font;
}

function applyFonts(
  base: ResolvedTokens['font'],
  override: Overrides['font'] = {},
): ResolvedTokens['font'] {
  const font = { ...base };

  for (const [name, choice] of Object.entries(override)) {
    const current = font[name as FontName];
    const fallbacks = choice.fallbacks ?? current?.fallbacks ?? [];

    if (current === undefined || ![choice.family, ...fallbacks].every(n => FONT_NAME.test(n))) {
      throw new Error(
        `font override "${name}" is invalid: family and fallbacks need plain font names`,
      );
    }

    font[name as FontName] = { ...current, family: choice.family, fallbacks };
  }

  return font;
}

/** Colour of a fixed role: `surface`, `heading` and `link` per scheme, `texture.tint` one hex. */
function fixedHex(theme: Theme, id: ThemeId, path: string, scheme: SchemeName): string {
  let value: unknown = theme;

  for (const key of path.split('.')) {
    value = (value as Record<string, unknown> | undefined)?.[key];
  }

  const hex =
    typeof value === 'string' ? value : (value as Record<string, string> | undefined)?.[scheme];

  return normalizeHex(hex ?? '', `theme ${id} ${path}`);
}

const clampTone = (tone: number): number => Math.min(100, Math.max(0, tone));

/**
 * The band roles (muted and dark section bands, issue 1163) a token file written before they existed does not list:
 * they are filled from these definitions, so an older build-out still builds. A role the file lists wins.
 */
const BAND_ROLES: Record<SchemeName, Record<string, RoleDef>> = {
  light: {
    'band-muted': { palette: 'surface', offset: -3 },
    'on-band-muted': { palette: 'neutral', tone: 10 },
    'band-dark': { palette: 'neutral', tone: 10 },
    'on-band-dark': { palette: 'neutral', tone: 95 },
    'on-band-dark-variant': { palette: 'neutral-variant', tone: 80 },
    'on-band-dark-link': { palette: 'primary', tone: 80 },
  },
  dark: {
    'band-muted': { palette: 'surface', offset: 4 },
    'on-band-muted': { palette: 'neutral', tone: 90 },
    'band-dark': { palette: 'neutral', tone: 4 },
    'on-band-dark': { palette: 'neutral', tone: 95 },
    'on-band-dark-variant': { palette: 'neutral-variant', tone: 80 },
    'on-band-dark-link': { palette: 'primary', tone: 80 },
  },
};

/**
 * The colours of the diagrams (issue 2609), filled in for an older token file like the band roles. The brand colours
 * themselves are too light for a thin line on a light page.
 */
const DIAGRAM_ROLES: Record<SchemeName, Record<string, RoleDef>> = {
  light: {
    'diagram-line': { palette: 'secondary', tone: 50 },
    'diagram-accent': { palette: 'primary', tone: 58 },
    'diagram-step': { palette: 'secondary', tone: 49 },
    'on-diagram-step': { palette: 'secondary', tone: 100 },
  },
  dark: {
    'diagram-line': { palette: 'secondary', tone: 60 },
    'diagram-accent': { palette: 'primary', tone: 65 },
    'diagram-step': { palette: 'secondary', tone: 49 },
    'on-diagram-step': { palette: 'secondary', tone: 100 },
  },
};

const BRAND_PREFIX = 'brand-';

/**
 * Resolves ONE theme (both schemes). The seeds are the error/success/warning/info seeds of `color.seed` plus the four
 * seeds of the theme; `overrides.seed` wins over both.
 */
export function resolveTheme(
  tokens: TokenBase,
  id: ThemeId,
  overrides: Overrides = {},
  suppliedPairs: readonly ContrastPair[] = [],
): ResolvedTokens {
  // a token file that predates the admin layer keeps building with the starter's values (issue 2070)
  const base = withAdminDefaults(tokens);
  let pairs: readonly ContrastPair[] = withAdminPairs(tokens, suppliedPairs);
  const theme = base.themes[id];
  const categorical = categoricalColors(base.categorical);
  const generated = categoricalPairs(categorical);
  pairs = [
    ...pairs.filter(
      pair =>
        !generated.some(
          required =>
            required.foreground === pair.foreground && required.background === pair.background,
        ),
    ),
    ...generated.map(required => {
      const supplied = pairs.find(
        pair => pair.foreground === required.foreground && pair.background === required.background,
      );
      return supplied
        ? { ...supplied, minRatio: Math.max(supplied.minRatio, required.minRatio) }
        : required;
    }),
  ];
  pairs = mergePairs([
    ...pairs,
    ...projectColorPairs(base.project),
    ...projectPairs(base),
    ...bandEffectPairs(base),
  ]);

  if (theme === undefined) {
    throw new Error(`unknown theme "${id}"`);
  }

  const seed: Record<string, string> = { ...base.color.seed, ...theme.seeds };

  for (const [name, value] of Object.entries(overrides.seed ?? {})) {
    if (!Object.hasOwn(seed, name)) {
      throw new Error(`seed override "${name}" is not a seed of the token file`);
    }

    seed[name] = normalizeHex(value, `seed override ${name}`);
  }

  const palettes = buildPalettes(seed);
  const surfacePalettes = {
    light: buildSurfacePalette(fixedHex(theme, id, 'surface', 'light')),
    dark: buildSurfacePalette(fixedHex(theme, id, 'surface', 'dark')),
  };
  const { roles: baseRoles, categorical: categoryGroup, ...rest } = base;
  // The brand colours (`brand-orange`, `brand-blue`: the logo, R-21-54) are no roles and never change: a pair of
  // them is checked against the background of the theme but never corrected.
  const brandOf = (pair: ContrastPair): string | undefined =>
    pair.foreground.startsWith(BRAND_PREFIX)
      ? base.color.brand?.[pair.foreground.slice(BRAND_PREFIX.length)]
      : undefined;
  const schemes = {} as ResolvedTokens['schemes'];
  const corrections: ResolvedTokens['corrections'] = [];
  const pairings: Pairing[] = [];

  for (const scheme of SCHEMES) {
    const hexOf = (palette: string, tone: number): string => {
      const hex = (palette === 'surface' ? surfacePalettes[scheme] : palettes[palette])?.[tone];

      if (hex === undefined) {
        throw new Error(`unknown palette "${palette}" or tone ${tone}`);
      }

      return hex;
    };
    const backgroundTone = Math.round(toneOf(fixedHex(theme, id, 'surface', scheme)));
    const resolveRole = (def: Exclude<RoleDef, { alpha: number } | AliasRole>): ResolvedRole => {
      if ('fixed' in def) {
        const hex = fixedHex(theme, id, def.fixed, scheme);

        return { palette: 'fixed', tone: Math.round(toneOf(hex)), hex, fixed: true };
      }

      const tone = 'offset' in def ? clampTone(backgroundTone + def.offset) : def.tone;

      return { palette: def.palette, tone, hex: hexOf(def.palette, tone) };
    };
    const roles: Roles = Object.fromEntries(
      Object.entries({
        ...baseRoles[scheme],
        ...Object.fromEntries(
          Object.entries({ ...BAND_ROLES[scheme], ...DIAGRAM_ROLES[scheme] }).filter(
            ([name]) => !Object.hasOwn(baseRoles[scheme], name),
          ),
        ),
      })
        .filter(
          (entry): entry is [string, Exclude<RoleDef, { alpha: number } | AliasRole>] =>
            !isBandFill(entry[1]) && !isAlias(entry[1]),
        )
        .map(([name, def]) => [name, resolveRole(def)]),
    );
    const aliases = Object.entries(baseRoles[scheme]).flatMap(([name, def]) =>
      isAlias(def) ? [[name, def.alias] as const] : [],
    );
    // a pair on an alias is corrected on the role the alias follows: the alias itself is copied again afterwards
    const aliasTarget = new Map(aliases);
    const followAliases = (): void => {
      for (const [name, target] of aliases) roles[name] = { ...roleOf(roles, target) };
    };

    followAliases();

    roles['band-dark-end'] ??= { ...roleOf(roles, 'band-dark') };
    Object.assign(roles, categoricalRoles(categorical, scheme));
    Object.assign(roles, projectColorRoles(base.project, scheme));
    resolveBandFill(baseRoles[scheme]['on-band-dark-fill'], roles);
    resolveBandEffects(base, roles);

    // a tinted shadow colour of the theme replaces the black role; fixed, so the correction never moves it
    if (theme.shadow !== undefined) {
      const hex = fixedHex(theme, id, 'shadow', scheme);

      roles['shadow'] = { palette: 'fixed', tone: Math.round(toneOf(hex)), hex, fixed: true };
    }

    corrections.push(
      ...correctScheme(
        scheme,
        roles,
        pairs
          .filter(pair => brandOf(pair) === undefined && !pair.informational)
          .map(pair => ({
            ...pair,
            foreground: aliasTarget.get(pair.foreground) ?? pair.foreground,
            background: aliasTarget.get(pair.background) ?? pair.background,
          })),
        hexOf,
      ),
    );
    followAliases();
    resolveBandFill(baseRoles[scheme]['on-band-dark-fill'], roles);
    resolveBandEffects(base, roles);
    schemes[scheme] = roles;

    for (const pair of pairs) {
      const brand = brandOf(pair);
      const ratio = contrastRatio(
        brand ?? roleOf(roles, pair.foreground).hex,
        roleOf(roles, pair.background).hex,
      );
      const misses = ratio < pair.minRatio;
      const exempt = brand !== undefined && misses && (pair.exemptIn ?? []).includes(scheme);

      if (misses && !exempt && !pair.informational) {
        throw new Error(
          `contrast: ${pair.foreground} on ${pair.background} (${scheme}) cannot reach ${pair.minRatio}:1, ` +
            `best achieved ${ratio.toFixed(2)}:1`,
        );
      }

      pairings.push({
        ...pair,
        scheme,
        ratio,
        pass: pair.informational === true || exempt || !misses,
        ...(exempt && { exempt }),
      });
    }
  }

  const font = applyFonts(expandFonts(base.font), overrides.font);

  return {
    ...rest,
    ...(categoryGroup !== undefined && { categorical }),
    theme: id,
    color: {
      ...(base.color.brand && { brand: base.color.brand }),
      ...(base.color.brandLabels && { brandLabels: base.color.brandLabels }),
      seed,
    },
    font,
    palettes,
    surfacePalettes,
    schemes,
    corrections,
    pairings,
  };
}

/**
 * The themes the token file declares, in the order of THEME_IDS (the default first). An undeclared theme is neither
 * resolved nor checked nor emitted; every declared one passes every contrast pair.
 */
export function resolveThemes(
  base: TokenBase,
  pairs: readonly ContrastPair[] = [],
): ResolvedTokens[] {
  return THEME_IDS.filter(id => base.themes[id] !== undefined).map(id =>
    resolveTheme(base, id, {}, pairs),
  );
}

/** The default theme with the runtime override (R-93-07); kept as the entry point of website, admin and style guide. */
export function resolveTokens(
  base: TokenBase,
  overrides: Overrides = {},
  pairs: readonly ContrastPair[] = [],
): ResolvedTokens {
  return resolveTheme(base, DEFAULT_THEME, overrides, pairs);
}
