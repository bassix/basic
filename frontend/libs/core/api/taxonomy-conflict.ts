import { isLocale, type Locale } from '@basic/i18n';

export interface BlogSlugChange {
  readonly id: string;
  readonly locale: Locale;
  readonly slug: string;
  readonly newSlug: string;
}

export interface TaxonomyConflict {
  readonly slugChanges: readonly BlogSlugChange[];
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function slug(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= 160 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  );
}

/** Retain only a complete, bounded proposal. Diagnostics, names and arbitrary links never enter Error. */
export function taxonomyConflict(body: unknown): TaxonomyConflict | undefined {
  const changes = record(body)?.['slugChanges'];
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > 10000) return undefined;
  const result: BlogSlugChange[] = [];
  for (const candidate of changes) {
    const row = record(candidate);
    if (row === null) return undefined;
    const id = row['id'];
    const locale = row['locale'];
    const previous = row['slug'];
    const next = row['newSlug'];
    if (
      typeof id !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
      !isLocale(locale) ||
      !slug(previous) ||
      !slug(next)
    )
      return undefined;
    result.push({ id, locale, slug: previous, newSlug: next });
  }
  return { slugChanges: result };
}
