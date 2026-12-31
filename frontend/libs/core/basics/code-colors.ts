import { contrastRatio, roleOf } from './contrast.ts';
import type { ResolvedTokens, SchemeName } from './types.ts';

export const CODE_COLOR_ROLES = ['primary', 'secondary', 'tertiary', 'error', 'outline'] as const;

/** Aliases of existing roles only: a syntax colour that fails AA uses the approved neutral fallback. */
export function codeColorRole(tokens: ResolvedTokens, scheme: SchemeName, role: string): string {
  const roles = tokens.schemes[scheme];
  return contrastRatio(roleOf(roles, role).hex, roleOf(roles, 'surface-container-low').hex) >= 4.5
    ? role
    : 'on-surface-variant';
}
