import { type AdminBlogTerm } from '@basic/contexts/blog/api';
import { type Locale } from '@basic/i18n';

import { taxonomyName } from './taxonomy-data';

/** The most tags one content item carries, with the ones created by the same save. */
export const TAG_LIMIT = 100;
export const TAG_NAME_LIMIT = 100;
const NAME = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._&+#/'-]*$/u;

export interface TagSuggestion {
  readonly id: string;
  readonly name: string;
  readonly postCount: number;
  readonly matched: string;
  readonly similar: boolean;
}

/** A typed name as the server stores it: edges trimmed, runs of spaces folded. */
export function normalTagName(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

/** Same name ignoring case: the key that decides whether a typed tag exists already. */
export function tagKey(value: string, locale: Locale): string {
  return normalTagName(value).toLocaleLowerCase(locale);
}

/** The error key of a typed name, or null when it may become a tag. */
export function tagNameError(value: string): 'length' | 'characters' | null {
  const name = normalTagName(value);
  if ([...name].length > TAG_NAME_LIMIT) return 'length';
  return NAME.test(name) ? null : 'characters';
}

export function tagSearch(value: string, locale: Locale): string {
  return tagKey(value, locale).normalize('NFD').replace(/\p{M}/gu, '');
}

export function similarTagKey(value: string, locale: Locale): string {
  return tagSearch(value, locale).replace(/[^\p{L}\p{N}]/gu, '');
}

/** Search every translation, ranked by similarity, match position, usage and display name. */
export function tagSuggestions(
  terms: readonly AdminBlogTerm[],
  chosen: ReadonlySet<string>,
  query: string,
  locale: Locale,
  max = 8,
): TagSuggestion[] {
  const needle = tagSearch(query, locale);
  const rank = (name: string): number => {
    const value = tagSearch(name, locale);
    return value === needle
      ? 0
      : value.startsWith(needle)
        ? 1
        : value.split(/[^\p{L}\p{N}]+/u).some(word => word.startsWith(needle))
          ? 2
          : value.includes(needle)
            ? 3
            : 4;
  };
  const rows = terms
    .filter(term => term.trashed !== true && !chosen.has(term.id))
    .map(term => {
      const names = term.translations.map(row => row.name).filter(Boolean);
      const matched = [...names].sort((a, b) => rank(a) - rank(b))[0] ?? '';
      const similar =
        needle !== '' &&
        names.some(
          name =>
            similarTagKey(name, locale) === similarTagKey(query, locale) &&
            tagKey(name, locale) !== tagKey(query, locale),
        );
      return {
        id: term.id,
        name: taxonomyName(term, locale),
        postCount: term.postCount,
        matched: matched === taxonomyName(term, locale) ? '' : matched,
        similar,
        rank: similar ? -1 : rank(matched),
      };
    })
    .filter(row => row.name !== '' && (needle === '' || row.rank < 4));
  const used = needle === '' && terms.some(term => term.postCount > 0);
  return rows
    .filter(row => !used || row.postCount > 0)
    .sort(
      (a, b) =>
        (needle === '' ? 0 : a.rank - b.rank) ||
        b.postCount - a.postCount ||
        a.name.localeCompare(b.name, locale),
    )
    .slice(0, max);
}
