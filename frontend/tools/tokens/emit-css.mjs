// tokens.css and base.css (R-93-03, R-93-06, R-21-62): `--bx-*` variables for the default theme in :root (light, the
// fallback before the attributes exist), the same role variables for every theme and scheme under
// html[data-theme][data-scheme], the palette variables of the default theme, and the Tailwind @theme that removes the
// defaults. `@theme inline` makes the utilities read `var(--bx-*)` directly, so they follow the switch on <html>.
// Palette tone variables (--bx-palette-*): the default theme has all of them in :root. Only the neutral and
// neutral-variant tones are consumed (Material: --mat-sys-neutral10, --mat-sys-neutral-variant20; the neutral
// utilities of the style guide brand panels; the print rules of styles.scss), so every other theme gets exactly these
// two palettes under html[data-theme]. The brand palettes are not consumed by CSS (the style guide reads them from
// its own data), so they exist for the default theme only.
const THEMED_PALETTES = ['neutral', 'neutral-variant'];
import {
  fontDeclarations,
  schemeDeclarations,
  themeSelector,
} from '../../libs/core/basics/theme-css.ts';

import { STICKY_OFFSETS, typeStyle } from './emit-utilities.mjs';
import { bezier, dropShadow, NOTE, num, rem, shadow, shadowGeometry } from './format.mjs';
import { assertUnambiguousThemeNames } from './theme-names.mjs';

const FONTS = ['heading', 'body', 'mono', 'accent'];
// Button sizes in px (min height, horizontal padding): what a token file without `button` gets, equal to the fixed
// `min-h-8 px-3`, `min-h-10 px-4` and `min-h-12 px-6` of button.scss before the tokens (issue 1165).
const BUTTON_SIZES = {
  sm: { minHeight: 32, paddingX: 12 },
  md: { minHeight: 40, paddingX: 16 },
  lg: { minHeight: 48, paddingX: 24 },
};
export const buttonSize = (t, size) => ({ ...BUTTON_SIZES[size], ...t.button?.[size] });
const decl = (name, value) => `  ${name}: ${value};`;

// Scheme independent variables: palettes, space, radius, font, type scale, elevation, motion, breakpoints, z, layout.
function foundations(t) {
  const { layout } = t;
  const lines = [];

  if (t.typography?.smoothing === 'antialiased') {
    lines.push(
      decl('-webkit-font-smoothing', 'antialiased'),
      decl('-moz-osx-font-smoothing', 'grayscale'),
    );
  }

  for (const [name, tones] of Object.entries(t.palettes)) {
    tones.forEach((hex, tone) => lines.push(decl(`--bx-palette-${name}-${tone}`, hex)));
  }

  Object.entries(t.color.brand ?? {}).forEach(([k, hex]) =>
    lines.push(decl(`--bx-brand-${k}`, hex)),
  );
  lines.push(decl('--bx-space-unit', rem(t.space.unit)));
  Object.entries(t.radius).forEach(([k, px]) => lines.push(decl(`--bx-radius-${k}`, rem(px))));
  fontDeclarations(t).forEach(([name, value]) => lines.push(decl(name, value)));
  // Type scale: one set per display style, read by the Material typography (material-theme.scss). The family of a style
  // is --bx-font-heading or --bx-font-body (the utilities pick it the same way). `weight-bold` is the heaviest weight.
  for (const name of Object.keys(t.type.scale.display.styles)) {
    const style = typeStyle(t, name);

    lines.push(
      decl(`--bx-type-${name}-size`, style.size),
      decl(`--bx-type-${name}-line-height`, style.lineHeight),
      decl(`--bx-type-${name}-weight`, style.weight),
      decl(`--bx-type-${name}-tracking`, style.letterSpacing),
    );
  }

  const weights = Object.values(t.type.scale.display.styles).map(style => style.weight);

  lines.push(decl('--bx-type-weight-bold', String(Math.max(...weights))));
  lines.push(...dense(t.type.scale.dense));
  Object.entries(t.elevation).forEach(([k, e]) => {
    lines.push(decl(`--bx-shadow-${k}`, shadow(e)));

    if (t.effects?.coloredShadows) {
      lines.push(decl(`--bx-shadow-${k}-geometry`, shadowGeometry(e)));
    }
  });
  Object.entries(t.blur ?? {}).forEach(([k, px]) => lines.push(decl(`--bx-blur-${k}`, rem(px))));
  Object.entries(t.motion.duration).forEach(([k, ms]) =>
    lines.push(decl(`--bx-duration-${k}`, `${ms}ms`)),
  );
  Object.entries(t.motion.curve).forEach(([k, c]) => lines.push(decl(`--bx-ease-${k}`, bezier(c))));
  Object.entries(t.breakpoints).forEach(([k, px]) =>
    lines.push(decl(`--bx-breakpoint-${k}`, rem(px))),
  );
  Object.entries(t.z).forEach(([k, z]) => lines.push(decl(`--bx-z-${k}`, String(z))));
  lines.push(...surfaceVariables(t));
  lines.push(...buttonVariables(t), ...frameVariables(t));
  lines.push(
    decl('--bx-layout-header-height', rem(layout.headerHeight)),
    decl('--bx-layout-header-height-default', rem(layout.headerHeight)),
    decl('--bx-layout-header-height-phone-compact', rem(layout.headerHeightPhoneCompact ?? 64)),
    decl('--bx-layout-logo-height', rem(layout.logoHeight)),
    decl('--bx-layout-contents-bar-height', rem(layout.contentsBarHeight)),
    decl('--bx-layout-header-blur', rem(layout.headerBlur)),
    decl('--bx-layout-content-max-width', rem(layout.contentMaxWidth)),
    decl('--bx-layout-content-max-width-large', rem(layout.contentMaxWidthLarge)),
    decl(
      '--bx-layout-gutter',
      `clamp(${rem(layout.gutter.min)}, ${num(layout.gutter.fluid)}vw, ${rem(layout.gutter.max)})`,
    ),
    decl('--bx-layout-reading-measure', `${layout.readingMeasure}ch`),
    decl('--bx-layout-reading-width', `${layout.readingWidth}ch`),
    decl('--bx-layout-aside-width', rem(layout.asideWidth)),
    decl('--bx-layout-page-column-width', rem(layout.pageColumnWidth)),
    decl('--bx-layout-page-wide-width', rem(layout.pageWideWidth)),
    decl(
      '--bx-layout-page-head-media-stacked-max-height',
      rem(layout.pageHeadMediaStackedMaxHeight ?? 288),
    ),
    decl('--bx-layout-sticky-gap', rem(layout.stickyGap * t.space.unit)),
    decl('--bx-layout-statement-width', `${layout.statementWidth}ch`),
    decl('--bx-layout-section-gap', rem(layout.sectionGap * t.space.unit)),
    decl('--bx-layout-section-gap-mobile', rem(layout.sectionGapMobile * t.space.unit)),
    // padding at md up to lg: sectionGap unless the token file sets sectionGapMd (issue 1165)
    decl(
      '--bx-layout-section-gap-md',
      rem((layout.sectionGapMd ?? layout.sectionGap) * t.space.unit),
    ),
    decl('--bx-layout-statement-gap', rem(layout.statementGap * t.space.unit)),
    decl('--bx-layout-footer-gap', rem(layout.footerGap * t.space.unit)),
    decl('--bx-layout-footer-gap-mobile', rem(layout.footerGapMobile * t.space.unit)),
    decl('--bx-layout-admin-form-width', rem(layout.admin.formWidth)),
    decl('--bx-layout-admin-workspace-width', rem(layout.admin.workspaceWidth)),
    decl('--bx-layout-admin-inset-max', rem(layout.admin.insetMax)),
    ...adminLayout(layout.admin),
  );

  return lines;
}

// The admin frame dimensions (issue 2070, spec 6.2). Controls and navigation rows have a default and a touch height;
// `adminTouch` below switches them by viewport and pointer.
const ADMIN_TOUCH_BELOW_LG = ['control', 'navItem', 'navSubItem'];
const ADMIN_TOUCH_BELOW_MD = ['controlSmall'];
const ADMIN_NAMES = {
  control: 'control',
  controlSmall: 'control-small',
  navItem: 'nav-item',
  navSubItem: 'nav-sub-item',
};

const ADMIN_SPACING = [
  ['app-bar', 'app-bar-height'],
  ['sidebar', 'sidebar-width'],
  ['rail', 'rail-width'],
  ['side-column', 'side-column-width'],
  ['section-nav', 'section-nav-width'],
  ['control', 'control'],
  ['control-small', 'control-small'],
  ['nav-item', 'nav-item'],
  ['nav-sub-item', 'nav-sub-item'],
  ['row-comfortable', 'row-comfortable'],
  ['row-compact', 'row-compact'],
  ['gutter', 'gutter'],
  ['save-bar', 'save-bar-height'],
];

function adminLayout(admin) {
  const sizes = Object.entries(ADMIN_NAMES).map(([key, name]) =>
    decl(`--bx-layout-admin-${name}`, rem(admin[key].default)),
  );

  return [
    decl('--bx-layout-admin-app-bar-height', rem(admin.appBarHeight)),
    decl('--bx-layout-admin-sidebar-width', rem(admin.sidebarWidth)),
    decl('--bx-layout-admin-rail-width', rem(admin.railWidth)),
    decl('--bx-layout-admin-side-column-width', rem(admin.sideColumnWidth)),
    decl('--bx-layout-admin-section-nav-width', rem(admin.sectionNavWidth)),
    ...sizes,
    decl('--bx-layout-admin-row-comfortable', rem(admin.row.comfortable)),
    decl('--bx-layout-admin-row-compact', rem(admin.row.compact)),
    decl('--bx-layout-admin-gutter', rem(admin.gutter.default)),
    decl('--bx-layout-admin-save-bar-height', rem(admin.saveBarHeight)),
  ];
}

function adminTouch(t) {
  const { admin } = t.layout;
  const touch = keys =>
    keys.map(key =>
      decl(`--bx-layout-admin-${ADMIN_NAMES[key]}`, rem(admin[key].touch)).replace(/^/, '    '),
    );
  const rule = (query, lines) => [`@media (${query}) {`, '  :root {', ...lines, '  }', '}'];

  return [
    ...rule(`width < ${rem(t.breakpoints.lg)}`, touch(ADMIN_TOUCH_BELOW_LG)),
    '',
    ...rule(`width < ${rem(t.breakpoints.md)}`, [
      ...touch(ADMIN_TOUCH_BELOW_MD),
      ...compactSizes(t.type.scale.dense.styles),
      decl('--bx-layout-admin-gutter', rem(admin.gutter.compact)).replace(/^/, '    '),
    ]),
    '',
    ...rule('pointer: coarse', touch([...ADMIN_TOUCH_BELOW_LG, ...ADMIN_TOUCH_BELOW_MD])),
  ];
}

// A dense style with `sizeCompact` takes that size below the md breakpoint (the dense title is 22 px, 20 px below md).
function compactSizes(styles) {
  return Object.entries(styles)
    .filter(([, style]) => style.sizeCompact !== undefined)
    .map(([name, style]) =>
      decl(`--bx-dense-${name}-size`, rem(style.sizeCompact)).replace(/^/, '    '),
    );
}

function buttonVariables(t) {
  return Object.keys(BUTTON_SIZES).flatMap(size => {
    const { minHeight, paddingX } = buttonSize(t, size);

    return [
      decl(`--bx-button-${size}-min-height`, rem(minHeight)),
      decl(`--bx-button-${size}-padding-x`, rem(paddingX)),
    ];
  });
}

// The optional page frame (issue 1165): off, the three variables are neutral (no max width, no shadow, no fill), so the
// `page-box` utility changes nothing; with `layout.frame` the public shell is a centred box with the elevation shadow.
function frameVariables({ layout, elevation }) {
  const { frame } = layout;

  return [
    decl('--bx-layout-frame-width', frame ? rem(frame.width) : 'none'),
    decl('--bx-layout-frame-shadow', frame ? shadow(elevation[frame.elevation]) : 'none'),
    decl('--bx-layout-frame-fill', frame ? 'var(--bx-surface)' : 'transparent'),
  ];
}

// Texture and glass (R-21-70, R-21-71): percentages for color-mix, tile sizes in rem. The grain opacity is
// baked into the SVG of `bg-texture`; its variable only documents the value.
function surfaceVariables({ texture, glass }) {
  const percent = value => `${num(value * 100)}%`;

  return [
    decl('--bx-texture-glow-primary', percent(texture.glow.primary)),
    decl('--bx-texture-glow-secondary', percent(texture.glow.secondary)),
    decl('--bx-texture-grain-opacity', percent(texture.grain.opacity)),
    decl('--bx-texture-grain-size', rem(texture.grain.size)),
    decl('--bx-texture-grid-opacity', percent(texture.grid.opacity)),
    decl('--bx-texture-grid-size', rem(texture.grid.size)),
    decl('--bx-glass-alpha', percent(glass.alpha)),
  ];
}

// Dense scale of the admin area (R-93-21): base size, body line height and tracking, then one set per style.
function dense({ base, lineHeight, bodyLetterSpacing, styles }) {
  const lines = [
    decl('--bx-dense-base-size', rem(base)),
    decl('--bx-dense-line-height', num(lineHeight)),
    decl('--bx-dense-letter-spacing', `${num(bodyLetterSpacing)}em`),
  ];

  for (const [name, style] of Object.entries(styles)) {
    lines.push(
      decl(`--bx-dense-${name}-size`, rem(style.size)),
      decl(`--bx-dense-${name}-line-height`, num(style.lineHeight)),
      decl(`--bx-dense-${name}-weight`, String(style.weight)),
      decl(`--bx-dense-${name}-tracking`, `${num(style.letterSpacing)}em`),
    );

    if (style.sizeCompact !== undefined) {
      lines.push(decl(`--bx-dense-${name}-size-compact`, rem(style.sizeCompact)));
    }
  }

  return lines;
}

function theme(t, roles) {
  // `--*: initial` clears every Tailwind default namespace (colors, container, blur, animate, font-weight, ...); only
  // the tokens below are re-added.
  const lines = ['@theme inline {', decl('--*', 'initial')];

  lines.push(decl('--color-transparent', 'transparent'), decl('--color-current', 'currentcolor'));
  roles.forEach(role => lines.push(decl(`--color-${role}`, `var(--bx-${role})`)));
  Object.keys(t.color.brand ?? {}).forEach(k =>
    lines.push(decl(`--color-brand-${k}`, `var(--bx-brand-${k})`)),
  );

  for (const [name, tones] of Object.entries(t.palettes)) {
    tones.forEach((_, tone) =>
      lines.push(decl(`--color-${name}-${tone}`, `var(--bx-palette-${name}-${tone})`)),
    );
  }

  lines.push(
    decl('--spacing', 'var(--bx-space-unit)'),
    decl('--spacing-header', 'var(--bx-layout-header-height)'),
    decl(
      '--spacing-header-offset',
      'calc(var(--bx-layout-header-height) + var(--bx-header-extra, 0px))',
    ),
    decl('--spacing-header-default', 'var(--bx-layout-header-height-default)'),
    decl('--spacing-header-phone-compact', 'var(--bx-layout-header-height-phone-compact)'),
  );
  // the height of the logo in the page header (`h-logo`)
  lines.push(decl('--spacing-logo', 'var(--bx-layout-logo-height)'));
  // the side gutter of the page frame (`px-gutter`), for a column that centres itself inside a full-width host
  lines.push(decl('--spacing-gutter', 'var(--bx-layout-gutter)'));
  lines.push(
    // the viewport below the sticky header: the height a sticky sidebar may take
    decl(
      '--spacing-below-header',
      'calc(100dvh - var(--bx-layout-header-height) - var(--bx-header-extra, 0px))',
    ),
    decl('--spacing-contents-bar', 'var(--bx-layout-contents-bar-height)'),
    // header and Contents bar together: the offset of an anchor below the lg breakpoint (R-22-24)
    decl(
      '--spacing-header-bar',
      'calc(var(--bx-layout-header-height) + var(--bx-header-extra, 0px) + var(--bx-layout-contents-bar-height))',
    ),
    // the top of an element that sticks below the header with a gap, and the height it may take with the same gap below
    // `--bx-header-extra` is set by a two-row header to the height of its second row (public-header.ts)
    ...Object.entries(STICKY_OFFSETS).map(([name, value]) => decl(name, value)),
  );
  lines.push(
    ...ADMIN_SPACING.map(([name, variable]) =>
      decl(`--spacing-admin-${name}`, `var(--bx-layout-admin-${variable})`),
    ),
    decl('--spacing-page-head-stacked', 'var(--bx-layout-page-head-media-stacked-max-height)'),
    decl('--spacing-section', 'var(--bx-layout-section-gap)'),
    decl('--spacing-section-mobile', 'var(--bx-layout-section-gap-mobile)'),
    decl('--spacing-section-md', 'var(--bx-layout-section-gap-md)'),
    decl('--spacing-statement', 'var(--bx-layout-statement-gap)'),
    decl('--spacing-footer', 'var(--bx-layout-footer-gap)'),
    decl('--spacing-footer-mobile', 'var(--bx-layout-footer-gap-mobile)'),
  );
  // bx-button: height (`min-h-button-md`, `w-button-md` for an icon-only button)
  // and horizontal padding (`px-button-md-x`)
  for (const size of Object.keys(BUTTON_SIZES)) {
    lines.push(
      decl(`--spacing-button-${size}`, `var(--bx-button-${size}-min-height)`),
      decl(`--spacing-button-${size}-x`, `var(--bx-button-${size}-padding-x)`),
    );
  }

  lines.push(decl('--blur-header', 'var(--bx-layout-header-blur)'));
  Object.keys(t.blur ?? {}).forEach(k => lines.push(decl(`--blur-${k}`, `var(--bx-blur-${k})`)));
  // an aside at the content edge and the remaining content width beside it (`grid-cols-aside`)
  lines.push(
    decl('--grid-template-columns-aside', 'var(--bx-layout-aside-width) minmax(0, 1fr)'),
    // A navigator keeps the aside minimum and grows with its workspace.
    decl(
      '--grid-template-columns-navigator',
      'max(var(--bx-layout-aside-width), 25%) minmax(0, 1fr)',
    ),
  );
  // logo, centred navigation and tools of the page header: equal columns, the last one never narrower than its tools
  lines.push(
    decl(
      '--grid-template-columns-header-center',
      'minmax(0, 1fr) minmax(0, 1fr) minmax(max-content, 1fr)',
    ),
  );
  // the section index in the left margin of the centred page column (`grid-cols-page-index`, `max-w-aside`)
  lines.push(
    decl(
      '--grid-template-columns-page-index',
      'minmax(0, 1fr) min(var(--bx-layout-page-column-width), 100%) minmax(0, 1fr)',
    ),
    decl('--container-aside', 'var(--bx-layout-aside-width)'),
  );
  // The accent utility always exists; its variable falls back to the heading face.
  FONTS.forEach(k => lines.push(decl(`--font-${k}`, `var(--bx-font-${k})`)));
  Object.keys(t.radius).forEach(k => lines.push(decl(`--radius-${k}`, `var(--bx-radius-${k})`)));
  Object.entries(t.elevation).forEach(([k, level]) => {
    const tint = `color-mix(in srgb, var(--tw-shadow-color, var(--bx-shadow)) ${num(level.opacity * 100)}%, transparent)`;
    const value = t.effects?.coloredShadows
      ? `var(--bx-shadow-${k}-geometry) ${tint}`
      : `var(--bx-shadow-${k})`;

    lines.push(decl(`--shadow-${k}`, value));
  });
  if (t.effects?.dropShadows) {
    Object.entries(t.elevation).forEach(([k, level]) =>
      lines.push(decl(`--drop-shadow-${k}`, dropShadow(level))),
    );
  }
  Object.keys(t.motion.curve).forEach(k => lines.push(decl(`--ease-${k}`, `var(--bx-ease-${k})`)));
  Object.entries(t.breakpoints).forEach(([k, px]) =>
    lines.push(decl(`--breakpoint-${k}`, rem(px))),
  );
  lines.push(
    decl('--container-content', 'var(--bx-layout-content-max-width)'),
    decl('--container-reading', 'var(--bx-layout-reading-width)'),
    // the reading column of the page frame
    decl('--container-measure', 'var(--bx-layout-reading-measure)'),
    // the centred column of a content page and the width to which its hero and cards break out
    decl('--container-page-column', 'var(--bx-layout-page-column-width)'),
    decl('--container-page-wide', 'var(--bx-layout-page-wide-width)'),
    // not `--container-statement`: `max-w-statement` would resolve to `--spacing-statement` (the 32 px gap) first
    decl('--container-statement-text', 'var(--bx-layout-statement-width)'),
    // the admin frame (issue 560): the column of header row and content, at most the workspace width unless that sets
    // it in by more than the inset on each side; a form in it at most two columns of fields
    decl(
      '--container-admin-column',
      'max(var(--bx-layout-admin-workspace-width), 100% - 2 * var(--bx-layout-admin-inset-max))',
    ),
    decl('--container-admin-form', 'var(--bx-layout-admin-form-width)'),
    '}',
  );

  assertUnambiguousThemeNames(lines);

  return lines;
}

// The page frame: the content width steps up at the 2xl breakpoint, and the root font size grows linearly from
// `layout.scale.from` to `layout.scale.max` percent at `layout.scale.to` (4K at 100 % scaling looks proportional, not
// empty). The slope assumes the 16 px browser default, like `rem()`; the percentage keeps a changed default. `:root`
// outranks the `html` rule of styles.scss.
function frame(t) {
  const { layout, breakpoints } = t;
  const { from, to, max } = layout.scale;
  const slope = String(Number(((((max - 100) / 100) * 16) / (to - from)).toFixed(6)));

  return [
    `@media (min-width: ${rem(breakpoints['2xl'])}) {`,
    '  :root {',
    decl('--bx-layout-content-max-width', rem(layout.contentMaxWidthLarge)).replace(/^/, '  '),
    '  }',
    '}',
    '',
    `@media (min-width: ${rem(from)}) {`,
    '  :root {',
    `    font-size: clamp(100%, calc(100% + (100vw - ${from}px) * ${slope}), ${max}%);`,
    '  }',
    '}',
  ];
}

// `themes` are all resolved themes (the default among them); without it only `t` is written.
export function emitTokensCss(t, themes = [t]) {
  const roles = Object.keys(t.schemes.light);
  const scheme = (tokens, name) =>
    schemeDeclarations(tokens, name).map(([property, value]) => decl(property, value));
  const palettes = tokens =>
    THEMED_PALETTES.flatMap(name =>
      tokens.palettes[name].map((hex, tone) => decl(`--bx-palette-${name}-${tone}`, hex)),
    );
  const themeRules = themes.flatMap(tokens => [
    ...(tokens === t ? [] : ['', `html[data-theme="${tokens.theme}"] {`, ...palettes(tokens), '}']),
    ...['light', 'dark'].flatMap(name => [
      '',
      `${themeSelector(tokens.theme, name)} {`,
      ...scheme(tokens, name),
      '}',
    ]),
  ]);

  return `${[
    NOTE,
    '',
    ':root {',
    ...scheme(t, 'light'),
    ...foundations(t),
    '}',
    '',
    ...frame(t),
    '',
    ...adminTouch(t),
    '',
    // Only the real shell changes global offsets; previews keep their height inside their own box.
    `@media (width < ${rem(t.breakpoints.sm)}) {`,
    '  :root:has(bx-public-header[data-bar="responsive"][data-phone-height="compact"]) {',
    '    --bx-layout-header-height: var(--bx-layout-header-height-phone-compact);',
    '  }',
    '}',
    '',
    ...themeRules,
    '',
    ...theme(t, roles),
  ].join('\n')}\n`;
}

export function emitBaseCss() {
  return `${[
    '/* Generated by frontend/tools/tokens/build.mjs. Entry point of `@reference "#basic.css"` and of styles.scss. */',
    '@layer theme, base, components, utilities;',
    '@import "tailwindcss/theme.css" layer(theme);',
    '@import "tailwindcss/utilities.css" layer(utilities);',
    '@import "./tokens.css";',
    '@import "./utilities.css";',
    '/* The dark: variant follows the effective scheme on <html> (data-scheme), the single source of truth. */',
    '@custom-variant dark (&:where([data-scheme="dark"], [data-scheme="dark"] *));',
    '',
    '@layer base {',
    '  sub, sup {',
    '    @apply static leading-0;',
    '  }',
    '  sup {',
    '    @apply align-super;',
    '  }',
    '  sub {',
    '    @apply align-sub;',
    '  }',
    '}',
  ].join('\n')}\n`;
}
