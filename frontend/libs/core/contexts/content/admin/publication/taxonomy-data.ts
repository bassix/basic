import {
  type AdminBlogTerm,
  type BlogTaxonomyKind,
  type BlogTermChange,
} from '@basic/contexts/blog/api';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';

export interface TaxonomyFields {
  readonly name: string;
  readonly slug: string;
}

export interface TaxonomyModel {
  readonly parentId: string;
  readonly translations: Readonly<Record<Locale, TaxonomyFields>>;
}

export interface TaxonomyRow {
  readonly term: AdminBlogTerm;
  readonly children: readonly TaxonomyRow[];
}

export function taxonomyModel(term: AdminBlogTerm | null): TaxonomyModel {
  return {
    parentId: term?.parentId ?? '',
    translations: Object.fromEntries(
      SUPPORTED_LOCALES.map(locale => {
        const row = term?.translations.find(item => item.locale === locale);
        return [locale, { name: row?.name ?? '', slug: row?.slug ?? '' }];
      }),
    ) as Record<Locale, TaxonomyFields>,
  };
}

export function taxonomyChange(model: TaxonomyModel, kind: BlogTaxonomyKind): BlogTermChange {
  return {
    ...(kind === 'categories' ? { parentId: model.parentId || null } : {}),
    translations: SUPPORTED_LOCALES.flatMap(locale => {
      const row = model.translations[locale];
      return row.name === '' && row.slug === ''
        ? []
        : [{ locale, name: row.name.trim(), slug: row.slug.trim() }];
    }),
  };
}

export function invalidTaxonomyLocale(
  model: TaxonomyModel,
  kind: BlogTaxonomyKind = 'categories',
): Locale | null {
  for (const locale of SUPPORTED_LOCALES) {
    const row = model.translations[locale];
    if (row.name === '' && row.slug === '') continue;
    if (
      row.name.trim() === '' ||
      [...row.name.trim()].length > 100 ||
      row.slug.length > 160 ||
      (!(kind === 'tags' && row.slug === '') && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.slug))
    )
      return locale;
  }
  return null;
}

/** Display labels never substitute a translated URL: missing-ancestor warnings remain visible. */
export function taxonomyName(term: AdminBlogTerm, locale: Locale): string {
  return (
    term.translations.find(row => row.locale === locale)?.name ?? term.translations[0]?.name ?? ''
  );
}

/** Parent choices retain context when children in different branches share a name. */
export function taxonomyPathName(
  term: AdminBlogTerm,
  terms: readonly AdminBlogTerm[],
  locale: Locale,
): string {
  const byId = new Map(terms.map(item => [item.id, item]));
  const visited = new Set<string>();
  const names: string[] = [];
  let current: AdminBlogTerm | undefined = term;
  while (current !== undefined && !visited.has(current.id)) {
    visited.add(current.id);
    names.unshift(taxonomyName(current, locale));
    current = current.parentId === null ? undefined : byId.get(current.parentId);
  }
  return names.join(' / ');
}

/** Keep ancestors in search results so an identically named child retains its context. */
export function taxonomyTree(
  terms: readonly AdminBlogTerm[],
  query: string,
  locale: Locale,
): TaxonomyRow[] {
  const byId = new Map(terms.map(term => [term.id, term]));
  const included = new Set<string>();
  const search = query.trim().toLocaleLowerCase(locale);
  for (const term of terms) {
    if (
      search !== '' &&
      !term.translations.some(row =>
        `${row.name} ${row.slug}`.toLocaleLowerCase(locale).includes(search),
      )
    )
      continue;
    let current: AdminBlogTerm | undefined = term;
    const chain = new Set<string>();
    while (current !== undefined && !chain.has(current.id)) {
      chain.add(current.id);
      included.add(current.id);
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
  }
  const siblings = new Map<string | null, AdminBlogTerm[]>();
  for (const term of terms) {
    if (!included.has(term.id)) continue;
    const parent = term.parentId !== null && byId.has(term.parentId) ? term.parentId : null;
    const level = siblings.get(parent) ?? [];
    level.push(term);
    siblings.set(parent, level);
  }
  for (const level of siblings.values())
    level.sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
  const visited = new Set<string>();
  const visit = (term: AdminBlogTerm): TaxonomyRow | null => {
    if (visited.has(term.id)) return null;
    visited.add(term.id);
    return {
      term,
      children: (siblings.get(term.id) ?? []).flatMap(child => {
        const row = visit(child);
        return row === null ? [] : [row];
      }),
    };
  };
  const roots = (siblings.get(null) ?? []).flatMap(term => {
    const row = visit(term);
    return row === null ? [] : [row];
  });
  // An invalid response must not hide a term or recurse forever; the server remains the tree authority.
  for (const term of terms) {
    if (!included.has(term.id) || visited.has(term.id)) continue;
    const row = visit(term);
    if (row !== null) roots.push(row);
  }
  return roots;
}

/** Excludes the node and its whole subtree from parent and children-destination choices. */
export function taxonomyDestinations(
  terms: readonly AdminBlogTerm[],
  excludedId: string | null,
): AdminBlogTerm[] {
  if (excludedId === null) return [...terms];
  const excluded = new Set([excludedId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const term of terms) {
      if (term.parentId !== null && excluded.has(term.parentId) && !excluded.has(term.id)) {
        excluded.add(term.id);
        changed = true;
      }
    }
  }
  return terms.filter(term => !excluded.has(term.id));
}

export function taxonomySiblingOrder(
  terms: readonly AdminBlogTerm[],
  id: string,
  direction: -1 | 1,
): readonly string[] | null {
  const term = terms.find(item => item.id === id);
  if (term === undefined) return null;
  const siblings = terms
    .filter(item => item.parentId === term.parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
  const index = siblings.findIndex(item => item.id === id);
  const other = siblings[index + direction];
  if (other === undefined) return null;
  const ids = siblings.map(item => item.id);
  ids[index] = other.id;
  ids[index + direction] = id;
  return ids;
}
