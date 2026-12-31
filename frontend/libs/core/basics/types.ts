// Types of the token model (design/tokens.json, design/contrast-pairs.json). Erasable syntax only: Node runs these
// files directly (type stripping) for the generator, Jest and the Angular build share them.

export type SchemeName = 'light' | 'dark';
export type FontName = 'heading' | 'body' | 'mono';

/** A tone of a seed palette. */
export interface ToneRole {
  palette: string;
  tone: number;
}

/** A tone relative to the theme background: its tone plus `offset` (clamped to 0..100), in the surface palette. */
export interface OffsetRole {
  palette: 'surface';
  offset: number;
}

/** A colour of the theme (`surface`, `heading`, `link`, `texture.tint`) that the correction never moves. */
export interface FixedRole {
  fixed: string;
}

/** A height in px that grows to the touch size below a breakpoint and with a coarse pointer. */
export interface TouchSize {
  default: number;
  touch: number;
}

/** A role that is the same colour as another role (the admin surface roles: one definition, two names). */
export interface AliasRole {
  alias: string;
}

export type RoleDef = ToneRole | OffsetRole | FixedRole | AliasRole | { alpha: number };

/**
 * The themes the starter knows (R-21-61); `basic` is the default and the base of `:root`. A token file declares the
 * ones it ships: `basic` is required, the other three are optional (a build-out keeps only its own brand, issue 1099).
 */
export const THEME_IDS = ['basic', 'indigo', 'terracotta', 'sunset'] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const DEFAULT_THEME: ThemeId = 'basic';

export interface SchemeHex {
  light: string;
  dark: string;
}

/** Fixed project colour, with an optional text colour and the categorical non-text use contract. */
export interface ProjectColor extends SchemeHex {
  on?: string | SchemeHex;
  use?: 'ground' | 'graphic';
}

/** An ordered category colour, shared by every theme; its text colour is computed for AA. */
export interface CategoricalColor extends SchemeHex {
  name: string;
  /** Labelled ground by default; standalone graphics must contrast with their surface. */
  use?: 'ground' | 'graphic';
}

/** An optional group-wide use, overridden by an entry's own use. The array form stays supported. */
export interface CategoricalOptions {
  use?: 'ground' | 'graphic';
  colors: CategoricalColor[];
}

export type CategoricalGroup = CategoricalColor[] | CategoricalOptions;

/** A complete named design variant (R-21-60). */
export interface Theme {
  name: string;
  seeds: { primary: string; secondary: string; tertiary: string; neutral: string };
  surface: SchemeHex;
  heading: SchemeHex;
  link: SchemeHex;
  /** Optional fixed project colours; only emitted when the corresponding role is declared. */
  'text-variant'?: SchemeHex;
  card?: SchemeHex;
  line?: SchemeHex;
  texture: { tint: string };
  /** Optional tinted shadow colour; replaces the role `shadow` in both schemes (a fixed colour, never corrected). */
  shadow?: SchemeHex;
}

export interface FontToken {
  family: string;
  fallbacks: string[];
  source?: string;
}

/** A font role that uses the font defined under another key (`sans`), so one definition can serve several roles. */
export interface FontAlias {
  use: 'sans';
}

export interface DisplayStyle {
  step: number;
  /** Optional explicit step below the md breakpoint; without it the mobile rule of the generator applies. */
  stepMobile?: number;
  weight: number;
  line: 'heading' | 'body';
  /** A unitless line height for this role; absent, the selected global line height applies. */
  lineHeight?: number;
  letterSpacing: number;
}

export interface Elevation {
  y: number;
  blur: number;
  spread: number;
  opacity: number;
}

/** One style of the dense scale; `tabular` sets tabular figures (counts and columns). */
export interface DenseStyle {
  size: number;
  weight: number;
  lineHeight: number;
  letterSpacing: number;
  sizeCompact?: number;
  tabular?: boolean;
}

export interface TokenBase {
  /** Document-wide font rendering; omitted or auto preserves browser defaults. */
  typography?: { smoothing?: 'auto' | 'antialiased' };
  project?: { colors: Record<string, ProjectColor> };
  categorical?: CategoricalGroup;
  /** Optional ordered heading colours and the grounds on which they are used. */
  headingAccent?: { roles: string[]; backgrounds: string[] };
  /** Optional filter/backdrop blur sizes, in px. */
  blur?: Record<string, number>;
  effects?: { coloredShadows?: boolean; dropShadows?: boolean };
  color: {
    brand?: Record<string, string>;
    /** Optional names of the brand slots for the style guide (`orange`, `blue`: the keys are slots, not colours). */
    brandLabels?: Record<string, string>;
    seed: Record<string, string>;
  };
  themes: Record<'basic', Theme> & Partial<Record<ThemeId, Theme>>;
  roles: Record<SchemeName, Record<string, RoleDef>>;
  /** `sans` is the shared definition; heading, body and mono are a font or an alias of `sans`. */
  font: { sans: FontToken; accent?: FontToken } & Record<FontName, FontToken | FontAlias>;
  type: {
    scale: {
      display: {
        base: number;
        ratio: number;
        lineHeight: number;
        headingLineHeight: number;
        styles: Record<string, DisplayStyle>;
      };
      /** The dense scale of the admin area (R-93-21). */
      dense?: {
        base: number;
        lineHeight: number;
        bodyLetterSpacing: number;
        styles: Record<string, DenseStyle>;
      };
    };
  };
  space: { unit: number };
  radius: Record<string, number>;
  elevation: Record<string, Elevation>;
  motion: { duration: Record<string, number>; curve: Record<string, number[]> };
  breakpoints: Record<string, number>;
  z: Record<string, number>;
  /** Background texture (R-21-70): opacities of two radial glows, the grain and the dot grid. */
  texture: {
    glow: { primary: number; secondary: number };
    grain: { opacity: number; baseFrequency: number; octaves: number; size: number };
    grid: { opacity: number; size: number };
    /** Static band-scoped glows and grid; the page texture retains its original limits. */
    bandDark?: {
      glow: { primary: number; secondary: number };
      grid: { opacity: number; size: number };
    };
  };
  /** Glass surface (R-21-71): alpha of the translucent fill; the solid fallback is the colour role `glass`. */
  glass: { alpha: number; bandDark?: { alpha: number; blur: string } };
  /** Optional button sizes in px; the starter values apply to what is absent (sm 32/12, md 40/16, lg 48/24). */
  button?: Partial<Record<'sm' | 'md' | 'lg', { minHeight?: number; paddingX?: number }>>;
  layout: {
    headerHeight: number;
    /** Sticky Contents bar of the style guide below `lg` (R-22-23), in px. */
    contentsBarHeight: number;
    headerBlur: number;
    contentMaxWidth: number;
    contentMaxWidthLarge: number;
    gutter: { min: number; fluid: number; max: number };
    readingMeasure: number;
    readingWidth: number;
    asideWidth: number;
    pageColumnWidth: number;
    pageWideWidth: number;
    scale: { from: number; to: number; max: number };
    statementWidth: number;
    sectionGap: number;
    sectionGapMobile: number;
    /** Optional padding at md only (md up to lg); without it md uses `sectionGap`. */
    sectionGapMd?: number;
    /** Optional page frame (default off): a centred box of `width` px with the shadow of `elevation` around it. */
    frame?: { width: number; elevation: 'low' | 'medium' | 'high' };
    statementGap: number;
    footerGap: number;
    footerGapMobile: number;
    /** The admin frame (issue 560), in px: form width, largest rail and the most the rail is set in on each side. */
    admin: {
      formWidth: number;
      workspaceWidth: number;
      insetMax: number;
      appBarHeight: number;
      sidebarWidth: number;
      railWidth: number;
      sideColumnWidth: number;
      sectionNavWidth: number;
      control: TouchSize;
      controlSmall: TouchSize;
      navItem: TouchSize;
      navSubItem: TouchSize;
      row: { comfortable: number; compact: number };
      gutter: { compact: number; default: number };
      saveBarHeight: number;
    };
  };
}

/** Runtime override (R-93-07): colour seeds and font choice only. */
export interface Overrides {
  seed?: Record<string, string>;
  font?: Partial<Record<FontName, { family: string; fallbacks?: string[] }>>;
}

export interface ContrastPair {
  /** A role name, or `brand-<key>` for a colour of `color.brand` (the logo colours, R-21-54; never corrected). */
  foreground: string;
  background: string;
  minRatio: number;
  kind: string;
  /** Schemes in which a brand colour may miss `minRatio`; the report says "exempt (brand)" (a logotype, R-21-54). */
  exemptIn?: SchemeName[];
  note?: string;
  /** Generated ground-to-surface measurement only; never a required contrast pair. */
  informational?: true;
}

export interface ResolvedRole {
  /** The palette; `surface` for roles derived from the theme background, `fixed` for the fixed colours of the theme. */
  palette: string;
  /** HCT tone (rounded for a fixed colour). */
  tone: number;
  hex: string;
  /** Translucent CSS value; hex remains the composited solid fallback used for contrast. */
  css?: string;
  /** Set for the fixed colours of the theme: the contrast correction never moves them. */
  fixed?: true;
}

export interface Correction {
  scheme: SchemeName;
  /** The role whose tone moved. */
  role: string;
  from: number;
  to: number;
  /** The pairing that forced the move, "foreground on background". */
  pair: string;
}

export interface Pairing extends ContrastPair {
  /** True for a brand colour that misses its ratio in an exempt scheme (it is reported, not enforced). */
  exempt?: boolean;
  scheme: SchemeName;
  ratio: number;
  pass: boolean;
}

export interface ResolvedTokens extends Omit<TokenBase, 'roles' | 'font' | 'categorical'> {
  categorical?: CategoricalColor[];
  /** The theme these tokens belong to. */
  theme: ThemeId;
  /** The aliases are expanded: every emitter sees heading, body and mono as plain fonts; `accent` if declared. */
  font: Record<FontName, FontToken> & { accent?: FontToken };
  /** Tonal palettes by name; index = tone 0..100, value = #rrggbb. */
  palettes: Record<string, string[]>;
  /** Tonal palettes of the theme background per scheme (its hue and capped chroma), the source of the surface roles. */
  surfacePalettes: Record<SchemeName, string[]>;
  /** Effective roles per scheme after contrast correction (tone and hex). */
  schemes: Record<SchemeName, Record<string, ResolvedRole>>;
  corrections: Correction[];
  pairings: Pairing[];
}
