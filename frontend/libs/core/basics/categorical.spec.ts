import { categoricalColors, categoricalRoles } from './categorical.ts';
import type { CategoricalColor } from './types.ts';

describe('categoricalColors', () => {
  it('defaults a group use without contaminating the reusable entries', () => {
    const colors: CategoricalColor[] = [
      { name: 'ink', light: '#111111', dark: '#eeeeee' },
      { name: 'paper', light: '#f4f4f4', dark: '#1a1a1a', use: 'ground' },
    ];

    colors.forEach(color => Object.freeze(color));
    Object.freeze(colors);

    const graphic = categoricalColors({ use: 'graphic', colors });

    expect(graphic.map(color => color.use)).toEqual(['graphic', 'ground']);

    const defaulted = categoricalColors({ colors });

    expect(defaulted.map(color => color.use)).toEqual(['ground', 'ground']);
    expect(graphic).toStrictEqual([
      { name: 'ink', light: '#111111', dark: '#eeeeee', use: 'graphic' },
      { name: 'paper', light: '#f4f4f4', dark: '#1a1a1a', use: 'ground' },
    ]);
    expect(colors).toStrictEqual([
      { name: 'ink', light: '#111111', dark: '#eeeeee' },
      { name: 'paper', light: '#f4f4f4', dark: '#1a1a1a', use: 'ground' },
    ]);
    expect(colors.map(color => 'use' in color)).toEqual([false, true]);
  });

  it('preserves the array form by value', () => {
    const colors: CategoricalColor[] = [{ name: 'ink', light: '#111111', dark: '#eeeeee' }];

    const result = categoricalColors(colors);

    expect(result).toStrictEqual([{ name: 'ink', light: '#111111', dark: '#eeeeee' }]);
    expect(result.map(color => 'use' in color)).toEqual([false]);
  });
});

describe('categoricalRoles', () => {
  it('chooses the stronger foreground when both black and white pass AA on adjacent greys', () => {
    const colors: CategoricalColor[] = [
      { name: 'near-white-choice', light: '#757575', dark: '#767676' },
      { name: 'near-black-choice', light: '#767676', dark: '#757575' },
    ];

    const light = categoricalRoles(colors, 'light');
    const dark = categoricalRoles(colors, 'dark');

    expect(light['on-cat-1']?.hex).toBe('#ffffff');
    expect(light['on-cat-2']?.hex).toBe('#000000');
    expect(dark['on-cat-1']?.hex).toBe('#000000');
    expect(dark['on-cat-2']?.hex).toBe('#ffffff');
    expect(light['cat-1']?.hex).toBe('#757575');
    expect(light['cat-2']?.hex).toBe('#767676');
    expect(dark['cat-1']?.hex).toBe('#767676');
    expect(dark['cat-2']?.hex).toBe('#757575');
  });

  it('creates normalized fixed background and foreground roles in both schemes', () => {
    const colors: CategoricalColor[] = [{ name: 'signal', light: '#FFFFFF', dark: '#000000' }];

    colors.forEach(color => Object.freeze(color));
    Object.freeze(colors);

    const light = categoricalRoles(colors, 'light');
    const dark = categoricalRoles(colors, 'dark');

    expect(light).toEqual({
      'cat-1': { palette: 'fixed', tone: 100, hex: '#ffffff', fixed: true },
      'on-cat-1': { palette: 'fixed', tone: 0, hex: '#000000', fixed: true },
    });
    expect(dark).toEqual({
      'cat-1': { palette: 'fixed', tone: 0, hex: '#000000', fixed: true },
      'on-cat-1': { palette: 'fixed', tone: 100, hex: '#ffffff', fixed: true },
    });
    expect(Object.keys(light)).toEqual(['cat-1', 'on-cat-1']);
    expect(Object.keys(dark)).toEqual(['cat-1', 'on-cat-1']);
    expect(colors).toStrictEqual([{ name: 'signal', light: '#FFFFFF', dark: '#000000' }]);
  });
});
