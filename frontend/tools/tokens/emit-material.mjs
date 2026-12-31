// material-theme.scss (R-93-05, issue #77): the Angular Material system variables `--mat-sys-*` on `html`,
// every one of them set to a generated `--bx-*` variable, so Material components and the utilities show the
// same values and follow the class switch on <html>. Material computes no colour. `mat.theme()` is only
// called for structure and density (it emits the corner and state defaults and, with a density below 0, the
// component density tokens); `mat.theme-overrides()` then replaces the colour, typography, elevation and
// shape values. The key lists below are the system variables of Angular Material 22
// (core/tokens/m3/_md-sys-*.scss); the Jest test material-theme.spec.ts compiles the file and fails when
// Material gains a variable that is not covered here.
import { typeStyle } from './emit-utilities.mjs';
import { NOTE } from './format.mjs';

// Every colour role of `md-sys-color-values-light`. The roles must exist in tokens.json (checked, see below).
const COLORS = [
  'background',
  'error',
  'error-container',
  'inverse-on-surface',
  'inverse-primary',
  'inverse-surface',
  'on-background',
  'on-error',
  'on-error-container',
  'on-primary',
  'on-primary-container',
  'on-primary-fixed',
  'on-primary-fixed-variant',
  'on-secondary',
  'on-secondary-container',
  'on-secondary-fixed',
  'on-secondary-fixed-variant',
  'on-surface',
  'on-surface-variant',
  'on-tertiary',
  'on-tertiary-container',
  'on-tertiary-fixed',
  'on-tertiary-fixed-variant',
  'outline',
  'outline-variant',
  'primary',
  'primary-container',
  'primary-fixed',
  'primary-fixed-dim',
  'scrim',
  'secondary',
  'secondary-container',
  'secondary-fixed',
  'secondary-fixed-dim',
  'shadow',
  'surface',
  'surface-bright',
  'surface-container',
  'surface-container-high',
  'surface-container-highest',
  'surface-container-low',
  'surface-container-lowest',
  'surface-dim',
  'surface-tint',
  'surface-variant',
  'tertiary',
  'tertiary-container',
  'tertiary-fixed',
  'tertiary-fixed-dim',
];

// Material type role to style of the display scale. The scale has eleven steps against Material's fifteen
// roles, so the small end shares styles: body-medium and body-small read body-2, title-small reads title,
// every label role reads label.
const TYPE_ROLES = {
  'display-large': 'display-1',
  'display-medium': 'headline-1',
  'display-small': 'headline-2',
  'headline-large': 'headline-3',
  'headline-medium': 'headline-4',
  'headline-small': 'headline-5',
  'title-large': 'headline-6',
  'title-medium': 'title',
  'title-small': 'title',
  'body-large': 'body-1',
  'body-medium': 'body-2',
  'body-small': 'body-2',
  'label-large': 'label',
  'label-medium': 'label',
  'label-small': 'label',
};

// Material's own corner names to the radius tokens: sm and md for the small corners, lg for large and extra large.
const CORNERS = {
  none: 'none',
  'extra-small': 'sm',
  small: 'md',
  medium: 'md',
  large: 'lg',
  'extra-large': 'lg',
  full: 'full',
};

// Material elevation level to shadow token (four tokens for six levels).
const LEVELS = ['none', 'low', 'low', 'medium', 'medium', 'high'];

const bx = name => `var(--bx-${name})`;
const quote = value => `"${value}"`;
const entry = (name, value) => `    ${name}: ${value},`;

function colors(schemes) {
  const missing = COLORS.filter(
    role => !Object.hasOwn(schemes.light, role) || !Object.hasOwn(schemes.dark, role),
  );

  if (missing.length > 0) {
    throw new Error(
      `Material needs the colour roles ${missing.join(', ')}; add them to tokens.json roles`,
    );
  }

  return COLORS.map(role => entry(role, bx(role)));
}

function typography(t) {
  const lines = [];

  for (const [role, style] of Object.entries(TYPE_ROLES)) {
    const font = bx(`font-${typeStyle(t, style).family === 'body' ? 'body' : 'heading'}`);
    const size = bx(`type-${style}-size`);
    const weight = bx(`type-${style}-weight`);
    // Material expects a length: size times the unitless line height of the style
    const lineHeight = `calc(${size} * ${bx(`type-${style}-line-height`)})`;
    const prefix = `--mat-sys-${role}`;

    lines.push(
      entry(
        role,
        quote(
          `var(${prefix}-weight) var(${prefix}-size) / var(${prefix}-line-height) var(${prefix}-font)`,
        ),
      ),
      entry(`${role}-font`, font),
      entry(`${role}-line-height`, lineHeight),
      entry(`${role}-size`, size),
      entry(`${role}-tracking`, bx(`type-${style}-tracking`)),
      entry(`${role}-weight`, weight),
    );

    if (role.startsWith('label-') && role !== 'label-small') {
      lines.push(entry(`${role}-weight-prominent`, bx('type-weight-bold')));
    }
  }

  return lines;
}

function shape() {
  const corner = name => bx(`radius-${CORNERS[name]}`);
  const none = bx('radius-none');
  const four = (a, b, c, d) => quote([a, b, c, d].join(' '));

  return [
    entry('corner-none', corner('none')),
    entry('corner-extra-small', corner('extra-small')),
    entry('corner-extra-small-top', four(corner('extra-small'), corner('extra-small'), none, none)),
    entry('corner-small', corner('small')),
    entry('corner-medium', corner('medium')),
    entry('corner-large', corner('large')),
    entry('corner-large-end', four(none, corner('large'), corner('large'), none)),
    entry('corner-large-start', four(corner('large'), none, none, corner('large'))),
    entry('corner-large-top', four(corner('large'), corner('large'), none, none)),
    entry('corner-extra-large', corner('extra-large')),
    entry('corner-extra-large-top', four(corner('extra-large'), corner('extra-large'), none, none)),
    entry('corner-full', corner('full')),
  ];
}

export function emitMaterialScss(t) {
  const missingShadows = LEVELS.filter(level => !Object.hasOwn(t.elevation, level));
  const missingRadii = Object.values(CORNERS).filter(name => !Object.hasOwn(t.radius, name));

  if (missingShadows.length > 0 || missingRadii.length > 0) {
    throw new Error(
      `Material needs the elevation and radius tokens ${[...missingShadows, ...missingRadii].join(', ')}`,
    );
  }

  const overrides = [
    ...colors(t.schemes),
    ...LEVELS.map((level, index) => entry(`level${index}`, bx(`shadow-${level}`))),
    ...typography(t),
    ...shape(),
  ];

  return `${[
    `// ${NOTE.slice(3, -3).trim()}`,
    "@use '@angular/material' as mat;",
    '',
    'html {',
    '  @include mat.theme((density: 0));',
    '  @include mat.theme-overrides((',
    ...overrides,
    '  ));',
    '',
    '  // Palette values that Material components read directly. The state layer opacities keep the Material defaults',
    '  // (no design token exists for them).',
    `  --mat-sys-neutral10: ${bx('palette-neutral-10')};`,
    `  --mat-sys-neutral-variant20: ${bx('palette-neutral-variant-20')};`,
    '}',
  ].join('\n')}\n`;
}
