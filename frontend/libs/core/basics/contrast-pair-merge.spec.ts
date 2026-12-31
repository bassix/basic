import { mergePairs } from './project-roles.ts';
import type { ContrastPair } from './types.ts';

const freezePairs = (pairs: ContrastPair[]): readonly ContrastPair[] => {
  for (const pair of pairs) Object.freeze(pair);
  return Object.freeze(pairs);
};

describe('mergePairs', () => {
  it('returns no requirements for empty input', () => {
    const pairs = freezePairs([]);

    expect(mergePairs(pairs)).toEqual([]);
    expect(pairs).toEqual([]);
  });

  it.each([false, true])('keeps the strongest complete requirement (reversed: %s)', reversed => {
    const requirements: ContrastPair[] = [
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 3 },
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 4.5 },
      {
        foreground: 'heading',
        background: 'card',
        kind: 'text',
        minRatio: 7,
        note: 'Strongest heading contract',
      },
    ];
    if (reversed) requirements.reverse();
    const before = requirements.map(pair => ({ ...pair }));
    const pairs = freezePairs(requirements);

    expect(mergePairs(pairs)).toEqual([
      {
        foreground: 'heading',
        background: 'card',
        kind: 'text',
        minRatio: 7,
        note: 'Strongest heading contract',
      },
    ]);
    expect(pairs).toEqual(before);
  });

  it('preserves pairs that share only a foreground or background', () => {
    const pairs = freezePairs([
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 4.5 },
      { foreground: 'heading', background: 'surface', kind: 'text', minRatio: 4.5 },
      { foreground: 'link', background: 'card', kind: 'text', minRatio: 4.5 },
    ]);
    const expected: ContrastPair[] = [
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 4.5 },
      { foreground: 'heading', background: 'surface', kind: 'text', minRatio: 4.5 },
      { foreground: 'link', background: 'card', kind: 'text', minRatio: 4.5 },
    ];

    expect(mergePairs(pairs)).toEqual(expected);
    expect(pairs).toEqual(expected);
  });

  it('keeps reversed foreground and background combinations distinct', () => {
    const pairs = freezePairs([
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 4.5 },
      { foreground: 'card', background: 'heading', kind: 'text', minRatio: 3 },
    ]);
    const expected: ContrastPair[] = [
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 4.5 },
      { foreground: 'card', background: 'heading', kind: 'text', minRatio: 3 },
    ];

    expect(mergePairs(pairs)).toEqual(expected);
    expect(pairs).toEqual(expected);
  });

  it('replaces a weaker requirement without moving its first position', () => {
    const pairs = freezePairs([
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 3 },
      { foreground: 'link', background: 'card', kind: 'text', minRatio: 4.5 },
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 7 },
    ]);

    expect(mergePairs(pairs)).toEqual([
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 7 },
      { foreground: 'link', background: 'card', kind: 'text', minRatio: 4.5 },
    ]);
    expect(pairs).toEqual([
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 3 },
      { foreground: 'link', background: 'card', kind: 'text', minRatio: 4.5 },
      { foreground: 'heading', background: 'card', kind: 'text', minRatio: 7 },
    ]);
  });
});
