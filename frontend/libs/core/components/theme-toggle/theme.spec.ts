import { THEME_IDS } from '@basic/basics';

import { itStarter } from '../../testing/starter-themes';

import {
  THEME_COOKIE,
  THEME_COOKIE_MAX_AGE,
  THEMES,
  isTheme,
  readThemeCookie,
  themeCookie,
} from './theme';

describe('theme model', () => {
  itStarter('lists the themes of the token model in the same order', () => {
    expect([...THEMES]).toEqual([...THEME_IDS]);
  });

  itStarter('knows exactly the four themes', () => {
    expect(THEMES).toEqual(['basic', 'indigo', 'terracotta', 'sunset']);
    expect(
      ['basic', 'indigo', 'terracotta', 'sunset', 'Basic', 'dark', '', null, 1].map(isTheme),
    ).toEqual([true, true, true, true, false, false, false, false, false]);
  });

  itStarter('reads the remembered theme from a Cookie header', () => {
    expect(readThemeCookie('bx_theme=indigo')).toBe('indigo');
    expect(readThemeCookie('bx_lang=de; bx_theme=sunset; other=1')).toBe('sunset');
    expect(readThemeCookie('bx_theme = terracotta')).toBe('terracotta');
  });

  it('ignores a missing, empty or unknown value, similar names and the scheme cookie', () => {
    for (const header of [
      undefined,
      null,
      '',
      'bx_theme=',
      'bx_theme=nope',
      'bx_theme=dark',
      'xbx_theme=indigo',
      'bx_scheme=indigo',
    ]) {
      expect(readThemeCookie(header)).toBeNull();
    }
  });

  it('writes a one year, site wide, SameSite=Lax cookie that scripts may set (no HttpOnly)', () => {
    const cookie = themeCookie('indigo', false);

    expect(cookie).toBe(
      `${THEME_COOKIE}=indigo; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax`,
    );
    expect(THEME_COOKIE_MAX_AGE).toBe(31_536_000);
    expect(cookie).not.toMatch(/HttpOnly/i);
  });

  it('secures HTTPS choices with matching expiry attributes', () => {
    expect(themeCookie('basic', true)).toBe(
      `${THEME_COOKIE}=basic; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax; Secure`,
    );
  });
});
