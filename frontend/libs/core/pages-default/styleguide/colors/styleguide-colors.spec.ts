import { TestBed } from '@angular/core/testing';
import { type CategoricalColor, contrastRatio } from '@basic/basics';
import { provideTranslocoScope } from '@jsverse/transloco';

import colors from '../../../../../../design/examples/categorical.json';
import { categoricalRoles } from '../../../basics/categorical.ts';
import { roleOf } from '../../../basics/contrast.ts';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { StyleguidePresets } from '../presets';
import { DEFAULT_PRESET, type Preset, STYLEGUIDE_DATA } from '../styleguide-data';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { expectColorRoles } from './expect-color-roles';
import { StyleguideColors } from './styleguide-colors';

const original = STYLEGUIDE_DATA.categorical;

afterEach(() => {
  if (original === undefined) {
    delete STYLEGUIDE_DATA.categorical;
  } else {
    STYLEGUIDE_DATA.categorical = original;
  }
});

async function render(
  categorical: CategoricalColor[] = [],
  project = false,
  source = DEFAULT_PRESET,
): Promise<HTMLElement> {
  const coreRole = (role: string): boolean => !/^(on-)?(project-|cat-\d+$)/.test(role);
  const preset = {
    ...source,
    schemes: {
      light: Object.fromEntries(
        Object.entries(source.schemes.light).filter(([role]) => coreRole(role)),
      ),
      dark: Object.fromEntries(
        Object.entries(source.schemes.dark).filter(([role]) => coreRole(role)),
      ),
    },
    pairings: source.pairings.filter(
      pair => coreRole(pair.foreground) && coreRole(pair.background),
    ),
  };

  if (categorical.length) {
    STYLEGUIDE_DATA.categorical = categorical.map(color => color.name);
    for (const scheme of ['light', 'dark'] as const) {
      const roles = categoricalRoles(categorical, scheme);
      Object.assign(preset.schemes[scheme], roles);
      categorical.forEach((color, index) => {
        const background = `cat-${index + 1}`;
        const foreground = `on-${background}`;
        const ratio = contrastRatio(roleOf(roles, foreground).hex, color[scheme]);

        preset.pairings.push({
          scheme,
          foreground,
          background,
          minRatio: 4.5,
          ratio: `${(Math.floor(ratio * 100) / 100).toFixed(2)}:1`,
          kind: 'text',
        });
      });
    }
  } else {
    delete STYLEGUIDE_DATA.categorical;
  }
  if (project) {
    for (const scheme of ['light', 'dark'] as const) {
      const light = scheme === 'light';
      preset.schemes[scheme]['project-soft-tint'] = {
        palette: 'fixed',
        tone: light ? 100 : 0,
        hex: light ? '#ffffff' : '#000000',
        fixed: true,
      };
      preset.schemes[scheme]['on-project-soft-tint'] = {
        palette: 'fixed',
        tone: light ? 0 : 100,
        hex: light ? '#000000' : '#ffffff',
        fixed: true,
      };
      preset.pairings.push({
        scheme,
        foreground: 'on-project-soft-tint',
        background: 'project-soft-tint',
        minRatio: 4.5,
        ratio: '21.00:1',
        kind: 'text',
      });
    }
  }
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideTranslocoScope(STYLEGUIDE_SCOPE),
      { provide: StyleguidePresets, useValue: { current: () => preset } },
    ],
  });
  await useLanguage('en');
  const fixture = TestBed.createComponent(StyleguideColors);

  fixture.detectChanges();
  await fixture.whenStable();

  const root = fixture.nativeElement as HTMLElement;
  if (categorical.length) expectColorRoles(root, preset);
  return root;
}

it('shows all six categorical pairs with their names, scheme values and contrast', async () => {
  const root = await render(colors);
  const headers = root.querySelectorAll('th[scope="rowgroup"]');
  const rows = headers[0]?.closest('tbody')?.querySelectorAll('th[scope="row"]');

  expect(headers).toHaveLength(1);
  expect(headers[0]?.textContent?.trim()).toBe('categorical');
  expect(rows).toHaveLength(12);
  colors.forEach((color, index) => {
    const row = rows?.[index * 2]?.closest('tr');

    expect(row?.querySelector('th code')?.textContent).toBe(color.name);
    expect(row?.querySelectorAll('td')[0]?.textContent).toContain(color.light);
    expect(row?.querySelectorAll('td')[2]?.textContent).toContain(color.dark);
  });
});

it('omits the group when the project declares no categorical colours', async () => {
  const root = await render();

  expect(root.querySelector('[scope="rowgroup"]')).toBeNull();
});

it('shows project colours in the accepted colour table with both schemes and declared text contrast', async () => {
  const root = await render([], true);
  const header = root.querySelector('[scope="rowgroup"]');
  const group = header?.closest('tbody');
  const rows = group?.querySelectorAll('tr');

  expect(header?.querySelector('code')?.textContent).toBe('project.colors');
  expect(rows).toHaveLength(3);
  expect(rows?.[1]?.textContent).toContain('--bx-project-soft-tint');
  expect(rows?.[1]?.textContent).toContain('#ffffff');
  expect(rows?.[1]?.textContent).toContain('#000000');
  expect(rows?.[2]?.textContent).toContain('--bx-on-project-soft-tint');
  expect(rows?.[1]?.textContent?.match(/21\.00:1/g)).toHaveLength(2);
});

it.each([false, true])(
  'isolates fixture roles and pairings from build-out declarations (project: %s)',
  async project => {
    const source: Preset = {
      ...DEFAULT_PRESET,
      schemes: {
        light: { ...DEFAULT_PRESET.schemes.light },
        dark: { ...DEFAULT_PRESET.schemes.dark },
      },
      pairings: [...DEFAULT_PRESET.pairings],
    };

    for (const scheme of ['light', 'dark'] as const) {
      for (const role of [
        'project-checkout-extra',
        'on-project-checkout-extra',
        'cat-99',
        'on-cat-99',
      ]) {
        source.schemes[scheme][role] = {
          palette: 'fixed',
          tone: 0,
          hex: '#000000',
          fixed: true,
        };
        source.pairings.push({
          scheme,
          foreground: role,
          background: 'surface',
          minRatio: 3,
          ratio: '19.99:1',
          kind: 'non-text',
        });
      }
    }
    const root = await render([], project, source);
    const header = root.querySelector('[scope="rowgroup"]');

    expect(root.textContent).not.toContain('checkout-extra');
    expect(root.textContent).not.toContain('cat-99');
    expect(root.textContent).not.toContain('19.99:1');
    if (project) {
      expect(header?.querySelector('code')?.textContent).toBe('project.colors');
      expect(header?.closest('tbody')?.querySelectorAll('tr')).toHaveLength(3);
    } else {
      expect(header).toBeNull();
    }
  },
);
