// utilities.css (R-93-04): typography composites from type.scale.display, the dense admin scale (`text-dense`,
// `text-dense-<style>`, reading the `--bx-dense-*` variables), the z-index layer utilities and the surface utilities
// `bg-texture`, `glass` and `glass-solid` (R-21-70, R-21-71), and the page frame utilities `frame-*`.
//
// Mobile rule (suffix `-m`): the style drops two steps of the scale when its step is 4 or higher (display-1,
// headline-1, headline-2), one step from step 1 up (headline-3 to headline-6), and stays unchanged below that
// (title, body, label never shrink on small screens).
import { CODE_COLOR_ROLES } from '../../libs/core/basics/code-colors.ts';

import { NOTE, num, rem } from './format.mjs';
import { projectUtilities } from './project-utilities.mjs';

const mobileSteps = step => (step >= 4 ? 2 : step >= 1 ? 1 : 0);
const bodyFont = name =>
  name === 'label' || name === 'lead' || name.startsWith('body') || name.startsWith('reading');

// The regular-weight lead (`text-lead`): step 0.5 in the body face, 400, the body line height. A token file may declare
// its own `lead` style; without one this default applies, so a build-out can use it without a token decision.
const LEAD = { step: 0.5, weight: 400, line: 'body' };
const styleOf = (t, name) =>
  t.type.scale.display.styles[name] ?? {
    ...LEAD,
    letterSpacing: t.type.scale.display.styles['body-1'].letterSpacing,
  };
const styleNames = t => [...new Set([...Object.keys(t.type.scale.display.styles), 'lead'])];

// The font-weight utilities of a build-out (`weight-regular` ... `weight-bold`); Tailwind's `font-bold` stays rejected.
const WEIGHTS = { regular: 400, medium: 500, semibold: 600, bold: 700 };

// Values of one display style; `mobile` drops steps per the mobile rule. The utilities and the `--bx-type-*` variables
// (emit-css.mjs) both read it, so they cannot drift apart.
export function typeStyle(t, name, mobile = false) {
  const { base, ratio, lineHeight, headingLineHeight } = t.type.scale.display;
  const style = styleOf(t, name);
  // `stepMobile` (optional) sets the step below md; without it the mobile rule drops steps
  const step = mobile ? (style.stepMobile ?? style.step - mobileSteps(style.step)) : style.step;

  return {
    family: name === 'mark' ? 'mono' : bodyFont(name) ? 'body' : 'heading',
    size: rem(base * ratio ** step),
    lineHeight: num(
      style.lineHeight ?? (style.line === 'heading' ? headingLineHeight : lineHeight),
    ),
    weight: String(style.weight),
    letterSpacing: `${num(style.letterSpacing)}em`,
  };
}

// Shared with the inline theme aliases. Declare these on a panel too: raw references to
// inline theme aliases need not be emitted or recomputed below a measured header.
export const STICKY_OFFSETS = {
  '--spacing-sticky-offset':
    'calc(var(--bx-layout-header-height) + var(--bx-header-extra, 0px) + var(--bx-layout-sticky-gap))',
  '--spacing-below-sticky-offset':
    'calc(100dvh - var(--bx-layout-header-height) - var(--bx-header-extra, 0px) - 2 * var(--bx-layout-sticky-gap))',
};

function utility(name, body) {
  return [`@utility ${name} {`, ...Object.entries(body).map(([k, v]) => `  ${k}: ${v};`), '}', ''];
}

// The grain tile (R-21-70): feTurbulence as an inline SVG, desaturated, its opacity baked into the rect so the data URI
// is one small file-free value. Only the characters a CSS url("...") needs are escaped.
export function grainUri({ opacity, baseFrequency, octaves, size }) {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}'>` +
    `<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='${num(baseFrequency)}' numOctaves='${octaves}' stitchTiles='stitch'/>` +
    `<feColorMatrix type='saturate' values='0'/></filter>` +
    `<rect width='100%' height='100%' filter='url(#n)' opacity='${num(opacity)}'/></svg>`;

  return `data:image/svg+xml,${svg.replaceAll('%', '%25').replaceAll('<', '%3C').replaceAll('>', '%3E').replaceAll('#', '%23')}`;
}

const tint = (color, name) => `color-mix(in srgb, ${color} var(--bx-texture-${name}), transparent)`;
const glow = (shape, color, name) => `radial-gradient(${shape}, ${tint(color, name)}, transparent)`;

// Page texture and glass surfaces. Everything reads `--bx-texture-*`, `--bx-glass*` and the role variables, so the
// utilities follow the theme and the scheme on <html>. `glass` starts solid (the fallback of the contrast pairs) and
// turns translucent only where backdrop-filter works; reduced transparency restores the solid fill after that.
function surfaces(t) {
  const lines = utility('bg-texture', {
    'background-image': [
      `radial-gradient(circle, ${tint('var(--bx-texture-tint)', 'grid-opacity')} 1px, transparent 1.5px)`,
      `url("${grainUri(t.texture.grain)}")`,
      glow('ellipse 70% 55% at 10% 0%', 'var(--bx-texture-tint)', 'glow-primary'),
      glow('ellipse 60% 50% at 95% 100%', 'var(--bx-secondary)', 'glow-secondary'),
    ].join(',\n    '),
    'background-size':
      'var(--bx-texture-grid-size) var(--bx-texture-grid-size), var(--bx-texture-grain-size) var(--bx-texture-grain-size), auto, auto',
    'background-repeat': 'repeat, repeat, no-repeat, no-repeat',
  });
  const solid = {
    'background-color': 'var(--bx-glass)',
    'border-width': '1px',
    'border-style': 'solid',
    'border-color': 'var(--bx-outline-variant)',
    'box-shadow': 'var(--bx-shadow-low)',
  };
  const supports = '(backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))';
  const blur = 'blur(var(--bx-layout-header-blur)) saturate(1.2)';

  lines.push(
    '@utility glass {',
    ...Object.entries(solid).map(([k, v]) => `  ${k}: ${v};`),
    '',
    `  @supports (${supports}) {`,
    '    background-color: color-mix(in srgb, var(--bx-glass) var(--bx-glass-alpha), transparent);',
    `    -webkit-backdrop-filter: ${blur};`,
    `    backdrop-filter: ${blur};`,
    '  }',
    '',
    '  @media (prefers-reduced-transparency: reduce) {',
    '    background-color: var(--bx-glass);',
    '    -webkit-backdrop-filter: none;',
    '    backdrop-filter: none;',
    '  }',
    '}',
    '',
    ...utility('glass-solid', {
      ...solid,
      '-webkit-backdrop-filter': 'none',
      'backdrop-filter': 'none',
    }),
    // The soft band behind the head of a content page: a primary and a secondary glow, faded out downwards by a mask,
    // so the band has no edge behind the hero image. The glows are stronger than the page texture (R-21-70).
    ...utility('bg-page-glow', {
      'background-image':
        'radial-gradient(60% 100% at 12% 0, color-mix(in srgb, var(--bx-primary) 16%, transparent), transparent 70%), radial-gradient(50% 90% at 92% 0, color-mix(in srgb, var(--bx-secondary) 14%, transparent), transparent 70%)',
      '-webkit-mask-image': 'linear-gradient(black 35%, transparent)',
      'mask-image': 'linear-gradient(black 35%, transparent)',
    }),
    // the number of an ordered list item in a pseudo-element (`before:content-list-number`), for the steps of a text
    ...utility('content-list-number', {
      '--tw-content': 'counter(list-item)',
      content: 'var(--tw-content)',
    }),
    // an empty line of text in a pseudo-element (`before:content-line`), only where a part of the page sets
    // `--bx-line`: an icon or a checkbox then stands with its middle on the line beside it, not with its lower edge
    ...utility('content-line', {
      '--tw-content': 'var(--bx-line, none)',
      content: 'var(--tw-content)',
    }),
  );

  return lines;
}

// The page frame: one grid with the lines full, content and reading. `frame-grid` is the grid itself (only
// bx-page-frame uses it), `frame-full`, `frame-content` and `frame-reading` place a child in a column,
// `frame-subgrid` hands the tracks to a child that has children of its own. `frame-page-column` and
// `frame-page-wide` centre a block child of a full-width page host in the content-page column
// (`layout.pageColumnWidth`) and in the wider one. The reading column is a track of its own, so it starts
// at the content edge; the track behind it takes the rest of the content width.
function frame() {
  const gutter = 'var(--bx-layout-gutter)';
  const reading = 'var(--bx-layout-reading-measure)';
  const content = 'var(--bx-layout-content-max-width)';

  return [
    ...utility('frame-grid', {
      display: 'grid',
      'grid-template-columns': [
        `[full-start] minmax(${gutter}, 1fr)`,
        `[content-start] min(${reading}, 100% - 2 * ${gutter})`,
        `[reading-end] minmax(0, calc(${content} - ${reading}))`,
        `[content-end] minmax(${gutter}, 1fr) [full-end]`,
      ].join(' '),
    }),
    // the optional page frame (`layout.frame`, issue 1165): a centred box with a shadow; neutral while the frame is off
    ...utility('page-box', {
      'max-width': 'var(--bx-layout-frame-width)',
      'margin-inline': 'auto',
      'box-shadow': 'var(--bx-layout-frame-shadow)',
      'background-color': 'var(--bx-layout-frame-fill)',
    }),
    ...utility('frame-subgrid', { display: 'grid', 'grid-template-columns': 'subgrid' }),
    ...utility('frame-full', { 'grid-column': 'full' }),
    ...utility('frame-content', { 'grid-column': 'content' }),
    ...utility('frame-reading', { 'grid-column': 'content-start / reading-end' }),
    // the centred reading column of a content page and the wider one its hero and cards break out to: a block of a
    // full-width page host, centred by auto margins (a grid alignment is not honoured by every browser) and in the
    // gutter on a narrow screen
    ...['column', 'wide'].flatMap(kind =>
      utility(`frame-page-${kind}`, {
        width: `min(var(--bx-layout-page-${kind}-width), 100% - 2 * ${gutter})`,
        'margin-inline': 'auto',
      }),
    ),
  ];
}

export function emitUtilitiesCss(t) {
  const lines = [NOTE, ''];

  // Keep intrinsic word widths for table scrolling; constrained labels still break an oversized word.
  lines.push(
    ...utility('hyphens-label', {
      hyphens: 'none',
      'overflow-wrap': 'break-word',
    }),
  );

  for (const role of CODE_COLOR_ROLES) {
    lines.push(...utility(`text-code-${role}`, { color: `var(--bx-code-${role})` }));
  }

  for (const mobile of [false, true]) {
    for (const name of styleNames(t)) {
      const style = typeStyle(t, name, mobile);

      lines.push(
        ...utility(mobile ? `text-${name}-m` : `text-${name}`, {
          'font-family': `var(--bx-font-${style.family})`,
          'font-size': style.size,
          'line-height': style.lineHeight,
          'font-weight': style.weight,
          'letter-spacing': style.letterSpacing,
        }),
      );
    }
  }

  // Consumer aliases retain the existing composite when the optional project role is absent.
  const consumers = {
    reading: ['reading', 'body-1'],
    'reading-button': ['reading', 'label'],
    'reading-quote': ['reading-quote', null],
    'editorial-quote': ['reading-quote', 'body-1'],
    'band-heading': ['band-heading', 'headline-3'],
    'mark-body': ['mark', 'body-2'],
    'mark-label': ['mark', 'label'],
    'mark-title': ['mark', 'title'],
  };
  for (const [alias, [role, fallback]] of Object.entries(consumers)) {
    for (const mobile of [false, true]) {
      const present = Object.hasOwn(t.type.scale.display.styles, role);
      const phone = mobile && (present || alias === 'band-heading');
      const style = present || fallback ? typeStyle(t, present ? role : fallback, phone) : null;
      const body = style
        ? {
            'font-family': `var(--bx-font-${style.family})`,
            'font-size': style.size,
            'line-height': style.lineHeight,
            'font-weight': style.weight,
            'letter-spacing': style.letterSpacing,
          }
        : { 'font-size': 'inherit' };
      // Editorial buttons keep the existing label family and weight; their size follows reading.
      if (alias === 'reading-button') {
        const label = typeStyle(t, 'label');
        body['font-family'] = 'var(--bx-font-body)';
        body['font-weight'] = label.weight;
        body['letter-spacing'] = label.letterSpacing;
      }
      lines.push(...utility(`type-${alias}${mobile ? '-m' : ''}`, body));
    }
  }
  // Compact and muted consumers each retain their own fallback composite.
  for (const alias of ['small', 'muted', 'toolbar']) {
    const present = Object.hasOwn(t.type.scale.display.styles, 'mark');
    const style = present ? typeStyle(t, 'mark') : null;
    lines.push(
      ...utility(
        `type-mark-${alias}`,
        style
          ? {
              'font-family': 'var(--bx-font-mono)',
              'font-size': style.size,
              'line-height': style.lineHeight,
              'font-weight': style.weight,
              'letter-spacing': style.letterSpacing,
            }
          : alias === 'muted'
            ? {
                'font-family': 'var(--bx-font-body)',
                'font-size': typeStyle(t, 'body-2').size,
                'line-height': typeStyle(t, 'body-2').lineHeight,
                'font-weight': '600',
                'letter-spacing': typeStyle(t, 'body-2').letterSpacing,
              }
            : {
                'font-family': 'var(--bx-font-body)',
                'font-size': `var(--bx-dense-${alias === 'toolbar' ? 'h2' : 'small'}-size)`,
                'line-height': `var(--bx-dense-${alias === 'toolbar' ? 'h2' : 'small'}-line-height)`,
                'font-weight': `var(--bx-dense-${alias === 'toolbar' ? 'h2' : 'small'}-weight)`,
                'letter-spacing': `var(--bx-dense-${alias === 'toolbar' ? 'h2' : 'small'}-tracking)`,
              },
      ),
    );
  }

  lines.push(
    ...utility('type-mark-regular', {
      'font-weight': Object.hasOwn(t.type.scale.display.styles, 'mark')
        ? typeStyle(t, 'mark').weight
        : '400',
    }),
  );

  for (const [name, weight] of Object.entries(WEIGHTS)) {
    lines.push(...utility(`weight-${name}`, { 'font-weight': String(weight) }));
  }

  const family = name => (name === 'mono' ? 'mono' : name.startsWith('h') ? 'heading' : 'body');
  const v = name => `var(--bx-dense-${name})`;

  lines.push(
    ...utility('text-dense', {
      'font-family': 'var(--bx-font-body)',
      'font-size': v('base-size'),
      'line-height': v('line-height'),
      'letter-spacing': v('letter-spacing'),
    }),
  );

  for (const name of Object.keys(t.type.scale.dense.styles)) {
    lines.push(
      ...utility(`text-dense-${name}`, {
        'font-family': `var(--bx-font-${family(name)})`,
        'font-size': v(`${name}-size`),
        'line-height': v(`${name}-line-height`),
        'font-weight': v(`${name}-weight`),
        'letter-spacing': v(`${name}-tracking`),
        ...(t.type.scale.dense.styles[name].tabular
          ? { 'font-variant-numeric': 'tabular-nums' }
          : {}),
      }),
    );

    // the size below md as a utility of its own, for a specimen and for a screen that sets it by hand
    if (t.type.scale.dense.styles[name].sizeCompact !== undefined) {
      lines.push(
        ...utility(`text-dense-${name}-compact`, { 'font-size': v(`${name}-size-compact`) }),
      );
    }
  }

  for (const name of Object.keys(t.z)) {
    lines.push(...utility(`z-${name}`, { 'z-index': `var(--bx-z-${name})` }));
  }

  lines.push(...surfaces(t));
  lines.push(...projectUtilities(t));
  lines.push(...frame());
  lines.push(
    ...utility('side-panel', {
      ...STICKY_OFFSETS,
      position: 'sticky',
      'align-self': 'start',
      'min-width': '0',
      top: 'var(--bx-side-panel-top, var(--spacing-sticky-offset))',
      'max-height': 'var(--bx-side-panel-height, var(--spacing-below-sticky-offset))',
      'overflow-y': 'auto',
      'overscroll-behavior': 'contain',
    }),
  );
  // Bounded screen and dialog scroll areas use their own dimensions instead of the page header offset.
  for (const dialog of [false, true]) {
    lines.push(
      ...utility(dialog ? 'side-panel-dialog-scrollport' : 'side-panel-scrollport', {
        'container-type': 'size',
        '--bx-side-panel-top': dialog
          ? 'calc(0 * var(--bx-space-unit))'
          : 'var(--bx-layout-sticky-gap)',
        '--bx-side-panel-height': dialog
          ? '100cqb'
          : 'calc(100cqb - 2 * var(--bx-layout-sticky-gap))',
      }),
    );
  }
  lines.push(
    ...utility('grid-cols-label-value', { 'grid-template-columns': 'max-content minmax(0, 1fr)' }),
  );
  // Ratios come from the same artwork metadata as the img/source dimensions, including compact header logos.
  lines.push(...utility('aspect-logo', { 'aspect-ratio': 'var(--bx-logo-ratio)' }));
  lines.push(...utility('aspect-logo-compact', { 'aspect-ratio': 'var(--bx-logo-compact-ratio)' }));

  return lines.join('\n').replace(/\n+$/, '\n');
}
