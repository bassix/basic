import { type AdminNavigationEntry, type ManagedPage } from '@basic/api';
import { defineLocales, SUPPORTED_LOCALES } from '@basic/i18n';

import { convertedKind, groupAddress, newContentDraft, pagesModel } from './pages-data';

const group = (address: AdminNavigationEntry['address']): AdminNavigationEntry => ({
  id: 'g',
  parentId: null,
  sortOrder: 0,
  depth: 0,
  labels: { en: 'Services', de: 'Leistungen' },
  target: { type: 'group', value: '' },
  visible: true,
  newTab: false,
  address,
});

describe('Group address model (#844/27357)', () => {
  it('reads On for a new Group and for a Group with an address, Off for a legacy Group', () => {
    expect(pagesModel(null).useName).toBe(true);
    expect(pagesModel(group(null)).useName).toBe(false);
    const saved = pagesModel(
      group({
        enabled: true,
        mode: 'overview',
        depth: 'all_levels',
        slugs: { en: { slug: 'svc', automatic: false } },
      }),
    );
    expect([saved.useName, saved.mode, saved.depth, saved.slugs.en]).toEqual([
      true,
      'overview',
      'all_levels',
      { slug: 'svc', automatic: false },
    ]);
    expect(saved.slugs.de).toEqual({ slug: '', automatic: true });
  });

  it('turns the address on when a Link or Page becomes a Group, and keeps a saved Group as it is', () => {
    const page: AdminNavigationEntry = { ...group(null), target: { type: 'managed', value: 'p' } };
    const asPage = { ...pagesModel(page), kind: 'page' as const, useName: false };
    expect(convertedKind(asPage, 'group', page).useName).toBe(true);
    const legacy = group(null);
    const off = { ...pagesModel(legacy), kind: 'page' as const };
    expect(convertedKind(off, 'group', legacy).useName).toBe(false);
  });

  it('sends the address with a slug row for each language of the labels only', () => {
    const model = { ...pagesModel(null), mode: 'overview' as const };
    expect(groupAddress(model, ['en', 'de'])).toEqual({
      enabled: true,
      slugs: { en: { slug: '', automatic: true }, de: { slug: '', automatic: true } },
      mode: 'overview',
      depth: 'first_level',
    });
  });
});

describe('content made in the structure', () => {
  it('starts a draft per label language, titled after the label, with a neutral slug', () => {
    const draft = newContentDraft({ en: 'About', de: 'Über uns' }, 'abc');
    expect(draft).toMatchObject({ kind: 'page', status: 'draft', publishedAt: null });
    expect(draft.translations.every(row => row.bodyMarkdown.trim() !== '')).toBe(true);
    expect(draft.translations.map(row => [row.locale, row.title, row.slug])).toEqual([
      ['en', 'About', 'content-abc'],
      ['de', 'Über uns', 'content-abc'],
    ]);
  });
});

describe('page slug preservation for disabled languages (#2267)', () => {
  const initialLocales = [...SUPPORTED_LOCALES];

  afterEach(() => {
    defineLocales({ locales: initialLocales, defaultLocale: 'en' });
  });

  it('preserves stored slugs for disabled languages in pagesModel', () => {
    defineLocales({ locales: ['de', 'en', 'fr', 'nl', 'it'], defaultLocale: 'de' });

    const managedPage: ManagedPage = {
      id: 'p-1',
      ownerId: 'e-1',
      kind: 'page',
      labels: { en: 'Blog', de: 'Blog', pl: 'Blog', es: 'Blog' },
      slugs: {
        en: { slug: 'blog', automatic: false },
        de: { slug: 'blog', automatic: false },
        pl: { slug: 'wpisy-blogowe', automatic: false },
        es: { slug: 'articulos-blog', automatic: false },
      },
      contentId: null,
      members: [],
      listing: 'blog',
      published: true,
      version: 1,
      paths: {},
    };

    const entry: AdminNavigationEntry = {
      id: 'e-1',
      parentId: null,
      sortOrder: 0,
      depth: 0,
      labels: managedPage.labels,
      target: { type: 'managed', value: 'p-1' },
      visible: true,
      newTab: false,
    };

    const model = pagesModel(entry, managedPage);

    // Stored slugs for disabled pl and es must be preserved
    expect(model.slugs.pl).toEqual({ slug: 'wpisy-blogowe', automatic: false });
    expect(model.slugs.es).toEqual({ slug: 'articulos-blog', automatic: false });
    expect(model.slugs.de).toEqual({ slug: 'blog', automatic: false });
    expect(model.slugs.en).toEqual({ slug: 'blog', automatic: false });
    // Active supported locales without stored slugs default to automatic
    expect(model.slugs.fr).toEqual({ slug: '', automatic: true });
  });

  it('preserves group address slugs for disabled languages', () => {
    defineLocales({ locales: ['de', 'en', 'fr', 'nl', 'it'], defaultLocale: 'de' });

    const groupEntry: AdminNavigationEntry = {
      id: 'g-1',
      parentId: null,
      sortOrder: 0,
      depth: 0,
      labels: { en: 'Topic', de: 'Thema', pl: 'Temat', es: 'Tema' },
      target: { type: 'group', value: '' },
      visible: true,
      newTab: false,
      address: {
        enabled: true,
        mode: 'redirect_first_child',
        depth: 'first_level',
        slugs: {
          en: { slug: 'topic', automatic: false },
          de: { slug: 'thema', automatic: false },
          pl: { slug: 'temat', automatic: false },
          es: { slug: 'tema', automatic: false },
        },
      },
    };

    const model = pagesModel(groupEntry);
    expect(model.slugs.pl).toEqual({ slug: 'temat', automatic: false });
    expect(model.slugs.es).toEqual({ slug: 'tema', automatic: false });

    // When building groupAddress for all labels
    const addr = groupAddress(model, ['en', 'de', 'pl', 'es']);
    expect(addr.slugs).toEqual({
      en: { slug: 'topic', automatic: false },
      de: { slug: 'thema', automatic: false },
      pl: { slug: 'temat', automatic: false },
      es: { slug: 'tema', automatic: false },
    });
  });
});
