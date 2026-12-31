import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { KNOWN_LOCALES } from './locales';

// PHPUnit compares this ordered contract with the live registry union.
const kinds = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../../backend/tests/Fixtures/mail-kinds.json'), 'utf8'),
) as string[];
const catalogue = (locale: string): Record<string, unknown> =>
  JSON.parse(readFileSync(resolve(__dirname, '..', locale, 'mail.json'), 'utf8')) as Record<
    string,
    unknown
  >;

function keys(node: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null
      ? keys(value as Record<string, unknown>, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

describe('mail catalogue contract (included in the regular Jest build gate)', () => {
  it.each([
    ['de', 'Postausgang'],
    ['en', 'Outbox'],
    ['fr', 'Boîte d’envoi'],
    ['es', 'Bandeja de salida'],
    ['it', 'Posta in uscita'],
    ['nl', 'Postvak uit'],
    ['pl', 'Skrzynka nadawcza'],
  ])('uses the short outbox name for the %s title and breadcrumb', (locale, label) => {
    const mail = catalogue(locale);
    expect(mail['title']).toBe(label);
    expect(mail['outboxCaption']).toBe(label);
  });
  it('reads the canonical backend filter catalogue', () => {
    expect(kinds).toContain('contact-assignment');
    expect(kinds).toContain('password-reset-requests');
    expect(kinds.length).toBeGreaterThan(10);
  });
  it('holds every literal Outbox list and detail-page key', () => {
    const sources = ['outbox', 'outbox-detail']
      .flatMap(name =>
        ['ts', 'html'].map(extension =>
          readFileSync(
            resolve(__dirname, '../../contexts/email/admin/' + name + '.' + extension),
            'utf8',
          ),
        ),
      )
      .join('\n');
    const withoutPermissions = sources.replace(/\.can\('mail\.[^']+'\)/g, '');
    const used = [...withoutPermissions.matchAll(/'(mail\.[\w.-]+)'(?!\s*:)/g)]
      .map(match => match[1]?.slice(5) ?? '')
      .filter(key => !key.endsWith('.'));
    const available = keys(catalogue('en'));
    expect(used.length).toBeGreaterThan(20);
    expect(used.filter(key => !available.includes(key))).toEqual([]);
  });
  it.each(KNOWN_LOCALES)(
    '%s labels every canonical mail kind and every local count form',
    locale => {
      const mail = catalogue(locale);
      expect(keys(mail).sort()).toEqual(keys(catalogue('en')).sort());
      expect(String(mail['bulkCopyResult']).trim().length).toBeGreaterThan(0);
      const deliverability = mail['deliverability'] as {
        suppressions: { confirmLift: string; reasonCode: Record<string, string> };
      };
      expect(deliverability.suppressions.confirmLift).toContain('{{address}}');
      for (const reason of ['hard_bounce', 'manual'])
        expect(deliverability.suppressions.reasonCode[reason]?.trim().length ?? 0).toBeGreaterThan(
          0,
        );
      expect(
        (mail['reason'] as Record<string, string>)['other']?.trim().length ?? 0,
      ).toBeGreaterThan(0);
      const labels = mail['kindLabel'] as Record<string, string>;
      for (const kind of [...kinds, 'other'])
        expect(labels[kind ?? '']?.trim().length ?? 0).toBeGreaterThan(0);
      for (const key of ['matching', 'recipients']) {
        const count = mail[key] as Record<string, string>;
        for (const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories)
          expect(count[category]?.includes('{{count}}')).toBe(true);
      }
    },
  );
});
