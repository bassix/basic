import { type AdminBlogTerm } from '@basic/contexts/blog/api';
import { SUPPORTED_LOCALES } from '@basic/i18n';

import {
  invalidTaxonomyLocale,
  taxonomyChange,
  taxonomyDestinations,
  taxonomyModel,
  taxonomyName,
  taxonomyPathName,
  taxonomySiblingOrder,
  taxonomyTree,
} from './taxonomy-data';

function term(id: string, parentId: string | null = null, sortOrder = 0): AdminBlogTerm {
  return {
    id,
    kind: 'category',
    parentId,
    sortOrder,
    depth: parentId === null ? 0 : 1,
    translations: [{ locale: 'en', name: id, slug: id }],
    postCount: 0,
    childCount: 0,
    paths: { en: id },
    missingAncestors: {},
  };
}

describe('taxonomy editing and tree navigation', () => {
  it('allows the server to derive an empty tag slug while categories still require one', () => {
    const model = taxonomyModel(null);
    const draft = {
      ...model,
      translations: { ...model.translations, en: { name: 'Café', slug: '' } },
    };
    expect(invalidTaxonomyLocale(draft, 'tags')).toBe(null);
    expect(invalidTaxonomyLocale(draft, 'categories')).toBe('en');
    expect(taxonomyChange(draft, 'tags').translations).toEqual([
      { locale: 'en', name: 'Café', slug: '' },
    ]);
  });
  it('opens a new term with an empty draft for every configured language', () => {
    const model = taxonomyModel(null);
    expect(model.parentId).toBe('');
    expect(Object.keys(model.translations)).toEqual(SUPPORTED_LOCALES);
    for (const locale of SUPPORTED_LOCALES) {
      expect(model.translations[locale]).toEqual({ name: '', slug: '' });
    }
  });
  it('copies a partially translated term into independent drafts', () => {
    const firstLocale = SUPPORTED_LOCALES[0];
    if (firstLocale === undefined) throw new Error('The site must offer at least one language.');
    const source: AdminBlogTerm = {
      ...term('partly', 'parent'),
      translations: [{ locale: firstLocale, name: 'Original name', slug: 'original-name' }],
    };
    const before = JSON.stringify(source);
    const first = taxonomyModel(source);
    const second = taxonomyModel(source);
    expect(first.parentId).toBe('parent');
    expect(second.parentId).toBe('parent');
    for (const locale of SUPPORTED_LOCALES) {
      const expected =
        locale === firstLocale
          ? { name: 'Original name', slug: 'original-name' }
          : { name: '', slug: '' };
      expect(first.translations[locale]).toEqual(expected);
      expect(second.translations[locale]).toEqual(expected);
      expect(first.translations[locale]).not.toBe(second.translations[locale]);
    }
    expect(first.translations[firstLocale]).not.toBe(source.translations[0]);
    expect(JSON.stringify(source)).toBe(before);
  });
  it('distinguishes equally named children in different parent choices', () => {
    const first = term('studio');
    const second = term('garden');
    const a = term('workshops', first.id);
    const b = { ...term('another-workshop', second.id), translations: a.translations };
    const rows = [first, second, a, b];
    expect(taxonomyPathName(a, rows, 'en')).toBe('studio / workshops');
    expect(taxonomyPathName(b, rows, 'en')).toBe('garden / workshops');
  });
  it.each([
    { reason: 'the parent is missing', target: term('a', 'missing'), others: [], expected: 'a' },
    {
      reason: 'the ancestors form a cycle',
      target: term('a', 'b'),
      others: [term('b', 'a')],
      expected: 'b / a',
    },
  ])('keeps the ancestor label finite when $reason', row => {
    const rows = [row.target, ...row.others];
    const supplied = JSON.stringify(rows);
    expect(taxonomyPathName(row.target, rows, 'en')).toBe(row.expected);
    expect(JSON.stringify(rows)).toBe(supplied);
  });
  it('preserves other translations and sends an explicit root only for categories', () => {
    const model = taxonomyModel({
      ...term('studio'),
      translations: [
        { locale: 'en', name: 'Studio', slug: 'studio' },
        { locale: 'fr', name: 'Atelier', slug: 'atelier' },
      ],
    });
    const changed = {
      ...model,
      translations: { ...model.translations, en: { name: ' Workshop ', slug: 'workshop' } },
    };
    expect(taxonomyChange(changed, 'categories')).toEqual({
      parentId: null,
      translations: [
        { locale: 'en', name: 'Workshop', slug: 'workshop' },
        { locale: 'fr', name: 'Atelier', slug: 'atelier' },
      ],
    });
    expect(taxonomyChange(changed, 'tags')).not.toHaveProperty('parentId');
    expect(invalidTaxonomyLocale(changed)).toBe(null);
  });

  it.each([
    { name: 'Name', slug: '', reason: 'partial translation' },
    { name: ' ', slug: 'name', reason: 'blank name' },
    { name: 'x'.repeat(101), slug: 'name', reason: 'long name' },
    { name: 'Name', slug: 'Upper Case', reason: 'invalid slug' },
    { name: 'Name', slug: 'x'.repeat(161), reason: 'long slug' },
  ])('identifies the language of a $reason without discarding the draft', row => {
    const model = taxonomyModel(null);
    const changed = {
      ...model,
      translations: { ...model.translations, de: { name: row.name, slug: row.slug } },
    };
    expect(invalidTaxonomyLocale(changed)).toBe('de');
    expect(changed.translations.de).toEqual({ name: row.name, slug: row.slug });
  });

  it('keeps matching descendants with their ancestors in stable sibling order', () => {
    const rows = [
      term('other', null, 1),
      term('child-b', 'root', 1),
      term('grandchild', 'child-a'),
      term('root'),
      term('child-a', 'root'),
    ];
    const tree = taxonomyTree(rows, 'grandchild', 'en');
    expect(tree.map(row => row.term.id)).toEqual(['root']);
    expect(tree[0]?.children[0]?.term.id).toBe('child-a');
    expect(tree[0]?.children[0]?.children[0]?.term.id).toBe('grandchild');
    const all = taxonomyTree(rows, '', 'en');
    expect(all.map(row => row.term.id)).toEqual(['root', 'other']);
    expect(all[0]?.children.map(row => row.term.id)).toEqual(['child-a', 'child-b']);
    expect(rows.map(row => row.id)).toEqual(['other', 'child-b', 'grandchild', 'root', 'child-a']);
  });

  it('uses translated search and display labels without inventing localized paths', () => {
    const atelier = {
      ...term('studio'),
      translations: [
        { locale: 'en' as const, name: 'Studio', slug: 'studio' },
        { locale: 'fr' as const, name: 'Atelier', slug: 'atelier' },
      ],
      paths: { fr: null },
      missingAncestors: { fr: ['parent'] },
    };
    expect(taxonomyTree([atelier], 'ATELIER', 'fr')[0]?.term.id).toBe('studio');
    expect(taxonomyName(atelier, 'fr')).toBe('Atelier');
    expect(taxonomyName(atelier, 'de')).toBe('Studio');
    expect(atelier.paths.fr).toBe(null);
  });

  it('excludes descendants from a move or children reassignment, regardless of input order', () => {
    const rows = [
      term('grandchild', 'child'),
      term('sibling'),
      term('child', 'root'),
      term('root'),
    ];
    expect(taxonomyDestinations(rows, 'root').map(row => row.id)).toEqual(['sibling']);
    expect(taxonomyDestinations(rows, null)).toEqual(rows);
    expect(taxonomyDestinations(rows, 'child').map(row => row.id)).toEqual(['sibling', 'root']);
  });

  it('excludes a cyclic parent chain from destinations without hanging or mutating the input', () => {
    const rows = [
      term('keep-z'),
      term('leaf', 'b'),
      term('b', 'a'),
      term('keep-a'),
      term('a', 'b'),
    ];
    Object.freeze(rows);
    const before = JSON.stringify(rows);
    expect(taxonomyDestinations(rows, 'a').map(row => row.id)).toEqual(['keep-z', 'keep-a']);
    expect(taxonomyDestinations(rows, 'b').map(row => row.id)).toEqual(['keep-z', 'keep-a']);
    expect(taxonomyDestinations(rows, 'absent').map(row => row.id)).toEqual([
      'keep-z',
      'leaf',
      'b',
      'keep-a',
      'a',
    ]);
    expect(JSON.stringify(rows)).toBe(before);
  });

  it('reorders the entire sibling list without moving children or another parent level', () => {
    const rows = [
      term('second', 'root', 1),
      term('child', 'first'),
      term('root'),
      term('first', 'root'),
    ];
    expect(taxonomySiblingOrder(rows, 'second', -1)).toEqual(['second', 'first']);
    expect(taxonomySiblingOrder(rows, 'first', 1)).toEqual(['second', 'first']);
    expect(taxonomySiblingOrder(rows, 'first', -1)).toBe(null);
    expect(taxonomySiblingOrder(rows, 'second', 1)).toBe(null);
    expect(taxonomySiblingOrder(rows, 'missing', 1)).toBe(null);
  });

  it('breaks a sibling order tie by ID without mutating the frozen input', () => {
    const rows = Object.freeze([
      term('c', 'root', 7),
      term('child', 'a', 0),
      term('foreign', 'elsewhere', 0),
      term('b', 'root', 7),
      term('a', 'root', 7),
    ]);
    expect(taxonomySiblingOrder(rows, 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(taxonomySiblingOrder(rows, 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(rows.map(row => row.id)).toEqual(['c', 'child', 'foreign', 'b', 'a']);
  });

  it('shows an orphan and a corrupt cycle once without hanging or mutating the data', () => {
    const rows = [term('orphan', 'missing'), term('a', 'b'), term('b', 'a')];
    const tree = taxonomyTree(rows, '', 'en');
    expect(tree.map(row => row.term.id)).toEqual(['orphan', 'a']);
    expect(tree[1]?.children[0]?.term.id).toBe('b');
    expect(tree[1]?.children[0]?.children).toEqual([]);
  });
});

describe('taxonomy search', () => {
  it('matches through every translation and keeps only the matching branch', () => {
    const root = term('root');
    const child: AdminBlogTerm = {
      ...term('workshop', 'root'),
      translations: [
        { locale: 'en', name: 'Visible title', slug: 'needle-only' },
        { locale: 'fr', name: 'Atelier', slug: 'atelier' },
      ],
    };
    const unrelated = term('unrelated');
    const rows = [root, child, unrelated];
    const supplied = JSON.stringify(rows);

    const bySlug = taxonomyTree(rows, '  NEEDLE-ONLY  ', 'en');
    expect(bySlug.map(row => row.term.id)).toEqual(['root']);
    expect(bySlug[0]?.children.map(row => row.term.id)).toEqual(['workshop']);

    const byFrench = taxonomyTree(rows, 'atelier', 'en');
    expect(byFrench.map(row => row.term.id)).toEqual(['root']);
    expect(byFrench[0]?.children.map(row => row.term.id)).toEqual(['workshop']);

    expect(JSON.stringify(rows)).toBe(supplied);
  });

  it('does not retain nonmatching children under a matching parent', () => {
    const root = term('root');
    const child = term('child', 'root');
    const rows = [child, root];
    const supplied = JSON.stringify(rows);

    const tree = taxonomyTree(rows, 'root', 'en');
    expect(tree.map(row => row.term.id)).toEqual(['root']);
    expect(tree[0]?.children).toEqual([]);
    expect(JSON.stringify(rows)).toBe(supplied);
  });

  it('shares one ancestor row between matching siblings and drops the nonmatching one', () => {
    const root = term('root');
    const first = term('match-a', 'root', 0);
    const second = term('match-b', 'root', 1);
    const plain = term('plain', 'root', 2);
    const rows = [second, plain, root, first];
    const supplied = JSON.stringify(rows);

    const tree = taxonomyTree(rows, 'match', 'en');
    expect(tree.map(row => row.term.id)).toEqual(['root']);
    expect(tree[0]?.children.map(row => row.term.id)).toEqual(['match-a', 'match-b']);
    expect(JSON.stringify(rows)).toBe(supplied);
  });

  it('returns an empty tree for a nonmatching query and the full tree for a blank one', () => {
    const root = term('root');
    const child = term('child', 'root');
    const rows = [root, child];
    const supplied = JSON.stringify(rows);

    expect(taxonomyTree(rows, 'nothing-here', 'en')).toEqual([]);
    const blank = taxonomyTree(rows, '   ', 'en');
    expect(blank).toEqual(taxonomyTree(rows, '', 'en'));
    expect(blank.map(row => row.term.id)).toEqual(['root']);
    expect(blank[0]?.children.map(row => row.term.id)).toEqual(['child']);
    expect(JSON.stringify(rows)).toBe(supplied);
  });
});
