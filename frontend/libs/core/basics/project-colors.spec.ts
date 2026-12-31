import { projectColorRoles } from './project-colors.ts';
import type { ProjectColor, TokenBase } from './types.ts';

const EXPECTED_PROJECT = {
  colors: {
    paper: { light: '#FFFFFF', dark: '#000000', on: { light: '#000000', dark: '#FFFFFF' } },
    accent: { light: '#ABCDEF', dark: '#FEDCBA', on: '#FFFFFF' },
    line: { light: '#000000', dark: '#FFFFFF' },
  },
};

function frozenFixture(): TokenBase['project'] {
  const paperOn = { light: '#000000', dark: '#FFFFFF' };
  const paper: ProjectColor = {
    light: '#FFFFFF',
    dark: '#000000',
    on: paperOn,
  };
  const accent: ProjectColor = {
    light: '#ABCDEF',
    dark: '#FEDCBA',
    on: '#FFFFFF',
  };
  const line: ProjectColor = { light: '#000000', dark: '#FFFFFF' };
  const colors: Record<string, ProjectColor> = { paper, accent, line };
  const project: TokenBase['project'] = { colors };

  Object.freeze(paperOn);
  Object.freeze(paper);
  Object.freeze(accent);
  Object.freeze(line);
  Object.freeze(colors);
  Object.freeze(project);
  return project;
}

describe('project colours', () => {
  it('emits normalized named colour roles for both schemes without mutating the fixture', () => {
    const project = frozenFixture();
    const light = projectColorRoles(project, 'light');
    const dark = projectColorRoles(project, 'dark');

    expect(light['project-paper']).toEqual({
      palette: 'fixed',
      tone: 100,
      hex: '#ffffff',
      fixed: true,
    });
    expect(light['on-project-paper']).toEqual({
      palette: 'fixed',
      tone: 0,
      hex: '#000000',
      fixed: true,
    });
    expect(dark['project-paper']).toEqual({
      palette: 'fixed',
      tone: 0,
      hex: '#000000',
      fixed: true,
    });
    expect(dark['on-project-paper']).toEqual({
      palette: 'fixed',
      tone: 100,
      hex: '#ffffff',
      fixed: true,
    });

    expect(light['project-accent']).toEqual({
      palette: 'fixed',
      tone: 81,
      hex: '#abcdef',
      fixed: true,
    });
    expect(dark['project-accent']).toEqual({
      palette: 'fixed',
      tone: 90,
      hex: '#fedcba',
      fixed: true,
    });
    expect(light['on-project-accent']).toEqual({
      palette: 'fixed',
      tone: 100,
      hex: '#ffffff',
      fixed: true,
    });
    expect(dark['on-project-accent']).toEqual({
      palette: 'fixed',
      tone: 100,
      hex: '#ffffff',
      fixed: true,
    });

    expect(Object.keys(light).sort()).toEqual([
      'on-project-accent',
      'on-project-paper',
      'project-accent',
      'project-line',
      'project-paper',
    ]);
    expect(Object.keys(dark).sort()).toEqual([
      'on-project-accent',
      'on-project-paper',
      'project-accent',
      'project-line',
      'project-paper',
    ]);
    expect(light['project-line']).toEqual({
      palette: 'fixed',
      tone: 0,
      hex: '#000000',
      fixed: true,
    });
    expect(light['on-project-line']).toBeUndefined();
    expect(dark['on-project-line']).toBeUndefined();

    expect(project).toStrictEqual(EXPECTED_PROJECT);
  });

  it('keeps resolved results independent between schemes and results', () => {
    const project = frozenFixture();
    const first = projectColorRoles(project, 'light');
    const second = projectColorRoles(project, 'light');

    const mutated = first['project-paper'];
    if (mutated === undefined) {
      throw new Error('project-paper role is missing from the light result');
    }
    mutated.hex = '#123456';

    expect(second['project-paper']).toEqual({
      palette: 'fixed',
      tone: 100,
      hex: '#ffffff',
      fixed: true,
    });

    const dark = projectColorRoles(project, 'dark');
    expect(dark['project-paper']).toEqual({
      palette: 'fixed',
      tone: 0,
      hex: '#000000',
      fixed: true,
    });

    expect(project).toStrictEqual(EXPECTED_PROJECT);
  });
});
