import type * as I18n from '@basic/i18n';

import type * as LocalizedRoutes from '../../contexts/website/public/localized-routes';

import {
  CORE_PAGE_SLUGS,
  LEGACY_ACCOUNT_ROOTS,
  LEGAL_PAGES,
  LEGAL_SLUGS,
  definePageSlugs,
  legalPageOf,
  localizeSegments,
  type PageSlugs,
  pagePaths,
  pageSegments,
} from './legal-slugs';
import { type Locale, SUPPORTED_LOCALES } from './locales';

describe('legal slugs', () => {
  it('names every legal page in all seven languages, as the issue lists them', () => {
    expect(LEGAL_SLUGS).toEqual({
      'legal-notice': {
        en: 'legal-notice',
        de: 'impressum',
        pl: 'nota-prawna',
        fr: 'mentions-legales',
        es: 'aviso-legal',
        nl: 'juridische-informatie',
        it: 'note-legali',
      },
      privacy: {
        en: 'privacy',
        de: 'datenschutz',
        pl: 'polityka-prywatnosci',
        fr: 'confidentialite',
        es: 'privacidad',
        nl: 'privacyverklaring',
        it: 'informativa-privacy',
      },
      terms: {
        en: 'terms',
        de: 'agb',
        pl: 'regulamin',
        fr: 'conditions-generales',
        es: 'condiciones',
        nl: 'algemene-voorwaarden',
        it: 'termini-e-condizioni',
      },
    });
  });

  it('keeps the English slug equal to the slug of the API', () => {
    expect(LEGAL_PAGES.map(page => LEGAL_SLUGS[page].en)).toEqual([...LEGAL_PAGES]);
  });

  it('uses every slug once over all pages and languages, as a lower case path segment', () => {
    const slugs = LEGAL_PAGES.flatMap(page =>
      SUPPORTED_LOCALES.map(locale => LEGAL_SLUGS[page][locale]),
    );

    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs.filter(slug => !/^[a-z]+(?:-[a-z]+)*$/.test(slug))).toEqual([]);
  });

  it('finds the page of a slug in any language and nothing for another segment', () => {
    expect(legalPageOf('impressum')).toBe('legal-notice');
    expect(legalPageOf('privacy')).toBe('privacy');
    expect(legalPageOf('algemene-voorwaarden')).toBe('terms');
    expect(legalPageOf('contact')).toBeNull();
    expect(legalPageOf('Impressum')).toBeNull();
    expect(legalPageOf('')).toBeNull();
  });

  it('localizes the first segment of a legal page and leaves every other path alone', () => {
    expect(localizeSegments(['legal-notice'], 'de')).toEqual(['impressum']);
    expect(localizeSegments(['impressum'], 'fr')).toEqual(['mentions-legales']);
    expect(localizeSegments(['datenschutz'], 'en')).toEqual(['privacy']);
    expect(localizeSegments(['privacy'], 'pl')).toEqual(['polityka-prywatnosci']);
    expect(localizeSegments(['legal-notice'], 'it')).toEqual(['note-legali']);
    expect(localizeSegments(['datenschutz'], 'it')).toEqual(['informativa-privacy']);
    expect(localizeSegments(['styleguide'], 'nl')).toEqual(['styleguide']);
    expect(localizeSegments([], 'es')).toEqual([]);
  });

  it('localizes the contact page and the thanks page below it, longest match first (#423)', () => {
    expect(localizeSegments(['contact'], 'de')).toEqual(['kontakt']);
    expect(localizeSegments(['contact', 'thanks'], 'de')).toEqual(['kontakt', 'danke']);
    expect(localizeSegments(['kontakt', 'danke'], 'en')).toEqual(['contact', 'thanks']);
    expect(localizeSegments(['contatti', 'grazie'], 'es')).toEqual(['contacto', 'gracias']);
    expect(localizeSegments(['kontakt'], 'fr')).toEqual(['contact']);
    expect(localizeSegments(['contact', 'unknown'], 'de')).toEqual(['kontakt', 'unknown']);
    expect(pagePaths('contact')).toEqual(['contact', 'kontakt', 'contacto', 'contatti']);
    expect(pageSegments('contact/thanks', 'pl')).toEqual(['kontakt', 'dziekujemy']);
  });

  it('gives every starter page lower-case ASCII addresses that no other page uses', () => {
    const owners = new Map<string, string>();

    for (const [page, slugs] of Object.entries({ ...LEGAL_SLUGS, ...CORE_PAGE_SLUGS })) {
      for (const locale of SUPPORTED_LOCALES) {
        const path = slugs[locale];

        expect(path).toMatch(/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/);
        expect([page, owners.get(path) ?? page]).toEqual([page, page]);
        owners.set(path, page);
      }
    }
  });

  it('reserves former account roots and their descendants across languages', () => {
    for (const root of Object.values(LEGACY_ACCOUNT_ROOTS)) {
      for (const en of [root, root + '/prices']) {
        const shop = { ...LEGAL_SLUGS.privacy, en };
        expect(() => definePageSlugs({ shop })).toThrow(/reserved for account redirects/);
      }
    }
  });

  it('lets a build-out add its pages and refuses a taken or malformed address', () => {
    const about = {
      en: 'about',
      de: 'ueber-uns',
      pl: 'o-nas',
      fr: 'a-propos',
      es: 'sobre-nosotros',
      nl: 'over-ons',
      it: 'chi-siamo',
    };

    definePageSlugs({ about });
    expect(localizeSegments(['about'], 'de')).toEqual(['ueber-uns']);
    expect(() => definePageSlugs({ team: { ...about, en: 'team', de: 'kontakt' } })).toThrow(
      /belongs to "contact"/,
    );
    expect(() => definePageSlugs({ shop: { ...about, en: 'Shop' } })).toThrow(/lower-case/);
  });

  // issue 3072: Vite evaluates page-slugs.ts anew after a file change, while the registry stays loaded
  describe('a table that is registered again', () => {
    const press: PageSlugs = {
      en: 'press',
      de: 'presse',
      pl: 'prasa',
      fr: 'presse',
      es: 'prensa',
      nl: 'pers',
      it: 'stampa',
    };

    it('is accepted as a new object with the same addresses, also with a further page', () => {
      definePageSlugs({ press });
      const jobs: PageSlugs = {
        en: 'jobs',
        de: 'stellenangebote',
        pl: 'praca',
        fr: 'emplois',
        es: 'empleo',
        nl: 'vacatures',
        it: 'lavoro',
      };

      expect(() => definePageSlugs({ press: { ...press }, jobs })).not.toThrow();
      expect(localizeSegments(['press'], 'de')).toEqual(['presse']);
      expect(localizeSegments(['jobs'], 'de')).toEqual(['stellenangebote']);
    });

    it('brings in no address under a key that is no language of the site', () => {
      const extra = { ...press, pt: 'kontakt' };

      for (const table of [{ press: extra }, { press: { ...extra } }]) {
        definePageSlugs(table);
        expect(pagePaths('press')).toEqual([
          'press',
          'presse',
          'prasa',
          'prensa',
          'pers',
          'stampa',
        ]);
        expect(localizeSegments(['kontakt'], 'en')).toEqual(['contact']);
      }
    });

    it('does not follow a change of the object after the registration', () => {
      const archive = Object.fromEntries(
        SUPPORTED_LOCALES.map(locale => [locale, `archive-${locale}`]),
      ) as Record<Locale, string>;
      definePageSlugs({ archive });
      archive.de = 'kontakt';

      expect(pageSegments('archive', 'de')).toEqual(['archive-de']);
      expect(localizeSegments(['kontakt'], 'en')).toEqual(['contact']);
    });

    it('is refused with another address, and the message names it and the way on', () => {
      definePageSlugs({ press });

      expect(() => definePageSlugs({ press: { ...press, de: 'aktuelles' } })).toThrow(
        /"press" .*"presse" \(de\).*"aktuelles".*restart/s,
      );
      expect(localizeSegments(['press'], 'de')).toEqual(['presse']);
    });

    it('never takes over a page of the starter, not even with its own addresses', () => {
      const starter: Readonly<Record<string, PageSlugs>> = { ...LEGAL_SLUGS, ...CORE_PAGE_SLUGS };

      for (const page of ['privacy', 'contact']) {
        const slugs = starter[page];
        if (slugs === undefined) throw new Error(`Missing starter page ${page}`);
        for (const table of [slugs, { ...slugs }]) {
          expect(() => definePageSlugs({ [page]: table })).toThrow(/page of the starter/);
        }
      }
    });
  });

  it('registers project slugs before building routes and fails without registration', () => {
    type I18nModule = typeof I18n;
    type RoutesModule = typeof LocalizedRoutes;
    interface FixtureRoutes {
      pageRoutes: readonly { path?: string }[];
    }
    const gallery: PageSlugs = {
      en: 'gallery',
      de: 'galerie',
      pl: 'galeria',
      fr: 'galerie',
      es: 'galeria',
      nl: 'galerij',
      it: 'galleria',
    };
    const slugs = { gallery };
    const routesModule = '../../contexts/website/public/localized-routes';

    jest.isolateModules(() => {
      const { localizedRoutes } = jest.requireActual<RoutesModule>(routesModule);
      const load = () => localizedRoutes('gallery', { title: 'Gallery' });

      expect(load).toThrow(/has no localized addresses/);
    });

    jest.isolateModules(() => {
      jest.doMock(
        'build-out-slugs-fixture',
        () => {
          const { definePageSlugs: define } = jest.requireActual<I18nModule>('@basic/i18n');

          define(slugs);

          return { PROJECT_PAGE_SLUGS: slugs };
        },
        { virtual: true },
      );
      jest.doMock(
        'build-out-routes-fixture',
        () => {
          jest.requireMock<{ PROJECT_PAGE_SLUGS: typeof slugs }>('build-out-slugs-fixture');
          const { localizedRoutes } = jest.requireActual<RoutesModule>(routesModule);

          return { pageRoutes: localizedRoutes('gallery', { title: 'Gallery' }) };
        },
        { virtual: true },
      );

      const { pageRoutes } = jest.requireMock<FixtureRoutes>('build-out-routes-fixture');
      const { definePageSlugs: define } = jest.requireActual<I18nModule>('@basic/i18n');
      const paths = pageRoutes.map(route => route.path);

      expect(paths).toEqual(['gallery', 'galerie', 'galeria', 'galerij', 'galleria']);
      // The app entry points register the same table again after routes.ts loaded.
      expect(() => define(slugs)).not.toThrow();
    });
  });
});
