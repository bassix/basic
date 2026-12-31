import { type Locale } from '@basic/i18n';

import { paletteMatches } from './palette-match';

describe('paletteMatches', () => {
  it.each<[string, string, Locale, boolean]>([
    ['Kontakt', 'kont', 'de', true],
    ['Kontakt', 'TAK', 'de', true],
    ['Übersicht', 'uber', 'de', true],
    ['Café', 'FE', 'fr', true],
    ['Cafe\u0301', 'CAFÉ', 'fr', true],
    ['CAFÉ', 'fe\u0301', 'fr', true],
    ['Pages', 'media', 'en', false],
    ['Kontakt', 'kontaktieren', 'de', false],
    ['Pages', '', 'en', false],
    ['', 'pages', 'en', false],
    ['', '', 'en', false],
    ['A.B [draft]', '.[', 'en', false],
    ['A.B [draft]', '[draft]', 'en', true],
    ['Pages and posts', 'and posts', 'en', true],
    ['Pages', '\u0301', 'en', false],
    ['Pages', ' Pages', 'en', false],
    ['Pages  and posts', 'Pages and', 'en', false],
    ['Pages and posts', ' ', 'en', true],
  ])('matches %j against %j in %s: %s', (label, query, locale, expected) => {
    expect(paletteMatches(label, query, locale)).toBe(expected);
  });
});
