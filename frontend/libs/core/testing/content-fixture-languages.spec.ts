import { KNOWN_LOCALES } from '../i18n/src/locales';

import { contentFixtureLanguages } from './content-fixture-languages';

describe('contentFixtureLanguages', () => {
  it('preserves the starter fixture languages and their publication order', () => {
    expect(contentFixtureLanguages(KNOWN_LOCALES)).toEqual(['en', 'de', 'fr']);
  });

  it.each(KNOWN_LOCALES)('keeps the single enabled language %s', locale => {
    expect(contentFixtureLanguages([locale])).toEqual([locale]);
  });

  it('fills missing fixture slots without writing disabled languages', () => {
    expect(contentFixtureLanguages(['it', 'pl', 'de', 'nl'])).toEqual(['it', 'de', 'pl']);
  });

  it('publishes the first enabled language used by the native stack probe', () => {
    expect(contentFixtureLanguages(['pl', 'en', 'de', 'fr'])).toEqual(['pl', 'en', 'de']);
  });

  it('leaves an empty language set empty for the caller to refuse', () => {
    expect(contentFixtureLanguages([])).toEqual([]);
  });
});
