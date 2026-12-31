import { type Roles, roleOf } from './contrast.ts';
import { resolveBandFill } from './surface-effects.ts';
import type { RoleDef } from './types.ts';

const GRADIENTS = Array.from(
  { length: 20 },
  (_, index) => `on-band-dark-fill-gradient-${index + 1}`,
);

/** A fresh fixture map: literal band roles plus one unrelated sentinel; the resolver reads only their `hex`. */
const bandRoles = (): Roles => ({
  'on-band-dark': { palette: 'fixed', tone: 100, hex: '#ffffff', fixed: true },
  'band-dark': { palette: 'fixed', tone: 53, hex: '#ff0000', fixed: true },
  'band-dark-end': { palette: 'fixed', tone: 32, hex: '#0000ff', fixed: true },
  sentinel: { palette: 'fixed', tone: 50, hex: '#123456', fixed: true },
});

describe('resolveBandFill', () => {
  it('adds the solid fallback and the 20 gradient grounds', () => {
    const roles = bandRoles();
    const original = { ...roles };
    const originalValues = Object.fromEntries(
      Object.entries(roles).map(([name, role]) => [name, { ...role }]),
    );

    resolveBandFill({ alpha: 0.5 }, roles);

    expect(
      Object.keys(roles)
        .filter(name => !(name in original))
        .sort(),
    ).toEqual([...GRADIENTS, 'on-band-dark-fill'].sort());

    expect(roleOf(roles, 'on-band-dark-fill').hex).toBe('#ff8080');
    expect(roleOf(roles, 'on-band-dark-fill-gradient-5').hex).toBe('#e3a4b6');
    expect(roleOf(roles, 'on-band-dark-fill-gradient-10').hex).toBe('#c6a9d1');
    expect(roleOf(roles, 'on-band-dark-fill-gradient-15').hex).toBe('#a8a3e9');
    expect(roleOf(roles, 'on-band-dark-fill-gradient-20').hex).toBe('#8080ff');

    expect(roleOf(roles, 'on-band-dark-fill').css).toBe(
      'color-mix(in srgb, #ffffff 50%, transparent)',
    );

    for (const name of [...GRADIENTS, 'on-band-dark-fill']) {
      const role = roleOf(roles, name);
      expect(role.palette).toBe('fixed');
      expect(role.fixed).toBe(true);
      expect(Number.isFinite(role.tone)).toBe(true);
      expect(Number.isInteger(role.tone)).toBe(true);
      expect(role.tone).toBeGreaterThanOrEqual(0);
      expect(role.tone).toBeLessThanOrEqual(100);
    }

    for (const name of GRADIENTS) {
      expect(roleOf(roles, name)).not.toHaveProperty('css');
    }

    for (const [name, role] of Object.entries(original)) {
      expect(roles[name]).toBe(role);
      expect(roles[name]).toEqual(originalValues[name]);
    }
  });

  it('adds the deeper ground when the scheme declares band-deeper', () => {
    const roles = bandRoles();
    roles['band-deeper'] = { palette: 'fixed', tone: 13, hex: '#202020', fixed: true };
    const original = { ...roles };
    const originalValues = Object.fromEntries(
      Object.entries(roles).map(([name, role]) => [name, { ...role }]),
    );

    resolveBandFill({ alpha: 0.5 }, roles);

    expect(
      Object.keys(roles)
        .filter(name => !(name in original))
        .sort(),
    ).toEqual([...GRADIENTS, 'on-band-dark-fill', 'on-band-dark-fill-deeper'].sort());

    const deeper = roleOf(roles, 'on-band-dark-fill-deeper');
    expect(deeper.hex).toBe('#909090');
    expect(deeper.palette).toBe('fixed');
    expect(deeper.fixed).toBe(true);
    expect(Number.isFinite(deeper.tone)).toBe(true);
    expect(Number.isInteger(deeper.tone)).toBe(true);
    expect(deeper.tone).toBeGreaterThanOrEqual(0);
    expect(deeper.tone).toBeLessThanOrEqual(100);
    expect(deeper).not.toHaveProperty('css');

    for (const [name, role] of Object.entries(original)) {
      expect(roles[name]).toBe(role);
      expect(roles[name]).toEqual(originalValues[name]);
    }
  });

  const noOps: [string, RoleDef | undefined][] = [
    ['an absent definition', undefined],
    ['a definition without alpha', { palette: 'neutral', tone: 50 }],
  ];

  it.each(noOps)('changes no role for %s', (_label, def) => {
    const roles = bandRoles();
    const original = { ...roles };
    const originalValues = Object.fromEntries(
      Object.entries(roles).map(([name, role]) => [name, { ...role }]),
    );

    resolveBandFill(def, roles);

    expect(Object.keys(roles).sort()).toEqual(Object.keys(original).sort());
    for (const [name, role] of Object.entries(original)) {
      expect(roles[name]).toBe(role);
      expect(roles[name]).toEqual(originalValues[name]);
    }
  });
});
