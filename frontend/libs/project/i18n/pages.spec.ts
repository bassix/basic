import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type Locale } from '@basic/i18n';

import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from '../site';

interface Pages {
  home: {
    statements: Record<'code' | 'languages' | 'colors', { title: string; text: string }>;
    tiles: { label: string } & Record<'news' | 'contact' | 'admin', { text: string }>;
  };
}

/** The texts of exactly the configured languages (libs/project/site.ts); files of other languages are not required. */
function pagesOf(locales: readonly Locale[]): Record<string, Pages> {
  return Object.fromEntries(
    locales.map(locale => [
      locale,
      JSON.parse(readFileSync(join(__dirname, locale, 'pages.json'), 'utf8')) as Pages,
    ]),
  );
}

const LOCALES = pagesOf(SITE_LOCALES);

function textsOf(locale: Locale): Pages {
  const texts = LOCALES[locale];

  if (texts === undefined) {
    throw new Error(`No project texts for ${locale}.`);
  }

  return texts;
}

// the default language is the reference of keys and of "translated, not copied"
const reference = textsOf(SITE_DEFAULT_LOCALE);

const STATEMENTS = ['code', 'languages', 'colors'] as const;
const TILES = ['news', 'contact', 'admin'] as const;

function keysOf(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) {
    return [prefix];
  }

  return Object.entries(value).flatMap(([key, child]) =>
    keysOf(child, prefix === '' ? key : `${prefix}.${key}`),
  );
}

describe('project texts of the start page', () => {
  it.each(Object.entries(LOCALES))(
    '%s has the same keys as the default language, all filled',
    (_locale, texts) => {
      expect(keysOf(texts).sort()).toEqual(keysOf(reference).sort());

      for (const key of keysOf(texts)) {
        const value = key
          .split('.')
          .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], texts);

        expect({ key, filled: typeof value === 'string' && value.trim() !== '' }).toEqual({
          key,
          filled: true,
        });
      }
    },
  );

  it.each(Object.entries(LOCALES))(
    '%s omits the removed public style guide link labels',
    (_locale, texts) => {
      for (const key of ['demo.styleGuide', 'demo.see', 'home.hero.styleGuide']) {
        expect(keysOf(texts)).not.toContain(key);
      }
    },
  );

  it.each(Object.entries(LOCALES))(
    '%s keeps the headlines within twelve words',
    (_locale, texts) => {
      for (const key of STATEMENTS) {
        expect(texts.home.statements[key].title.trim().split(/\s+/).length).toBeLessThanOrEqual(12);
      }
    },
  );

  it.each(Object.entries(LOCALES))(
    '%s says honestly that the tiles come later',
    (_locale, texts) => {
      expect(texts.home.tiles.label).not.toBe('');

      for (const key of TILES) {
        expect(texts.home.tiles[key].text).not.toMatch(/https?:|href/i);
      }
    },
  );

  for (const locale of SITE_LOCALES.filter(locale => locale !== SITE_DEFAULT_LOCALE)) {
    it(`${locale} is translated, not copied from the default language`, () => {
      const texts = textsOf(locale);

      for (const key of STATEMENTS) {
        expect(texts.home.statements[key].title).not.toBe(reference.home.statements[key].title);
        expect(texts.home.statements[key].text).not.toBe(reference.home.statements[key].text);
      }

      for (const key of TILES) {
        expect(texts.home.tiles[key].text).not.toBe(reference.home.tiles[key].text);
      }
    });
  }
});

describe('project texts of the configured language set', () => {
  it('exist for exactly the languages of libs/project/site.ts, the default among them', () => {
    expect(Object.keys(LOCALES).sort()).toEqual([...SITE_LOCALES].sort());
    expect(Object.keys(LOCALES)).toContain(SITE_DEFAULT_LOCALE);
  });
});
