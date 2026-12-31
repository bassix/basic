import { runInThisContext } from 'node:vm';

import defaultTokensJson from '../../../../design/tokens.default.json';

import { resolveTheme } from './resolve.ts';
import type { TokenBase } from './types.ts';

// jsdom omits structuredClone; use Node's native implementation for this fixture.
const structuredClone = runInThisContext('structuredClone') as typeof globalThis.structuredClone;

describe('resolved font copies', () => {
  it('isolates font roles, source tokens and subsequent resolutions from returned font mutations', () => {
    const fixture = structuredClone(defaultTokensJson) as unknown as TokenBase;

    fixture.font = {
      sans: { family: 'Shared Face', fallbacks: ['system-ui'] },
      heading: { use: 'sans' },
      body: { use: 'sans' },
      mono: { use: 'sans' },
      accent: { family: 'Accent Face', fallbacks: ['cursive'] },
    };

    const before = JSON.stringify(fixture);
    const resolved = resolveTheme(fixture, 'basic');

    resolved.font.heading.family = 'Changed Heading';
    resolved.font.heading.fallbacks.push('Heading Fallback');

    expect(resolved.font.body).toEqual({ family: 'Shared Face', fallbacks: ['system-ui'] });
    expect(resolved.font.mono).toEqual({ family: 'Shared Face', fallbacks: ['system-ui'] });
    expect(JSON.stringify(fixture)).toBe(before);

    const accent = resolved.font.accent;

    if (accent === undefined) {
      throw new Error('The fixture must resolve an accent font.');
    }

    accent.family = 'Changed Accent';
    accent.fallbacks.push('Accent Fallback');

    expect(fixture.font.accent).toEqual({ family: 'Accent Face', fallbacks: ['cursive'] });
    expect(JSON.stringify(fixture)).toBe(before);
    expect(resolveTheme(fixture, 'basic').font).toEqual({
      heading: { family: 'Shared Face', fallbacks: ['system-ui'] },
      body: { family: 'Shared Face', fallbacks: ['system-ui'] },
      mono: { family: 'Shared Face', fallbacks: ['system-ui'] },
      accent: { family: 'Accent Face', fallbacks: ['cursive'] },
    });
  });
});
