import type { Roles } from './contrast.ts';
import { normalizeHex, toneOf } from './palette.ts';
import type { ContrastPair, SchemeName, TokenBase } from './types.ts';

const TEXT_CONTRAST = 4.5;
const GRAPHIC_CONTRAST = 3;

/** Project colours share the categorical ground/graphic rule; declared text always requires AA. */
export function projectColorPairs(project: TokenBase['project']): ContrastPair[] {
  return Object.entries(project?.colors ?? {}).flatMap(([name, color]) => [
    ...(color.on === undefined
      ? []
      : [
          {
            foreground: `on-project-${name}`,
            background: `project-${name}`,
            kind: 'text' as const,
            minRatio: TEXT_CONTRAST,
          },
        ]),
    {
      foreground: `project-${name}`,
      background: 'surface',
      kind: 'non-text' as const,
      minRatio: GRAPHIC_CONTRAST,
      ...(color.use !== 'graphic' && { informational: true as const }),
    },
  ]);
}

/** Fixed values are emitted by the shared theme CSS path, including runtime seed overrides. */
export function projectColorRoles(project: TokenBase['project'], scheme: SchemeName): Roles {
  const entries = Object.entries(project?.colors ?? {}).flatMap(
    ([name, color]): [string, string][] => {
      const roles: [string, string][] = [[`project-${name}`, color[scheme]]];

      if (color.on !== undefined) {
        roles.push([
          `on-project-${name}`,
          typeof color.on === 'string' ? color.on : color.on[scheme],
        ]);
      }

      return roles;
    },
  );

  return Object.fromEntries(
    entries.map(([name, value]) => {
      const hex = normalizeHex(value, `${name} ${scheme}`);

      return [name, { palette: 'fixed', tone: Math.round(toneOf(hex)), hex, fixed: true }];
    }),
  );
}
