import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPORTED_LOCALES } from '@basic/i18n';

const dir = join(__dirname, '..', 'i18n');
const KEYS = [
  'shell.home',
  'shell.homeLabel',
  'shell.navLabel',
  'shell.menuOpen',
  'shell.menuTitle',
  'shell.operatorTitle',
  'shell.operatorPlaceholder',
  'shell.legalTitle',
  'shell.footerLanguage',
  'shell.copyright',
  'shell.account.signIn',
  'shell.account.menu',
  'shell.account.profile',
  'shell.account.administration',
  'shell.account.signOut',
  'shell.account.signOutFailed',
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

/** The texts of the page shell in all seven languages. */
describe('page shell texts', () => {
  it.each(SUPPORTED_LOCALES)('%s has every key as a non-empty text', locale => {
    for (const key of KEYS) {
      const text = lookup(load(locale), key);

      expect({ key, filled: typeof text === 'string' && text.trim().length > 0 }).toEqual({
        key,
        filled: true,
      });
    }
  });

  it.each(SUPPORTED_LOCALES)('%s keeps the copyright placeholders', locale => {
    expect(lookup(load(locale), 'shell.copyright')).toBe('© {{year}} {{name}}');
  });

  it.each(SUPPORTED_LOCALES.filter(locale => locale !== 'en'))(
    '%s translates the menu and footer texts: none repeats English',
    locale => {
      for (const key of [
        'shell.menuOpen',
        'shell.operatorPlaceholder',
        'shell.footerLanguage',
        'shell.account.signIn',
        'shell.account.profile',
        'shell.account.signOut',
        'shell.account.signOutFailed',
      ]) {
        expect({ key, copy: lookup(load(locale), key) === lookup(load('en'), key) }).toEqual({
          key,
          copy: false,
        });
      }
    },
  );

  it.each(SUPPORTED_LOCALES)(
    '%s names the navigation of the style guide demo differently from the one of the shell',
    locale => {
      const shell = lookup(load(locale), 'shell.navLabel');
      const demo = lookup(
        JSON.parse(readFileSync(join(dir, locale, 'styleguide.json'), 'utf8')),
        'navigation.demo.main',
      );

      // two navigation landmarks with the same name on one page fail the accessibility check
      expect({ shell, same: shell === demo, demo: typeof demo }).toEqual({
        shell,
        same: false,
        demo: 'string',
      });
    },
  );

  it('has no e-mail address or phone number in any footer text', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const texts = KEYS.map(key => String(lookup(load(locale), key))).join(' ');

      expect(texts).not.toMatch(/@|mailto:|tel:/i);
    }
  });
});
