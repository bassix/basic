import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPORTED_LOCALES } from './locales';

function leaves(value: unknown, path = ''): [string, string][] {
  return typeof value === 'string'
    ? [[path, value]]
    : Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
        leaves(child, path + '.' + key),
      );
}

function accountTexts(locale: string): [string, string][] {
  const core = JSON.parse(
    readFileSync(join(__dirname, '..', locale, 'core.json'), 'utf8'),
  ) as Record<string, unknown>;
  const shell = core['shell'] as Record<string, unknown>;
  const admin = JSON.parse(readFileSync(join(__dirname, '..', locale, 'admin.json'), 'utf8')) as {
    settings: { identity: { customers: unknown } };
  };
  return [
    ...['auth', 'account', 'addresses'].flatMap(group => leaves(core[group], group)),
    ...leaves(shell['account'], 'shell.account'),
    ...leaves(admin.settings.identity.customers, 'admin.settings.identity.customers'),
  ];
}

describe('shared and customer auth copy', () => {
  it.each(SUPPORTED_LOCALES)('%s has every key, filled, with the same substitutions', locale => {
    const source = accountTexts('en');
    const translated = accountTexts(locale);
    expect(translated.map(([key]) => key)).toEqual(source.map(([key]) => key));
    expect(translated.filter(([, text]) => text.trim() === '')).toEqual([]);
    expect(translated.map(([key, text]) => [key, text.match(/\{\{\w+\}\}/g) ?? []])).toEqual(
      source.map(([key, text]) => [key, text.match(/\{\{\w+\}\}/g) ?? []]),
    );
  });
  it.each(SUPPORTED_LOCALES)(
    '%s has no duplicate copies of the moved admin auth groups',
    locale => {
      const admin = JSON.parse(
        readFileSync(join(__dirname, '..', locale, 'admin.json'), 'utf8'),
      ) as Record<string, unknown>;
      expect(
        ['login', 'forgot', 'password', 'link', 'auth'].filter(group => group in admin),
      ).toEqual([]);
    },
  );
});
