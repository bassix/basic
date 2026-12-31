import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPORTED_LOCALES } from '@basic/i18n';

const dir = join(__dirname, '..', 'i18n');
const KEYS = [
  'nav.skipToContent',
  'pagination.previous',
  'pagination.next',
  'pagination.page',
  'dialog.close',
  'toast.dismiss',
  'toast.info',
  'toast.success',
  'toast.warning',
  'toast.error',
] as const;

const load = (locale: string): unknown =>
  JSON.parse(readFileSync(join(dir, locale, 'core.json'), 'utf8'));

function lookup(catalogue: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalogue,
    );
}

/**
 * The texts of the navigation and overlay components that the templates build from a variable (`'toast.' + kind`) and
 * that `component-texts.spec.ts` therefore cannot find: all seven languages, filled, with the placeholder of English.
 */
describe('navigation and overlay component texts', () => {
  it.each(SUPPORTED_LOCALES)('%s has every key as a non-empty text', locale => {
    const catalogue = load(locale);

    for (const key of KEYS) {
      const text = lookup(catalogue, key);

      expect({ key, filled: typeof text === 'string' && text.trim().length > 0 }).toEqual({
        key,
        filled: true,
      });
    }
  });

  it.each(SUPPORTED_LOCALES)('%s keeps the page number placeholder', locale => {
    expect(lookup(load(locale), 'pagination.page')).toContain('{{number}}');
  });

  it.each(SUPPORTED_LOCALES.filter(locale => locale !== 'en'))(
    '%s translates the actions: no text repeats English ("Page" in French and "Error" in Spanish are the same word)',
    locale => {
      const english = load('en');

      for (const key of [
        'pagination.previous',
        'pagination.next',
        'dialog.close',
        'toast.dismiss',
        'toast.success',
        'toast.warning',
      ]) {
        expect({ key, copy: lookup(load(locale), key) === lookup(english, key) }).toEqual({
          key,
          copy: false,
        });
      }
    },
  );

  it('names the four toast kinds differently in every language, so the word carries the kind', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const kinds = ['info', 'success', 'warning', 'error'].map(kind =>
        lookup(load(locale), `toast.${kind}`),
      );

      expect(new Set(kinds).size).toBe(4);
    }
  });
});
