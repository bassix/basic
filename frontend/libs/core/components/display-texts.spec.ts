import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPORTED_LOCALES } from '@basic/i18n';

const dir = join(__dirname, '..', 'i18n');
const load = (locale: string): unknown =>
  JSON.parse(readFileSync(join(dir, locale, 'core.json'), 'utf8'));
const lookup = (catalogue: unknown, key: string): unknown =>
  key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalogue,
    );

// Texts that the components of display and feedback build from a variable (`'alert.tone.' + tone`), which the literal
// scan of component-texts.spec.ts cannot see.
const KEYS = [
  'adminHint.hide',
  'adminHint.about',
  'alert.tone.info',
  'alert.tone.success',
  'alert.tone.warning',
  'alert.tone.error',
  'errorState.status',
  'errorState.type',
  'errorState.instance',
  'table.ascending',
  'table.descending',
  'table.sorted',
  'table.shown',
  'table.position',
  'table.noMatch',
];

describe('texts of the display and feedback components', () => {
  it.each(SUPPORTED_LOCALES)('%s has every text, and keeps the placeholders of English', locale => {
    for (const key of KEYS) {
      const text = lookup(load(locale), key);
      const english = lookup(load('en'), key) as string;
      const placeholders = (value: string): string[] =>
        [...value.matchAll(/{{\s*\w+\s*}}/g)].map(match => match[0]).sort();

      expect({ key, filled: typeof text === 'string' && text.trim().length > 0 }).toEqual({
        key,
        filled: true,
      });
      expect({ key, placeholders: placeholders(text as string) }).toEqual({
        key,
        placeholders: placeholders(english),
      });
    }
  });

  it.each([
    'alert.tone.warning',
    'table.next',
    'table.noMatch',
    'rateLimit.title',
    'spinner.loading',
    'progress.working',
  ])('%s is translated: no language other than English repeats the English text', key => {
    const english = lookup(load('en'), key);

    for (const locale of SUPPORTED_LOCALES.filter(item => item !== 'en')) {
      expect({ locale, copy: lookup(load(locale), key) === english }).toEqual({
        locale,
        copy: false,
      });
    }
  });
});
