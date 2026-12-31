import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPORTED_LOCALES } from '@basic/i18n';

import { STYLEGUIDE_DATA } from './styleguide-data';
import { STYLEGUIDE_PAGES } from './styleguide-pages';

const root = __dirname;
const catalogues = join(root, '..', '..', 'i18n');
const load = (locale: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(catalogues, locale, 'styleguide.json'), 'utf8')) as Record<
    string,
    unknown
  >;

function leaves(node: unknown, prefix = ''): Record<string, string> {
  if (typeof node === 'string') {
    return { [prefix]: node };
  }

  return Object.entries(node as Record<string, unknown>).reduce<Record<string, string>>(
    (all, [key, value]) => ({ ...all, ...leaves(value, prefix === '' ? key : `${prefix}.${key}`) }),
    {},
  );
}

function templates(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory()
      ? templates(join(dir, entry.name))
      : entry.name.endsWith('.html')
        ? [readFileSync(join(dir, entry.name), 'utf8')]
        : [],
  );
}

describe('style guide texts', () => {
  const english = leaves(load('en'));

  it.each(SUPPORTED_LOCALES)(
    '%s has exactly the ordered keys of English, all non-empty',
    locale => {
      const texts = leaves(load(locale));

      expect(Object.keys(texts)).toEqual(Object.keys(english));
      expect(Object.values(texts).every(text => text.trim().length > 0)).toBe(true);
    },
  );

  it.each(SUPPORTED_LOCALES)('%s keeps the placeholders of English', locale => {
    const texts = leaves(load(locale));
    const placeholders = (text: string): string[] =>
      [...text.matchAll(/{{\s*\w+\s*}}/g)].map(m => m[0]).sort();

    for (const [key, text] of Object.entries(english)) {
      expect({ key, found: placeholders(texts[key] ?? '') }).toEqual({
        key,
        found: placeholders(text),
      });
    }
  });

  it.each(SUPPORTED_LOCALES)('%s translates the inline media picker demo texts', locale => {
    const source = readFileSync(join(root, 'pages', 'media-picker-demo.ts'), 'utf8');
    const keys = [...source.matchAll(/'(media\.[\w.]+)'\s*\|\s*transloco/g)].map(
      match => match[1] ?? '',
    );
    const texts = leaves(JSON.parse(readFileSync(join(catalogues, locale, 'core.json'), 'utf8')));

    expect(keys).toContain('media.demoTitle');
    for (const key of keys) {
      expect({ key, filled: (texts[key]?.trim().length ?? 0) > 0 }).toEqual({ key, filled: true });
    }
  });

  it.each(SUPPORTED_LOCALES)(
    '%s translates the inline media detail demo in the style guide scope',
    locale => {
      const source = readFileSync(join(root, 'admin', 'admin-media-detail-demo.ts'), 'utf8');
      const keys = [...source.matchAll(/'([\w.-]+)'\s*\|\s*transloco/g)].map(
        match => match[1] ?? '',
      );
      const texts = leaves(load(locale));

      expect(keys).toContain('styleguide.admin.media-detail.demo.details');
      for (const key of keys) {
        expect(key).toMatch(/^styleguide\./);
        expect({
          key,
          filled: (texts[key.replace(/^styleguide\./, '')]?.trim().length ?? 0) > 0,
        }).toEqual({
          key,
          filled: true,
        });
      }
    },
  );

  it('has a title and a lead for every page and a heading and a "When to use" line for every section', () => {
    const shared = leaves(JSON.parse(readFileSync(join(catalogues, 'en', 'core.json'), 'utf8')));
    const texts = {
      ...shared,
      ...Object.fromEntries(
        Object.entries(english).map(([key, value]) => [`styleguide.${key}`, value]),
      ),
    };
    for (const page of STYLEGUIDE_PAGES) {
      expect(english[`pages.${page.key}.title`]).toEqual(expect.any(String));
      expect(english[`pages.${page.key}.lead`]).toEqual(expect.any(String));

      for (const { titleKey: key, whenKey } of page.sections) {
        expect({ key, title: typeof texts[key] }).toEqual({ key, title: 'string' });
        expect({ key, when: typeof texts[whenKey ?? key.replace(/\.title$/, '.when')] }).toEqual({
          key,
          when: 'string',
        });
      }
    }
  });

  it('has a name for every color preset, and a use for every duration', () => {
    for (const preset of STYLEGUIDE_DATA.presets) {
      expect(english[`presets.${preset.id}`]).toEqual(expect.any(String));
    }

    for (const name of Object.keys(STYLEGUIDE_DATA.duration)) {
      expect(english[`motion.uses.${name}`]).toEqual(expect.any(String));
    }
  });

  it('defines every key that a template names literally', () => {
    const used = new Set(
      templates(root).flatMap(html => [
        ...[...html.matchAll(/'styleguide\.([\w.]+?)'/g)].map(m => m[1] ?? ''),
        ...[...html.matchAll(/Key="styleguide\.([\w.]+)"/g)].map(m => m[1] ?? ''),
      ]),
    );

    expect(used.size).toBeGreaterThan(40);

    for (const key of used) {
      // a key that ends with a dot is the start of a dynamic key: some text has to live below it
      const defined = key.endsWith('.')
        ? Object.keys(english).some(name => name.startsWith(key))
        : key in english;

      expect({ key, defined }).toEqual({ key, defined: true });
    }
  });

  it('has no English demo text written into a template: every visible text is a key', () => {
    const found: string[] = [];

    for (const html of templates(root)) {
      // string literals inside property bindings: two words are a sentence, not an identifier or a key
      for (const [, expression] of html.matchAll(/\s\[[\w.-]+\]="([^"]*)"/g)) {
        for (const [, literal] of (expression ?? '').matchAll(/'([^']*)'/g)) {
          if (/[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(literal ?? '')) {
            found.push(literal ?? '');
          }
        }
      }

      // static attributes that people read or hear
      for (const [, name, value] of html.matchAll(
        /\s(label|placeholder|aria-label|title|alt)="([^"[{]+)"/g,
      )) {
        found.push(`${name}="${value}"`);
      }
    }

    expect(found).toEqual([]);
  });
});
