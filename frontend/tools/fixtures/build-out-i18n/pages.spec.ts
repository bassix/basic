import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from '../site';

import en from './en/pages.json';

// A build-out may use English as its schema even when German is its default language.
it.each(SITE_LOCALES.filter(locale => locale !== SITE_DEFAULT_LOCALE))(
  '%s has the same keys as English',
  locale => {
    const pages = JSON.parse(
      readFileSync(join(__dirname, locale, 'pages.json'), 'utf8'),
    ) as typeof en;

    expect(Object.keys(pages)).toEqual(Object.keys(en));
  },
);
