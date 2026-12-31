import { DOCUMENT } from '@angular/common';
import { CSP_NONCE, PLATFORM_ID, REQUEST } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { itStarter } from '../../testing/starter-themes';

import { SCHEME_COOKIE, SCHEME_COOKIE_MAX_AGE } from './scheme';
import { THEME_COOKIE, THEME_COOKIE_MAX_AGE } from './theme';
import {
  SCHEME_PIN,
  THEME_DEFAULT,
  THEME_STYLE,
  THEME_STYLE_ID,
  ThemeService,
} from './theme-service';

type Listener = (event: { matches: boolean }) => void;

/** Installs a fake `matchMedia` for `(prefers-color-scheme: dark)`; returns a function that changes the setting. */
function systemScheme(dark: boolean): (matches: boolean) => void {
  const listeners = new Set<Listener>();
  const query = {
    matches: dark,
    addEventListener: (_type: string, listener: Listener) => void listeners.add(listener),
    removeEventListener: (_type: string, listener: Listener) => void listeners.delete(listener),
  };

  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => query });

  return matches => {
    query.matches = matches;
    listeners.forEach(listener => listener({ matches }));
  };
}

const root = (): HTMLElement => document.documentElement;
const scheme = (): string | null => root().getAttribute('data-scheme');
const attrTheme = (): string | null => root().getAttribute('data-theme');
const clearCookies = (): void => {
  document.cookie = `${SCHEME_COOKIE}=; Path=/; Max-Age=0`;
  document.cookie = `${THEME_COOKIE}=; Path=/; Max-Age=0`;
};

afterEach(() => {
  jest.restoreAllMocks();
  clearCookies();
  root().removeAttribute('data-scheme');
  root().removeAttribute('data-theme');
  root().removeAttribute('data-scheme-pinned');
  root().removeAttribute('style');
  document.getElementById(THEME_STYLE_ID)?.remove();
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('ThemeService in the browser', () => {
  it.each(['http:', 'https:'])(
    'writes matching preference and expiry attributes for %s',
    protocol => {
      systemScheme(false);
      const writes: string[] = [];
      TestBed.overrideProvider(DOCUMENT, {
        useValue: {
          documentElement: root(),
          defaultView: window,
          location: { protocol },
          cookie: '',
        },
      });
      const doc = TestBed.inject(DOCUMENT);
      Object.defineProperty(doc, 'cookie', {
        get: () => '',
        set: (value: string) => writes.push(value),
      });
      const theme = TestBed.inject(ThemeService);
      theme.chooseScheme('dark');
      theme.chooseTheme('basic');
      theme.chooseScheme('system');
      const secure = protocol === 'https:' ? '; Secure' : '';
      expect(writes).toEqual([
        `bx_scheme=dark; Path=/; Max-Age=31536000; SameSite=Lax${secure}`,
        `bx_theme=basic; Path=/; Max-Age=31536000; SameSite=Lax${secure}`,
        `bx_scheme=; Path=/; Max-Age=0; SameSite=Lax${secure}`,
      ]);
    },
  );

  it('lets a stored scheme win over the system setting', () => {
    systemScheme(true);
    document.cookie = `${SCHEME_COOKIE}=light`;

    const theme = TestBed.inject(ThemeService);

    expect(theme.scheme()).toBe('light');
    expect(theme.choice()).toBe('light');
    expect(scheme()).toBe('light');
    expect(root().style.getPropertyValue('color-scheme')).toBe('light');
  });

  it('applies a stored dark choice although the system is light', () => {
    systemScheme(false);
    document.cookie = `${SCHEME_COOKIE}=dark`;

    const theme = TestBed.inject(ThemeService);

    expect(theme.dark()).toBe(true);
    expect(scheme()).toBe('dark');
    expect(root().style.getPropertyValue('color-scheme')).toBe('dark');
  });

  it('follows the system setting without a stored choice (choice is system)', () => {
    systemScheme(true);

    const theme = TestBed.inject(ThemeService);

    expect(theme.scheme()).toBe('dark');
    expect(theme.choice()).toBe('system');
    expect(scheme()).toBe('dark');
    expect(document.cookie).not.toContain(SCHEME_COOKIE);
  });

  it('is light when there is neither a stored choice nor a system setting to read', () => {
    expect(TestBed.inject(ThemeService).scheme()).toBe('light');
    expect(scheme()).toBe('light');
  });

  it('uses the default theme without a cookie and sets data-theme', () => {
    const theme = TestBed.inject(ThemeService);

    expect(theme.theme()).toBe('basic');
    expect(attrTheme()).toBe('basic');
  });

  it('uses the site default that the project provides', () => {
    TestBed.configureTestingModule({ providers: [{ provide: THEME_DEFAULT, useValue: 'sunset' }] });

    expect(TestBed.inject(ThemeService).theme()).toBe('sunset');
    expect(attrTheme()).toBe('sunset');
  });

  itStarter('reads a stored theme and ignores invalid scheme and theme cookies', () => {
    document.cookie = `${THEME_COOKIE}=indigo`;

    expect(TestBed.inject(ThemeService).theme()).toBe('indigo');
    expect(attrTheme()).toBe('indigo');
  });

  it('falls back to system and the default theme for invalid cookies', () => {
    systemScheme(false);
    document.cookie = `${SCHEME_COOKIE}=nope`;
    document.cookie = `${THEME_COOKIE}=nope`;

    const theme = TestBed.inject(ThemeService);

    expect(theme.choice()).toBe('system');
    expect(theme.scheme()).toBe('light');
    expect(theme.theme()).toBe('basic');
    expect(attrTheme()).toBe('basic');
  });

  it('toggles, sets data-scheme and remembers the choice in the cookie', () => {
    systemScheme(false);

    const theme = TestBed.inject(ThemeService);
    const write = jest.spyOn(document, 'cookie', 'set');

    theme.toggle();

    expect(theme.scheme()).toBe('dark');
    expect(theme.choice()).toBe('dark');
    expect(scheme()).toBe('dark');
    expect(write).toHaveBeenCalledWith(
      `${SCHEME_COOKIE}=dark; Path=/; Max-Age=${SCHEME_COOKIE_MAX_AGE}; SameSite=Lax`,
    );
    expect(document.cookie).toContain(`${SCHEME_COOKIE}=dark`);

    theme.toggle();

    expect(theme.scheme()).toBe('light');
    expect(scheme()).toBe('light');
    expect(document.cookie).toContain(`${SCHEME_COOKIE}=light`);
  });

  it('chooses a theme: attribute, signal and cookie, and leaves the scheme alone', () => {
    systemScheme(true);

    const theme = TestBed.inject(ThemeService);
    const write = jest.spyOn(document, 'cookie', 'set');

    theme.chooseTheme('terracotta');

    expect(theme.theme()).toBe('terracotta');
    expect(attrTheme()).toBe('terracotta');
    expect(scheme()).toBe('dark');
    expect(write).toHaveBeenCalledWith(
      `${THEME_COOKIE}=terracotta; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax`,
    );
  });

  it('chooses system again: the scheme follows the setting and the cookie is cleared', () => {
    const change = systemScheme(false);
    const theme = TestBed.inject(ThemeService);

    theme.chooseScheme('dark');
    theme.chooseScheme('system');

    expect(theme.choice()).toBe('system');
    expect(theme.scheme()).toBe('light');
    expect(document.cookie).not.toContain(SCHEME_COOKIE);

    change(true);

    expect(theme.scheme()).toBe('dark');
    expect(scheme()).toBe('dark');
  });

  it('follows later system changes only while the choice is system', () => {
    const change = systemScheme(false);
    const theme = TestBed.inject(ThemeService);

    change(true);

    expect(theme.scheme()).toBe('dark');
    expect(theme.choice()).toBe('system');

    theme.chooseScheme('light');
    change(true);
    change(false);
    change(true);

    expect(theme.scheme()).toBe('light');
    expect(scheme()).toBe('light');
  });

  it('keeps its state when the application navigates (root provided, one instance)', () => {
    const theme = TestBed.inject(ThemeService);

    theme.chooseScheme('dark');
    theme.chooseTheme('sunset');

    expect(TestBed.inject(ThemeService)).toBe(theme);
    expect(TestBed.inject(ThemeService).scheme()).toBe('dark');
    expect(TestBed.inject(ThemeService).theme()).toBe('sunset');
  });
});

describe('ThemeService pinned to light (build-out option)', () => {
  it('ignores the system setting and a stored dark choice, and refuses a switch', () => {
    systemScheme(true);
    document.cookie = `${SCHEME_COOKIE}=dark`;
    TestBed.configureTestingModule({ providers: [{ provide: SCHEME_PIN, useValue: 'light' }] });

    const theme = TestBed.inject(ThemeService);

    expect(theme.pinned).toBe(true);
    expect(theme.dark()).toBe(false);
    expect(scheme()).toBe('light');
    expect(root().style.getPropertyValue('color-scheme')).toBe('light');
    expect(root().getAttribute('data-scheme-pinned')).toBe('light');

    theme.chooseScheme('dark');
    theme.toggle();

    expect(scheme()).toBe('light');
  });

  it('is not pinned by default, so the visitor keeps the choice', () => {
    expect(TestBed.inject(ThemeService).pinned).toBe(false);
  });

  it('writes only the light style on the server, whatever the cookie says', () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'server' },
        { provide: SCHEME_PIN, useValue: 'light' },
        {
          provide: REQUEST,
          useValue: { headers: { get: () => `${SCHEME_COOKIE}=dark` } },
        },
        { provide: THEME_STYLE, useValue: (_t: string, s: string | null) => `scheme:${s}` },
      ],
    });
    TestBed.inject(ThemeService);

    expect(document.getElementById(THEME_STYLE_ID)?.textContent).toBe('scheme:light');
    expect(scheme()).toBe('light');
  });
});

describe('ThemeService under a content security policy', () => {
  afterEach(() => document.getElementById(THEME_STYLE_ID)?.remove());

  it.each([
    [
      'carries the nonce of the request on the style block it writes on the server',
      'n0nce',
      'n0nce',
    ],
    ['writes no nonce attribute without one', null, null],
  ])('%s', (_name, provided, expected) => {
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'server' },
        { provide: CSP_NONCE, useValue: provided },
        { provide: THEME_STYLE, useValue: () => 'a{}' },
      ],
    });
    TestBed.inject(ThemeService);

    expect(document.getElementById(THEME_STYLE_ID)?.getAttribute('nonce') ?? null).toBe(expected);
  });
});

describe('ThemeService when cookies are blocked', () => {
  const block = (read: boolean, write: boolean): jest.SpyInstance[] => {
    const blocked = (): never => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    };

    return [
      ...(read ? [jest.spyOn(document, 'cookie', 'get').mockImplementation(blocked)] : []),
      ...(write ? [jest.spyOn(document, 'cookie', 'set').mockImplementation(blocked)] : []),
    ];
  };

  it('falls back to the system scheme and the default theme when reading the cookie throws', () => {
    systemScheme(true);
    block(true, false);

    const theme = TestBed.inject(ThemeService);

    expect(theme.scheme()).toBe('dark');
    expect(theme.choice()).toBe('system');
    expect(theme.theme()).toBe('basic');
    expect(scheme()).toBe('dark');
  });

  it('is light when reading throws and there is no matchMedia', () => {
    block(true, false);

    expect(TestBed.inject(ThemeService).scheme()).toBe('light');
  });

  it('survives a matchMedia that throws', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => {
        throw new Error('not available');
      },
    });

    expect(TestBed.inject(ThemeService).scheme()).toBe('light');
  });

  it('keeps toggling and choosing in memory when writing the cookie throws', () => {
    systemScheme(false);
    block(false, true);

    const theme = TestBed.inject(ThemeService);

    expect(() => theme.toggle()).not.toThrow();
    expect(theme.scheme()).toBe('dark');
    expect(theme.dark()).toBe(true);
    expect(theme.choice()).toBe('dark');
    expect(scheme()).toBe('dark');

    expect(() => theme.toggle()).not.toThrow();
    expect(theme.scheme()).toBe('light');

    expect(() => theme.chooseTheme('indigo')).not.toThrow();
    expect(theme.theme()).toBe('indigo');
    expect(attrTheme()).toBe('indigo');
  });

  it('constructs and toggles with both the getter and the setter throwing', () => {
    const change = systemScheme(false);

    block(true, true);

    const theme = TestBed.inject(ThemeService);

    expect(theme.scheme()).toBe('light');

    theme.toggle();

    expect(theme.scheme()).toBe('dark');
    expect(scheme()).toBe('dark');

    change(false);

    expect(theme.scheme()).toBe('dark');
  });
});

describe('ThemeService on the server', () => {
  const request = (cookie?: string): Request =>
    ({
      headers: { get: (name: string) => (name === 'cookie' ? (cookie ?? null) : null) },
    }) as unknown as Request;
  const server = (cookie?: string): jest.Mock<string, [string, string | null]> => {
    const style = jest.fn((theme: string, scheme: string | null) => `/* ${theme} ${scheme} */`);

    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'server' },
        { provide: REQUEST, useValue: request(cookie) },
        { provide: THEME_STYLE, useValue: style },
      ],
    });

    return style;
  };

  itStarter(
    'reads both cookies of the request: the response already carries theme and scheme',
    () => {
      const style = server('bx_lang=de; bx_scheme=dark; bx_theme=indigo');
      const theme = TestBed.inject(ThemeService);
      const element = TestBed.inject(DOCUMENT).getElementById(THEME_STYLE_ID);

      expect(theme.scheme()).toBe('dark');
      expect(theme.choice()).toBe('dark');
      expect(theme.theme()).toBe('indigo');
      expect(scheme()).toBe('dark');
      expect(attrTheme()).toBe('indigo');
      expect(root().style.getPropertyValue('color-scheme')).toBe('dark');
      expect(style).toHaveBeenCalledWith('indigo', 'dark');
      expect(element?.tagName).toBe('STYLE');
      expect(element?.parentElement?.tagName).toBe('HEAD');
      expect(element?.textContent).toBe('/* indigo dark */');
    },
  );

  it('is light, basic and asks for both schemes without a cookie (scheme = null)', () => {
    const style = server();
    const theme = TestBed.inject(ThemeService);

    expect(theme.scheme()).toBe('light');
    expect(theme.choice()).toBe('system');
    expect(theme.theme()).toBe('basic');
    expect(scheme()).toBe('light');
    expect(attrTheme()).toBe('basic');
    expect(style).toHaveBeenCalledWith('basic', null);
  });

  itStarter('treats the choice system like no choice for the style (the init script picks)', () => {
    const style = server('bx_scheme=system; bx_theme=sunset');

    TestBed.inject(ThemeService);

    expect(style).toHaveBeenCalledWith('sunset', null);
  });

  it('ignores invalid cookie values: system and the default theme', () => {
    const style = server('bx_scheme=<script>; bx_theme=nope');
    const theme = TestBed.inject(ThemeService);

    expect(theme.choice()).toBe('system');
    expect(theme.theme()).toBe('basic');
    expect(attrTheme()).toBe('basic');
    expect(style).toHaveBeenCalledWith('basic', null);
  });

  it('works without a request and without a style provider', () => {
    TestBed.configureTestingModule({ providers: [{ provide: PLATFORM_ID, useValue: 'server' }] });

    expect(TestBed.inject(ThemeService).scheme()).toBe('light');
    expect(document.getElementById(THEME_STYLE_ID)).toBeNull();
  });

  it('does not write a cookie when the server switches the scheme or the theme', () => {
    server();

    const write = jest.spyOn(document, 'cookie', 'set');
    const theme = TestBed.inject(ThemeService);

    theme.chooseScheme('dark');
    theme.chooseTheme('indigo');

    expect(write).not.toHaveBeenCalled();
  });
});
