import { type AdminBlogTerm } from '@basic/contexts/blog/api';

import { normalTagName, tagKey, tagNameError, tagSuggestions } from './tag-input-data';

function tag(id: string, name: string): AdminBlogTerm {
  return {
    id,
    kind: 'tag',
    parentId: null,
    sortOrder: 0,
    depth: 0,
    translations: [{ locale: 'en', name, slug: name.toLowerCase() }],
    postCount: 0,
    childCount: 0,
    paths: {},
    missingAncestors: {},
  };
}

describe('tag input data', () => {
  it('folds spaces and case so a typed name matches the stored one', () => {
    expect(normalTagName('  Angular   Signals ')).toBe('Angular Signals');
    expect(tagKey(' ANGULAR  signals', 'en')).toBe(tagKey('angular signals', 'en'));
  });

  it('accepts names with letters, numbers and the allowed marks only, up to 100 characters', () => {
    expect(tagNameError('C# & .NET 10')).toBeNull();
    expect(tagNameError('Café société')).toBeNull();
    expect(tagNameError('<script>')).toBe('characters');
    expect(tagNameError('-leading')).toBe('characters');
    expect(tagNameError('')).toBe('characters');
    expect(tagNameError('a'.repeat(100))).toBeNull();
    expect(tagNameError('a'.repeat(101))).toBe('length');
  });

  it('suggests unchosen tags with the names that start with the text first', () => {
    const terms = [
      tag('1', 'Web Angular'),
      tag('2', 'Angular'),
      tag('3', 'Symfony'),
      tag('4', 'Angular CLI'),
    ];

    expect(tagSuggestions(terms, new Set(['4']), 'ang', 'en').map(row => row.name)).toEqual([
      'Angular',
      'Web Angular',
    ]);
    expect(tagSuggestions(terms, new Set(), '', 'en', 2)).toHaveLength(2);
  });

  it('ranks by usage on focus, hides unused tags when used tags exist, and breaks ties by name', () => {
    const terms = [
      tag('a', 'Alpha'),
      { ...tag('z', 'Zebra'), postCount: 2 },
      { ...tag('b', 'Beta'), postCount: 2 },
      { ...tag('c', 'Common'), postCount: 9 },
    ];
    expect(tagSuggestions(terms, new Set(), '', 'en').map(row => row.id)).toEqual(['c', 'b', 'z']);
    expect(tagSuggestions(terms, new Set(['b', 'c', 'z']), '', 'en').map(row => row.id)).toEqual(
      [],
    );
  });

  it('filters excluded tags and ranks matches before applying the suggestion limit', () => {
    const terms = [
      { ...tag('trash', 'Angular'), trashed: true, postCount: 999 },
      { ...tag('chosen', 'Angular CLI'), postCount: 888 },
      { ...tag('blank', ''), postCount: 777 },
      { ...tag('low', 'Angular forms'), postCount: 1 },
      { ...tag('best', 'Angular core'), postCount: 2 },
    ];
    const chosen = new Set(['chosen']);
    const rows = tagSuggestions(terms, chosen, 'ang', 'en', 1);

    expect(rows.map(row => row.id)).toEqual(['best']);
    expect(rows[0]).toMatchObject({
      id: 'best',
      name: 'Angular core',
      postCount: 2,
      matched: '',
      similar: false,
    });
    expect(terms.map(row => row.id)).toEqual(['trash', 'chosen', 'blank', 'low', 'best']);
    expect(chosen).toEqual(new Set(['chosen']));
  });

  it('defaults to eight ranked suggestions and returns none when the maximum is zero', () => {
    const terms = Array.from({ length: 10 }, (_, index) => ({
      ...tag(`tag${index}`, `Topic ${index}`),
      postCount: index + 1,
    }));
    const chosen = new Set<string>();

    expect(tagSuggestions(terms, chosen, 'Topic', 'en').map(row => row.id)).toEqual([
      'tag9',
      'tag8',
      'tag7',
      'tag6',
      'tag5',
      'tag4',
      'tag3',
      'tag2',
    ]);
    expect(tagSuggestions(terms, chosen, 'Topic', 'en', 0)).toEqual([]);
    expect(terms.map(row => row.id)).toEqual([
      'tag0',
      'tag1',
      'tag2',
      'tag3',
      'tag4',
      'tag5',
      'tag6',
      'tag7',
      'tag8',
      'tag9',
    ]);
    expect(chosen).toEqual(new Set<string>());
  });

  it('searches every language without accents and ranks exact, prefix, word prefix, then contains', () => {
    const terms = [
      tag('contains', 'Decafecito'),
      tag('word', 'Good-Cafe'),
      tag('prefix', 'Cafeteria'),
      {
        ...tag('exact', 'Café'),
        translations: [
          { locale: 'de' as const, name: 'Kaffee', slug: 'kaffee' },
          { locale: 'en' as const, name: 'Café', slug: 'cafe' },
        ],
      },
    ];
    const rows = tagSuggestions(terms, new Set(), 'cafe', 'de');
    expect(rows.map(row => row.id)).toEqual(['exact', 'prefix', 'word', 'contains']);
    expect(rows[0]).toMatchObject({ name: 'Kaffee', matched: 'Café', similar: true });
  });

  it('offers punctuation-equivalent names first as similar, without confusing them with exact names', () => {
    const terms = [tag('other', 'C# guide'), { ...tag('cpp', 'C++'), postCount: 12 }];
    expect(tagSuggestions(terms, new Set(), 'C#', 'en')[0]).toMatchObject({
      id: 'cpp',
      similar: true,
      postCount: 12,
    });
    expect(tagSuggestions([tag('node', 'Node.js')], new Set(), 'Node js', 'en')[0]?.similar).toBe(
      true,
    );
    expect(
      tagSuggestions([tag('cafe', 'Café'), tag('cli', 'CLI')], new Set(), 'c', 'en').map(
        row => row.similar,
      ),
    ).toEqual([false, false]);
  });
});
