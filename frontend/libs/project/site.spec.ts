import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { THEMES } from '@basic/components';
import { KNOWN_LOCALES } from '@basic/i18n';

import {
  NAV_ITEMS,
  SITE_DEFAULT_LOCALE,
  SITE_DEFAULT_THEME,
  SITE_LOCALES,
  SITE_NAME,
  STARTER_PRESENTATION,
} from './site';

type TextMap = Record<string, Record<string, string>>;

const STARTER_NAV = [
  { labelKey: 'shell.home', path: '' },
  { labelKey: 'blog.title', path: 'blog' },
  { labelKey: 'shell.contact', path: 'contact' },
];

const readJson = (path: string): TextMap => JSON.parse(readFileSync(path, 'utf8')) as TextMap;

const texts = (locale: string): TextMap => {
  const core = readJson(join(__dirname, '..', 'core', 'i18n', locale, 'core.json'));
  const pages = readJson(join(__dirname, 'i18n', locale, 'pages.json'));
  const merged: TextMap = { ...core };
  for (const [group, entries] of Object.entries(pages)) {
    merged[group] = { ...merged[group], ...entries };
  }
  return merged;
};

describe('site languages', () => {
  it('are known languages that contain the default language', () => {
    expect(SITE_LOCALES.length).toBeGreaterThan(0);
    expect(new Set(SITE_LOCALES).size).toBe(SITE_LOCALES.length);
    expect(SITE_LOCALES.every(locale => KNOWN_LOCALES.includes(locale))).toBe(true);
    expect(SITE_LOCALES).toContain(SITE_DEFAULT_LOCALE);
  });
});

describe('site constants', () => {
  it('has a default theme that design/tokens.json declares (a build-out that drops it must change the constant)', () => {
    expect(THEMES).toContain(SITE_DEFAULT_THEME);
  });

  it('names the site', () => {
    expect(SITE_NAME.trim().length).toBeGreaterThan(0);
  });

  it('includes the home, blog and contact pages in the navigation', () => {
    // Starter pins all nav items; projects may add entries, keeping these ordered and unique.
    const starterPaths = new Set(STARTER_NAV.map(item => item.path));
    const subset = NAV_ITEMS.filter(item => starterPaths.has(item.path));
    const nav = STARTER_PRESENTATION ? NAV_ITEMS : subset;

    expect(nav).toEqual(STARTER_NAV);
  });

  it.each(SITE_LOCALES)('%s translates every navigation label', locale => {
    for (const { labelKey } of NAV_ITEMS) {
      const [group = '', key = ''] = labelKey.split('.');

      const text = texts(locale)[group]?.[key] ?? '';

      expect({ labelKey, filled: text.length > 0 }).toEqual({ labelKey, filled: true });
    }
  });
});
