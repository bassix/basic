import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type Locale } from '../../libs/core/i18n/src/locales';

import { FIRST_LOCALE } from './site-languages';

const catalogues = new Map<Locale, Record<string, unknown>>();

/** The shared and administration keys of AdminTranslationLoader, also available before navigation. */
export function adminText(
  key: string,
  values: Record<string, string | number> = {},
  locale: Locale = FIRST_LOCALE,
): string {
  let texts = catalogues.get(locale);
  if (!texts) {
    const read = (file: string): Record<string, unknown> =>
      JSON.parse(
        readFileSync(join(__dirname, '../../libs/core/i18n', locale, file + '.json'), 'utf8'),
      ) as Record<string, unknown>;
    texts = { ...read('core'), admin: read('admin'), mail: read('mail') };
    catalogues.set(locale, texts);
  }
  let text: unknown = texts;
  for (const part of key.split('.')) {
    if (!text || typeof text !== 'object') throw new Error(`Invalid admin translation: ${key}`);
    text = (text as Record<string, unknown>)[part];
  }
  if (typeof text !== 'string') throw new Error(`Missing admin translation: ${locale}/${key}`);
  return text.replace(/{{\s*(\w+)\s*}}/g, (_, name: string) => {
    if (values[name] === undefined) throw new Error(`Missing ${name} for ${key}`);
    return String(values[name]);
  });
}

/** Keep anchored name checks literal even when a translation contains punctuation. */
export function labelPattern(label: string, suffix = ''): RegExp {
  return new RegExp('^' + literal(label) + suffix);
}

function literal(label: string): string {
  return label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Match the translated sentence around a non-empty, dynamic title or name. */
export function messagePattern(
  key: string,
  field: string,
  exact = false,
  values: Record<string, string> = {},
): RegExp {
  const marker = 'DYNAMIC_VALUE';
  const text = adminText(key, { ...values, [field]: marker });
  if (!text.includes(marker)) throw new Error(`Missing ${field} in ${key}`);
  const pattern = text.split(marker).map(literal).join('.+');
  return new RegExp(exact ? '^' + pattern + '$' : pattern);
}
