import { projectColorPairs } from './project-colors.ts';
import type { ContrastPair, ProjectColor, TokenBase } from './types.ts';

interface PairCase {
  name: string;
  color: ProjectColor;
  expected: ContrastPair[];
}

const cases: PairCase[] = [
  {
    name: 'omitted use without an on-colour',
    color: { light: '#123456', dark: '#abcdef' },
    expected: [
      {
        foreground: 'project-sample',
        background: 'surface',
        kind: 'non-text',
        minRatio: 3,
        informational: true,
      },
    ],
  },
  {
    name: 'omitted use with a shared on-colour',
    color: { light: '#123456', dark: '#abcdef', on: '#ffffff' },
    expected: [
      {
        foreground: 'on-project-sample',
        background: 'project-sample',
        kind: 'text',
        minRatio: 4.5,
      },
      {
        foreground: 'project-sample',
        background: 'surface',
        kind: 'non-text',
        minRatio: 3,
        informational: true,
      },
    ],
  },
  {
    name: 'omitted use with per-scheme on-colours',
    color: { light: '#123456', dark: '#abcdef', on: { light: '#ffffff', dark: '#000000' } },
    expected: [
      {
        foreground: 'on-project-sample',
        background: 'project-sample',
        kind: 'text',
        minRatio: 4.5,
      },
      {
        foreground: 'project-sample',
        background: 'surface',
        kind: 'non-text',
        minRatio: 3,
        informational: true,
      },
    ],
  },
  {
    name: 'ground without an on-colour',
    color: { light: '#123456', dark: '#abcdef', use: 'ground' },
    expected: [
      {
        foreground: 'project-sample',
        background: 'surface',
        kind: 'non-text',
        minRatio: 3,
        informational: true,
      },
    ],
  },
  {
    name: 'ground with a shared on-colour',
    color: { light: '#123456', dark: '#abcdef', use: 'ground', on: '#ffffff' },
    expected: [
      {
        foreground: 'on-project-sample',
        background: 'project-sample',
        kind: 'text',
        minRatio: 4.5,
      },
      {
        foreground: 'project-sample',
        background: 'surface',
        kind: 'non-text',
        minRatio: 3,
        informational: true,
      },
    ],
  },
  {
    name: 'ground with per-scheme on-colours',
    color: {
      light: '#123456',
      dark: '#abcdef',
      use: 'ground',
      on: { light: '#ffffff', dark: '#000000' },
    },
    expected: [
      {
        foreground: 'on-project-sample',
        background: 'project-sample',
        kind: 'text',
        minRatio: 4.5,
      },
      {
        foreground: 'project-sample',
        background: 'surface',
        kind: 'non-text',
        minRatio: 3,
        informational: true,
      },
    ],
  },
  {
    name: 'graphic without an on-colour',
    color: { light: '#123456', dark: '#abcdef', use: 'graphic' },
    expected: [
      { foreground: 'project-sample', background: 'surface', kind: 'non-text', minRatio: 3 },
    ],
  },
  {
    name: 'graphic with a shared on-colour',
    color: { light: '#123456', dark: '#abcdef', use: 'graphic', on: '#ffffff' },
    expected: [
      {
        foreground: 'on-project-sample',
        background: 'project-sample',
        kind: 'text',
        minRatio: 4.5,
      },
      { foreground: 'project-sample', background: 'surface', kind: 'non-text', minRatio: 3 },
    ],
  },
  {
    name: 'graphic with per-scheme on-colours',
    color: {
      light: '#123456',
      dark: '#abcdef',
      use: 'graphic',
      on: { light: '#ffffff', dark: '#000000' },
    },
    expected: [
      {
        foreground: 'on-project-sample',
        background: 'project-sample',
        kind: 'text',
        minRatio: 4.5,
      },
      { foreground: 'project-sample', background: 'surface', kind: 'non-text', minRatio: 3 },
    ],
  },
];

describe('projectColorPairs', () => {
  it.each(cases)('returns exact contrast requirements for $name', ({ color, expected }) => {
    const project: TokenBase['project'] = { colors: { sample: color } };

    expect(projectColorPairs(project)).toStrictEqual(expected);
  });

  it('returns no pairs for absent or empty project colours', () => {
    expect(projectColorPairs(undefined)).toStrictEqual([]);
    expect(projectColorPairs({ colors: {} })).toStrictEqual([]);
  });

  it('combines named ground and graphic requirements without changing the fixture', () => {
    const project: TokenBase['project'] = {
      colors: {
        paper: {
          light: '#123456',
          dark: '#abcdef',
          use: 'ground',
          on: { light: '#ffffff', dark: '#000000' },
        },
        line: { light: '#123456', dark: '#abcdef', use: 'graphic' },
      },
    };
    const before: TokenBase['project'] = {
      colors: {
        paper: {
          light: '#123456',
          dark: '#abcdef',
          use: 'ground',
          on: { light: '#ffffff', dark: '#000000' },
        },
        line: { light: '#123456', dark: '#abcdef', use: 'graphic' },
      },
    };

    expect(projectColorPairs(project)).toStrictEqual([
      { foreground: 'on-project-paper', background: 'project-paper', kind: 'text', minRatio: 4.5 },
      {
        foreground: 'project-paper',
        background: 'surface',
        kind: 'non-text',
        minRatio: 3,
        informational: true,
      },
      { foreground: 'project-line', background: 'surface', kind: 'non-text', minRatio: 3 },
    ]);
    expect(project).toStrictEqual(before);
  });
});
