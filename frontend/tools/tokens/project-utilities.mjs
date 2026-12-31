// Optional build-out effects. No option means no emitted bytes and no changed starter utility.
import { num, rem } from './format.mjs';
const declarations = (body, indent = '  ') =>
  Object.entries(body).flatMap(([property, value]) =>
    typeof value === 'object'
      ? [`${indent}${property} {`, ...declarations(value, `${indent}  `), `${indent}}`]
      : [`${indent}${property}: ${value};`],
  );
const utility = (name, body) => [`@utility ${name} {`, ...declarations(body), '}', ''];

export function projectUtilities(tokens) {
  const lines = [];
  const accent = tokens.headingAccent;

  if (accent !== undefined) {
    const colors = accent.roles.map(role => `var(--bx-${role})`);
    const single = colors.length === 1;

    lines.push(
      ...utility(
        'heading-accent',
        single
          ? { color: colors[0] }
          : {
              color: colors[0],
              '@supports (background-clip: text)': {
                'background-image': `linear-gradient(to right, ${colors.join(', ')})`,
                'background-clip': 'text',
                '-webkit-background-clip': 'text',
                color: 'transparent',
              },
              '@media (forced-colors: active)': {
                'background-image': 'none',
                color: 'CanvasText',
              },
            },
      ),
    );
  }

  const band = tokens.texture.bandDark;
  if (band !== undefined) {
    const mix = (role, alpha) =>
      `color-mix(in srgb, var(--bx-${role}) ${num(alpha * 100)}%, transparent)`;
    lines.push(
      ...utility('bg-band-texture', {
        'background-image': [
          `radial-gradient(circle, ${mix('on-band-dark', band.grid.opacity)} 1px, transparent 1.5px)`,
          `radial-gradient(ellipse at 10% 0%, ${mix('on-band-dark-link', band.glow.primary)}, transparent)`,
          `radial-gradient(ellipse at 95% 100%, ${mix('on-band-dark-accent', band.glow.secondary)}, transparent)`,
        ].join(', '),
        'background-size': `${rem(band.grid.size)} ${rem(band.grid.size)}, auto, auto`,
        'background-repeat': 'repeat, no-repeat, no-repeat',
      }),
    );
  }

  const glass = tokens.glass.bandDark;
  if (glass !== undefined) {
    const fallback = {
      'background-color': 'var(--bx-band-glass)',
      '-webkit-backdrop-filter': 'none',
      'backdrop-filter': 'none',
    };
    const frame = {
      'border-width': '1px',
      'border-style': 'solid',
      'border-color': 'var(--bx-on-band-dark-line)',
    };
    lines.push(
      ...utility('glass-band-dark', {
        ...fallback,
        ...frame,
        '@supports (backdrop-filter: blur(1px))': {
          'background-color': `color-mix(in srgb, var(--bx-on-band-dark) ${num(glass.alpha * 100)}%, transparent)`,
          '-webkit-backdrop-filter': `blur(var(--bx-blur-${glass.blur}))`,
          'backdrop-filter': `blur(var(--bx-blur-${glass.blur}))`,
        },
        '@media (prefers-reduced-transparency: reduce)': fallback,
      }),
    );
    lines.push(...utility('glass-band-dark-solid', { ...fallback, ...frame }));
  }

  return lines;
}
