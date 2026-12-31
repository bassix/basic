import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPORTED_LOCALES } from '@basic/i18n';

function leaves(value: unknown, prefix = ''): Record<string, string> {
  if (typeof value === 'string') return { [prefix]: value };
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
      Object.entries(leaves(child, prefix ? `${prefix}.${key}` : key)),
    ),
  );
}
const dir = join(__dirname, '../../../../../i18n');
function catalogue(locale: string, name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, locale, `${name}.json`), 'utf8')) as Record<
    string,
    unknown
  >;
}
const english = leaves(catalogue('en', 'admin')['publishDialog']);

it.each(SUPPORTED_LOCALES)(
  '%s has complete publish dialog texts with matching placeholders and save guidance',
  locale => {
    const admin = catalogue(locale, 'admin');
    const texts = leaves(admin['publishDialog']);
    expect(Object.keys(texts).sort()).toEqual(Object.keys(english).sort());
    for (const [key, value] of Object.entries(texts)) {
      expect(value.trim().length).toBeGreaterThan(0);
      const placeholders = (text: string): string[] =>
        [...text.matchAll(/{{\w+}}/g)].map(match => match[0]).sort();
      expect(placeholders(value)).toEqual(placeholders(english[key] ?? ''));
    }
    expect(texts['heading.save']).toBeDefined();
    expect(texts['forbidden.textSave']).toContain('{{roles}}');
    expect(texts['forbidden.rolesFallback']).not.toBe('');
    expect(texts['needFix.summary']).toBe('{{heading}}: {{reasons}}');
    expect(texts['images.scheduleNote.one']).not.toContain('{{count}}');
    expect((admin['blog'] as Record<string, unknown>)['mediaReadiness']).toBeUndefined();
    const media = catalogue(locale, 'core')['media'] as Record<string, unknown>;
    expect(Object.keys(leaves(media['pick'])).sort()).toEqual(['releaseLabel', 'unreleasedHint']);
    for (const text of Object.values(leaves(media['pick'])))
      expect(text.trim().length).toBeGreaterThan(0);
  },
);
