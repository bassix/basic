import type { ContrastPair, DenseStyle, RoleDef, SchemeName, TokenBase } from './types.ts';

/**
 * The starter's values of the admin token layer (issue 2070): the frame dimensions of `layout.admin`, the six dense
 * type styles, the seven admin surface roles, the four roles of a diagram (issue 2609) and the two chart roles (issue
 * 2615) with their contrast pairs. A token file of an existing build-out that predates them keeps building with these
 * values, as it does for every other new optional token; the file of the starter (`design/tokens.json`) states the same
 * values explicitly, which a test keeps equal.
 */
export const ADMIN_LAYOUT_DEFAULTS: TokenBase['layout']['admin'] = {
  formWidth: 960,
  workspaceWidth: 2048,
  insetMax: 256,
  appBarHeight: 56,
  sidebarWidth: 256,
  railWidth: 64,
  sideColumnWidth: 336,
  sectionNavWidth: 224,
  control: { default: 36, touch: 44 },
  controlSmall: { default: 32, touch: 44 },
  navItem: { default: 36, touch: 44 },
  navSubItem: { default: 32, touch: 44 },
  row: { comfortable: 48, compact: 40 },
  gutter: { compact: 16, default: 24 },
  saveBarHeight: 64,
};

export const ADMIN_DENSE_DEFAULTS: Record<string, DenseStyle> = {
  title: { size: 22, sizeCompact: 20, weight: 600, lineHeight: 1.3, letterSpacing: -0.005 },
  section: { size: 16, weight: 600, lineHeight: 1.4, letterSpacing: 0 },
  table: { size: 14, weight: 400, lineHeight: 1.4, letterSpacing: 0, tabular: true },
  label: { size: 13, weight: 500, lineHeight: 1.4, letterSpacing: 0 },
  meta: { size: 12, weight: 400, lineHeight: 1.4, letterSpacing: 0, tabular: true },
  figure: { size: 28, weight: 600, lineHeight: 1.2, letterSpacing: -0.01, tabular: true },
};

/**
 * The admin surface roles, each the same colour as a surface role of the scheme; the lines, accents and numbered steps
 * of a diagram and the two series of a chart, from the palettes of the project.
 */
export const ADMIN_ROLE_DEFAULTS: Record<SchemeName, Record<string, RoleDef>> = {
  light: {
    'admin-chrome': { alias: 'surface' },
    'admin-canvas': { alias: 'surface-container-low' },
    'admin-card': { alias: 'surface-container-lowest' },
    'admin-hover': { alias: 'surface-container' },
    'admin-selected': { alias: 'surface-container-high' },
    'admin-indicator': { alias: 'primary' },
    'admin-line': { alias: 'outline-variant' },
    'diagram-line': { palette: 'secondary', tone: 50 },
    'diagram-accent': { palette: 'primary', tone: 58 },
    'diagram-step': { palette: 'secondary', tone: 49 },
    'on-diagram-step': { palette: 'secondary', tone: 100 },
    'chart-1': { palette: 'secondary', tone: 50 },
    'chart-2': { palette: 'primary', tone: 50 },
  },
  dark: {
    'admin-chrome': { alias: 'surface-container-lowest' },
    'admin-canvas': { alias: 'surface' },
    'admin-card': { alias: 'surface-container-low' },
    'admin-hover': { alias: 'surface-container-high' },
    'admin-selected': { alias: 'surface-container-highest' },
    'admin-indicator': { alias: 'primary' },
    'admin-line': { alias: 'outline-variant' },
    'diagram-line': { palette: 'secondary', tone: 60 },
    'diagram-accent': { palette: 'primary', tone: 65 },
    'diagram-step': { palette: 'secondary', tone: 49 },
    'on-diagram-step': { palette: 'secondary', tone: 100 },
    'chart-1': { palette: 'secondary', tone: 60 },
    'chart-2': { palette: 'primary', tone: 60 },
  },
};

const PAIR_NOTE = 'Admin surface roles (issue 2070, spec 6.1).';
const pair = (foreground: string, background: string): ContrastPair => ({
  foreground,
  background,
  minRatio: 4.5,
  kind: 'text',
  note: PAIR_NOTE,
});
const seriesPair = (foreground: string): ContrastPair => ({
  foreground,
  background: 'admin-card',
  minRatio: 3,
  kind: 'non-text',
  note: 'Series of a chart on a card (issue 2615).',
});

const diagramPair = (foreground: string, note: string): ContrastPair => ({
  foreground,
  background: 'surface',
  minRatio: 3,
  kind: 'non-text',
  note,
});

export const ADMIN_PAIR_DEFAULTS: readonly ContrastPair[] = [
  pair('on-surface', 'admin-canvas'),
  pair('on-surface-variant', 'admin-canvas'),
  pair('on-surface', 'admin-card'),
  pair('on-surface-variant', 'admin-card'),
  pair('on-surface', 'admin-chrome'),
  pair('on-surface-variant', 'admin-chrome'),
  pair('on-surface', 'admin-selected'),
  pair('on-surface-variant', 'admin-selected'),
  pair('heading', 'admin-canvas'),
  pair('link', 'admin-card'),
  diagramPair('diagram-line', 'Lines and outlines of a diagram on the page.'),
  diagramPair('diagram-accent', 'Decisions, ways back and your own part in a diagram.'),
  { foreground: 'on-diagram-step', background: 'diagram-step', minRatio: 4.5, kind: 'text' },
  seriesPair('chart-1'),
  seriesPair('chart-2'),
];

/** The file's own members first, then the default ones it lacks. */
function filled<T>(file: Record<string, T>, defaults: Record<string, T>): Record<string, T> {
  return {
    ...file,
    ...Object.fromEntries(Object.entries(defaults).filter(([name]) => !(name in file))),
  };
}

/**
 * The token file with the admin layer filled in where it is missing: a member the file states wins. The file may lack
 * the layer although `TokenBase` describes the complete shape, because the schema makes it optional.
 */
export function withAdminDefaults(base: TokenBase): TokenBase {
  const admin = {
    ...ADMIN_LAYOUT_DEFAULTS,
    ...base.layout.admin,
  };
  const { dense } = base.type.scale;
  const roles = Object.fromEntries(
    (Object.keys(base.roles) as SchemeName[]).map(scheme => [
      scheme,
      filled(base.roles[scheme], ADMIN_ROLE_DEFAULTS[scheme]),
    ]),
  ) as TokenBase['roles'];

  return {
    ...base,
    layout: { ...base.layout, admin },
    roles,
    type: {
      ...base.type,
      scale: {
        ...base.type.scale,
        ...(dense === undefined
          ? {}
          : { dense: { ...dense, styles: filled(dense.styles, ADMIN_DENSE_DEFAULTS) } }),
      },
    },
  };
}

/** The roles the token file lacks in the light or the dark scheme, and so takes from the defaults. */
export function defaultedRoles(tokens: TokenBase): string[] {
  const lacking = (Object.keys(ADMIN_ROLE_DEFAULTS) as SchemeName[]).flatMap(scheme =>
    Object.keys(ADMIN_ROLE_DEFAULTS[scheme]).filter(name => !(name in tokens.roles[scheme])),
  );

  return [...new Set(lacking)];
}

/**
 * The contrast pairs with the default pairs added of the roles the token file lacks (and so the defaults supply): a
 * file that states a role owns its pairs, in its pair file.
 */
export function withAdminPairs(tokens: TokenBase, pairs: readonly ContrastPair[]): ContrastPair[] {
  const lacking = new Set(defaultedRoles(tokens));

  return [
    ...pairs,
    ...ADMIN_PAIR_DEFAULTS.filter(
      ({ foreground, background }) =>
        (lacking.has(foreground) || lacking.has(background)) &&
        !pairs.some(known => known.foreground === foreground && known.background === background),
    ),
  ];
}
