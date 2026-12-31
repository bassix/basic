import {
  CHOICES,
  SCHEME_COOKIE,
  SCHEME_COOKIE_MAX_AGE,
  SCHEMES,
  isScheme,
  isSchemeChoice,
  readSchemeCookie,
  schemeCookie,
} from './scheme';

describe('scheme model', () => {
  it('knows exactly light and dark as schemes and light, dark and system as choices', () => {
    expect(SCHEMES).toEqual(['light', 'dark']);
    expect(CHOICES).toEqual(['light', 'dark', 'system']);
    expect(['light', 'dark', 'system', 'Dark', 'auto', '', null, 1].map(isScheme)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(['light', 'dark', 'system', 'Dark', 'auto', '', null, 1].map(isSchemeChoice)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('reads the remembered choice from a Cookie header', () => {
    expect(readSchemeCookie('bx_scheme=dark')).toBe('dark');
    expect(readSchemeCookie('bx_lang=de; bx_scheme=light; other=1')).toBe('light');
    expect(readSchemeCookie('bx_scheme = system')).toBe('system');
  });

  it('ignores a missing, empty or unknown value, similar names and the theme cookie', () => {
    for (const header of [
      undefined,
      null,
      '',
      'bx_scheme=',
      'bx_scheme=nope',
      'xbx_scheme=dark',
      'bx_theme=dark',
      'bx_scheme=indigo',
    ]) {
      expect(readSchemeCookie(header)).toBeNull();
    }
  });

  it('writes a one year, site wide, SameSite=Lax cookie that scripts may set (no HttpOnly)', () => {
    const cookie = schemeCookie('dark', false);

    expect(cookie).toBe(
      `${SCHEME_COOKIE}=dark; Path=/; Max-Age=${SCHEME_COOKIE_MAX_AGE}; SameSite=Lax`,
    );
    expect(SCHEME_COOKIE_MAX_AGE).toBe(31_536_000);
    expect(cookie).not.toMatch(/HttpOnly/i);
  });

  it('expires the cookie for "system", which is the absence of a choice', () => {
    expect(schemeCookie('system', false)).toBe(
      `${SCHEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`,
    );
    expect(readSchemeCookie(`${SCHEME_COOKIE}=`)).toBeNull();
  });

  it('secures HTTPS choices with matching expiry attributes', () => {
    expect(schemeCookie('dark', true)).toBe(
      `${SCHEME_COOKIE}=dark; Path=/; Max-Age=${SCHEME_COOKIE_MAX_AGE}; SameSite=Lax; Secure`,
    );
    expect(schemeCookie('system', true)).toBe(
      `${SCHEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax; Secure`,
    );
  });
});
