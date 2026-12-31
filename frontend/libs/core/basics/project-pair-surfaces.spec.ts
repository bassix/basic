import defaultTokensJson from '../../../../design/tokens.default.json';

import { projectPairs } from './project-roles.ts';
import type { TokenBase } from './types.ts';

const fresh = (...names: ('text-variant' | 'card' | 'line')[]): TokenBase => {
  const tokens = JSON.parse(JSON.stringify(defaultTokensJson)) as TokenBase;
  delete tokens.headingAccent;

  for (const scheme of ['light', 'dark'] as const) {
    for (const name of [
      'text-variant',
      'card',
      'line',
      'on-band-dark-accent',
      'on-band-dark-line',
      'on-band-dark-fill',
      'band-deeper',
    ]) {
      delete tokens.roles[scheme][name];
    }
    for (const name of names) {
      tokens.roles[scheme][name] = { palette: 'neutral', tone: 50 };
    }
  }

  return tokens;
};

describe('projectPairs optional surfaces', () => {
  it('returns no requirements without optional roles', () => {
    expect(projectPairs(fresh())).toEqual([]);
  });

  it('requires secondary text contrast on the four standard grounds', () => {
    expect(projectPairs(fresh('text-variant'))).toEqual([
      { foreground: 'text-variant', background: 'surface', kind: 'text', minRatio: 4.5 },
      { foreground: 'text-variant', background: 'background', kind: 'text', minRatio: 4.5 },
      {
        foreground: 'text-variant',
        background: 'surface-container-low',
        kind: 'text',
        minRatio: 4.5,
      },
      { foreground: 'text-variant', background: 'glass', kind: 'text', minRatio: 4.5 },
    ]);
  });

  it('requires the four standard text foregrounds and a focus ring on cards', () => {
    expect(projectPairs(fresh('card'))).toEqual([
      { foreground: 'on-surface', background: 'card', kind: 'text', minRatio: 4.5 },
      { foreground: 'on-surface-variant', background: 'card', kind: 'text', minRatio: 4.5 },
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 4.5 },
      { foreground: 'link', background: 'card', kind: 'text', minRatio: 4.5 },
      { foreground: 'focus-ring', background: 'card', kind: 'non-text', minRatio: 3 },
    ]);
  });

  it('requires line contrast on the surface without a card role', () => {
    expect(projectPairs(fresh('line'))).toEqual([
      { foreground: 'line', background: 'surface', kind: 'non-text', minRatio: 3 },
    ]);
  });

  it('adds the conditional card pairs and leaves the combined fixture unchanged', () => {
    const tokens = fresh('text-variant', 'card', 'line');
    const before = JSON.parse(JSON.stringify(tokens)) as TokenBase;

    const pairs = projectPairs(tokens);

    expect(pairs).toHaveLength(12);
    expect(pairs).toEqual(
      expect.arrayContaining([
        { foreground: 'text-variant', background: 'surface', kind: 'text', minRatio: 4.5 },
        { foreground: 'text-variant', background: 'background', kind: 'text', minRatio: 4.5 },
        {
          foreground: 'text-variant',
          background: 'surface-container-low',
          kind: 'text',
          minRatio: 4.5,
        },
        { foreground: 'text-variant', background: 'glass', kind: 'text', minRatio: 4.5 },
        { foreground: 'on-surface', background: 'card', kind: 'text', minRatio: 4.5 },
        { foreground: 'on-surface-variant', background: 'card', kind: 'text', minRatio: 4.5 },
        { foreground: 'heading', background: 'card', kind: 'text', minRatio: 4.5 },
        { foreground: 'link', background: 'card', kind: 'text', minRatio: 4.5 },
        { foreground: 'text-variant', background: 'card', kind: 'text', minRatio: 4.5 },
        { foreground: 'focus-ring', background: 'card', kind: 'non-text', minRatio: 3 },
        { foreground: 'line', background: 'surface', kind: 'non-text', minRatio: 3 },
        { foreground: 'line', background: 'card', kind: 'non-text', minRatio: 3 },
      ]),
    );
    expect(tokens).toEqual(before);
  });
});
