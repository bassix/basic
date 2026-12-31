import { type ManagedListingTag } from '@basic/api';
import { type PublicPostTag } from '@basic/contexts/blog/api';
import { type Locale } from '@basic/i18n';

/** Select the locale's cardinal form for the topics omitted from a teaser. */
export function moreTopicsLabelKey(count: number, locale: Locale): string {
  return `blog.moreTopicsLabel.${new Intl.PluralRules(locale).select(count)}`;
}

/** Keep the API's listing order, replacing the last slot when the current topic is beyond the limit. */
export function filterTopics(
  tags: readonly ManagedListingTag[],
  selected: ManagedListingTag | null,
  limit: number,
): readonly ManagedListingTag[] {
  const visible = tags.slice(0, limit);
  if (
    selected &&
    tags.some(tag => tag.id === selected.id) &&
    !visible.some(tag => tag.id === selected.id)
  ) {
    return [...visible.slice(0, limit - 1), selected];
  }
  return visible;
}

export function orderedTopics(
  tags: readonly PublicPostTag[],
  locale: Locale,
  current?: string,
): readonly PublicPostTag[] {
  return [...tags].sort(
    (a, b) =>
      Number(b.id === current) - Number(a.id === current) || a.name.localeCompare(b.name, locale),
  );
}
