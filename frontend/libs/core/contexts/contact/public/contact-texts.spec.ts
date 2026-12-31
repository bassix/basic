import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { CONTACT_KINDS } from '@basic/api';
import { mergeTranslations, SUPPORTED_LOCALES } from '@basic/i18n';

const dir = join(__dirname, '..', '..', '..', 'i18n');
const SOURCES = [
  __dirname,
  ...['contact-form', 'contact-page', 'contact-thanks-page'].map(folder => join(__dirname, folder)),
  join(__dirname, '..', '..', '..', 'templates', 'public-shell'),
  join(__dirname, '..', '..', '..', 'templates', 'public-shell', 'contact-noscript'),
  join(__dirname, '..', '..', '..', 'components', 'public-contacts'),
  join(__dirname, '..', '..', '..', 'components', 'contact-link'),
  join(__dirname, '..', '..', '..', 'pages-default', 'styleguide', 'contact'),
];

function templates(path: string): string[] {
  return readdirSync(path, { withFileTypes: true }).flatMap(entry =>
    /\.(?:html|ts)$/.test(entry.name) && !entry.name.endsWith('.spec.ts')
      ? [readFileSync(join(path, entry.name), 'utf8')]
      : [],
  );
}

function lookup(catalogue: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalogue,
    );
}

/** Every text of the contact feature, its pages and the noscript note exists in all seven languages (R-31-10). */
describe('contact texts', () => {
  const keys = [
    ...new Set(
      SOURCES.flatMap(templates).flatMap(source => [
        ...[...source.matchAll(/'(contact(?:\.[A-Za-z]+)+)'/g)].map(match => match[1] ?? ''),
        // The shared list and its demo select contact keys by kind, rather than spelling out each channel.
        ...[...source.matchAll(/'(contact\.(?:channel|label)\.)'\s*\+/g)].flatMap(match =>
          CONTACT_KINDS.map(kind => `${match[1]}${kind}`),
        ),
      ]),
    ),
  ];
  const scopedTexts = (locale: string): Record<string, unknown> =>
    JSON.parse(
      readFileSync(join(__dirname, '..', 'i18n', locale, 'contact.json'), 'utf8'),
    ) as Record<string, unknown>;
  const catalogue = (locale: string): unknown =>
    mergeTranslations(
      JSON.parse(readFileSync(join(dir, locale, 'core.json'), 'utf8')) as Record<string, unknown>,
      { contact: scopedTexts(locale) },
    );

  it.each(SUPPORTED_LOCALES)('%s scopes the page and summary to Contact', locale => {
    expect(Object.keys(scopedTexts(locale)).sort()).toEqual(['page', 'summary']);
  });

  it('finds the keys of the form, the pages and the note', () => {
    expect(keys).toEqual(
      expect.arrayContaining([
        'contact.form.submit',
        'contact.form.requiredNote',
        'contact.form.privacyNotice',
        'contact.form.consent',
        'contact.form.privacy',
        'contact.channel.email',
        'contact.channel.phone',
        'contact.channel.whatsapp',
        'contact.channel.mobile',
        'contact.label.email',
        'contact.label.phone',
        'contact.label.mobile',
        'contact.label.whatsapp',
        'contact.summary.subject',
        'contact.error.required',
        'contact.error.tooShort',
        'contact.error.tooLong',
        'contact.error.invalid',
        'contact.error.email',
        'contact.error.consent',
        'contact.page.title',
        'contact.page.mail',
        'contact.thanks.title',
        'contact.summary.print',
        'contact.noscriptLink',
      ]),
    );
  });

  it.each(SUPPORTED_LOCALES)('%s has every key as a non-empty text', locale => {
    for (const key of keys) {
      const text = lookup(catalogue(locale), key);

      expect({ key, filled: typeof text === 'string' && text.trim().length > 0 }).toEqual({
        key,
        filled: true,
      });
    }
  });

  it.each(SUPPORTED_LOCALES)('%s keeps the intro dash with the preceding word', locale => {
    const intro = lookup(catalogue(locale), 'contact.page.intro') as string;

    expect(intro).toContain('\u00a0–');
    expect(intro).not.toMatch(/[^\u00a0]–/u);
  });

  it.each(SUPPORTED_LOCALES.filter(locale => locale !== 'en'))(
    '%s translates the texts instead of repeating the English ones',
    locale => {
      for (const key of [
        'contact.form.submit',
        'contact.form.requiredNote',
        'contact.form.privacyNotice',
        'contact.form.consent',
        'contact.error.consent',
        'contact.page.intro',
        'contact.page.details',
        'contact.thanks.title',
        'contact.thanks.text',
        'contact.summary.subject',
        'contact.error.required',
      ]) {
        expect({
          key,
          copy: lookup(catalogue(locale), key) === lookup(catalogue('en'), key),
        }).toEqual({
          key,
          copy: false,
        });
      }
    },
  );

  it.each(SUPPORTED_LOCALES)(
    '%s keeps the page description for search engines within 160 characters',
    locale => {
      const text = lookup(catalogue(locale), 'contact.page.description') as string;

      expect(text.length).toBeGreaterThan(40);
      expect(text.length).toBeLessThanOrEqual(160);
    },
  );
});
