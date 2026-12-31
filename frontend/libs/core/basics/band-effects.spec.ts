import defaultTokensJson from '../../../../design/tokens.default.json';

import { bandEffectPairs, resolveBandEffects } from './band-effects.ts';
import { type Roles } from './contrast.ts';
import type { ContrastPair, TokenBase } from './types.ts';

const base = defaultTokensJson as unknown as TokenBase;
const fresh = (): TokenBase => {
  const tokens = JSON.parse(JSON.stringify(base)) as TokenBase;
  delete tokens.texture.bandDark;
  delete tokens.glass.bandDark;
  delete tokens.roles.light['on-band-dark-accent'];
  return tokens;
};

const fixtureRoles = (): Roles => ({
  'band-dark': { hex: '#000000', tone: 0, palette: 'fixed', fixed: true },
  'band-dark-end': { hex: '#202020', tone: 12, palette: 'fixed', fixed: true },
  'on-band-dark': { hex: '#ffffff', tone: 100, palette: 'fixed', fixed: true },
  'on-band-dark-accent': { hex: '#ff0000', tone: 53, palette: 'fixed', fixed: true },
  'on-band-dark-link': { hex: '#0000ff', tone: 32, palette: 'fixed', fixed: true },
  'fixture-untouched': { hex: '#123456', tone: 21, palette: 'fixed', fixed: true },
});

const withBandTexture = (tokens: TokenBase): TokenBase => {
  tokens.texture.bandDark = {
    glow: { primary: 0.02, secondary: 0.04 },
    grid: { opacity: 0.01, size: 8 },
  };
  return tokens;
};

const withBandGlass = (tokens: TokenBase): TokenBase => {
  tokens.glass.bandDark = { alpha: 0.06, blur: 'sm' };
  return tokens;
};

const withAccentRole = (tokens: TokenBase): TokenBase => {
  tokens.roles.light['on-band-dark-accent'] = { palette: 'neutral', tone: 95 };
  return tokens;
};

const TEXTURE_GROUNDS = [
  'band-dark-texture-1',
  'band-dark-texture-2',
  'band-dark-texture-3',
  'band-dark-texture-4',
  'band-dark-texture-5',
  'band-dark-texture-6',
  'band-dark-texture-7',
  'band-dark-end-texture-1',
  'band-dark-end-texture-2',
  'band-dark-end-texture-3',
  'band-dark-end-texture-4',
  'band-dark-end-texture-5',
  'band-dark-end-texture-6',
  'band-dark-end-texture-7',
];
const TEXT_FOREGROUNDS = ['on-band-dark', 'on-band-dark-variant', 'on-band-dark-link'];
const GLASS_PAIR = {
  foreground: 'on-band-dark-line',
  background: 'band-glass',
  kind: 'non-text',
  minRatio: 3,
};

const textPairs = (grounds: string[], foregrounds: string[]): ContrastPair[] =>
  grounds.flatMap(background =>
    foregrounds.map(foreground => ({ foreground, background, kind: 'text', minRatio: 4.5 })),
  );

const addedNames = (roles: Roles, before: Roles): string[] =>
  Object.keys(roles)
    .filter(name => !(name in before))
    .sort();

describe('resolveBandEffects', () => {
  it('composites every layer mask over both band grounds and writes the glass fill', () => {
    const tokens = withBandGlass(withBandTexture(fresh()));
    const roles = fixtureRoles();
    const before = JSON.parse(JSON.stringify(roles)) as Roles;

    resolveBandEffects(tokens, roles);

    expect(roles['band-dark-texture-1']?.hex).toBe('#0a0000');
    expect(roles['band-dark-texture-2']?.hex).toBe('#000005');
    expect(roles['band-dark-texture-3']?.hex).toBe('#0a0005');
    expect(roles['band-dark-texture-4']?.hex).toBe('#030303');
    expect(roles['band-dark-texture-5']?.hex).toBe('#0c0303');
    expect(roles['band-dark-texture-6']?.hex).toBe('#030308');
    expect(roles['band-dark-texture-7']?.hex).toBe('#0c0308');
    expect(roles['band-dark-end-texture-1']?.hex).toBe('#291f1f');
    expect(roles['band-dark-end-texture-2']?.hex).toBe('#1f1f24');
    expect(roles['band-dark-end-texture-3']?.hex).toBe('#281e23');
    expect(roles['band-dark-end-texture-4']?.hex).toBe('#222222');
    expect(roles['band-dark-end-texture-5']?.hex).toBe('#2b2121');
    expect(roles['band-dark-end-texture-6']?.hex).toBe('#212126');
    expect(roles['band-dark-end-texture-7']?.hex).toBe('#2a2025');
    expect(roles['band-glass']?.hex).toBe('#0f0f0f');

    const added = addedNames(roles, before);
    expect(added).toEqual([
      'band-dark-end-texture-1',
      'band-dark-end-texture-2',
      'band-dark-end-texture-3',
      'band-dark-end-texture-4',
      'band-dark-end-texture-5',
      'band-dark-end-texture-6',
      'band-dark-end-texture-7',
      'band-dark-texture-1',
      'band-dark-texture-2',
      'band-dark-texture-3',
      'band-dark-texture-4',
      'band-dark-texture-5',
      'band-dark-texture-6',
      'band-dark-texture-7',
      'band-glass',
    ]);
    for (const name of added) {
      expect(roles[name]?.palette).toBe('fixed');
      expect(roles[name]?.fixed).toBe(true);
    }
    for (const [name, role] of Object.entries(before)) {
      expect(roles[name]).toEqual(role);
    }
  });

  it('adds only the fourteen texture roles when the glass effect is absent', () => {
    const roles = fixtureRoles();
    const before = JSON.parse(JSON.stringify(roles)) as Roles;

    resolveBandEffects(withBandTexture(fresh()), roles);

    expect(addedNames(roles, before)).toEqual([...TEXTURE_GROUNDS].sort());
  });

  it('adds only band-glass when the texture effect is absent', () => {
    const roles = fixtureRoles();
    const before = JSON.parse(JSON.stringify(roles)) as Roles;

    resolveBandEffects(withBandGlass(fresh()), roles);

    expect(addedNames(roles, before)).toEqual(['band-glass']);
  });

  it('leaves the role map unchanged when neither effect is configured', () => {
    const roles = fixtureRoles();
    const before = JSON.parse(JSON.stringify(roles)) as Roles;

    resolveBandEffects(fresh(), roles);

    expect(roles).toEqual(before);
  });
});

describe('bandEffectPairs', () => {
  it('pairs the fourteen texture grounds with the three text roles', () => {
    expect(bandEffectPairs(withBandTexture(fresh()))).toEqual(
      textPairs(TEXTURE_GROUNDS, TEXT_FOREGROUNDS),
    );
  });

  it('adds the accent foreground when the light scheme declares it', () => {
    expect(bandEffectPairs(withAccentRole(withBandTexture(fresh())))).toEqual(
      textPairs(TEXTURE_GROUNDS, [...TEXT_FOREGROUNDS, 'on-band-dark-accent']),
    );
  });

  it('pairs the glass ground with the text roles and its one line pair', () => {
    expect(bandEffectPairs(withBandGlass(fresh()))).toEqual([
      ...textPairs(['band-glass'], TEXT_FOREGROUNDS),
      GLASS_PAIR,
    ]);
  });

  it('adds the accent to the glass-only pairing when the scheme declares it', () => {
    expect(bandEffectPairs(withAccentRole(withBandGlass(fresh())))).toEqual([
      ...textPairs(['band-glass'], [...TEXT_FOREGROUNDS, 'on-band-dark-accent']),
      GLASS_PAIR,
    ]);
  });

  it('pairs the texture grounds and the glass ground when both effects are configured', () => {
    expect(bandEffectPairs(withBandGlass(withBandTexture(fresh())))).toEqual([
      ...textPairs([...TEXTURE_GROUNDS, 'band-glass'], TEXT_FOREGROUNDS),
      GLASS_PAIR,
    ]);
  });

  it('adds the accent foreground to the full pairing when both effects are configured', () => {
    expect(bandEffectPairs(withAccentRole(withBandGlass(withBandTexture(fresh()))))).toEqual([
      ...textPairs(
        [...TEXTURE_GROUNDS, 'band-glass'],
        [...TEXT_FOREGROUNDS, 'on-band-dark-accent'],
      ),
      GLASS_PAIR,
    ]);
  });

  it('returns no pairs without either effect, with or without the accent', () => {
    expect(bandEffectPairs(fresh())).toEqual([]);
    expect(bandEffectPairs(withAccentRole(fresh()))).toEqual([]);
  });

  it('reads the configured base without changing it', () => {
    const tokens = withAccentRole(withBandGlass(withBandTexture(fresh())));
    const before = JSON.parse(JSON.stringify(tokens)) as TokenBase;

    bandEffectPairs(tokens);

    expect(tokens).toEqual(before);
  });
});
