import { type PublicNavigationEntry } from '@basic/api';
import { type NavigationItem } from '@basic/components';
import { type Locale, isLocale, localizeSegments } from '@basic/i18n';

/** The key of a page address: no query, hash, slashes at the ends or language prefix (`/de/about/` is `about`). */
export function pageKey(path: string): string {
  const segments = (path.split(/[?#]/)[0] ?? '').split('/').filter(Boolean);

  if (isLocale(segments[0])) {
    segments.shift();
  }

  return segments.join('/');
}

/** Managed destinations match exactly; component sections keep their child-page context. */
export function navigationLinks(
  entries: readonly PublicNavigationEntry[],
  locale: Locale,
  defaultLocale: Locale,
  currentUrl: string,
): NavigationItem[] {
  const here = currentUrl.split(/[?#]/)[0] ?? '';
  let selected: NavigationItem | undefined;
  let length = -1;
  const walk = (rows: readonly PublicNavigationEntry[]): NavigationItem[] =>
    rows.flatMap(entry => {
      const label =
        entry.labels[locale] ?? entry.labels[defaultLocale] ?? Object.values(entry.labels)[0] ?? '';
      // a Group that uses its name in the address has a page (overview or redirect) in the languages it is named in
      const own = entry.group ? entry.paths?.[locale] : undefined;
      const group = entry.group === true && own === undefined;
      if (!entry.group && entry.paths !== null && entry.paths[locale] === undefined) return [];
      let href = own ?? entry.paths?.[locale] ?? entry.path;
      if (!group && !entry.external && entry.paths === null) {
        const url = new URL(href === '' ? '/' : href, 'https://navigation.invalid/');
        const segments = url.pathname.split('/').filter(Boolean);
        if (isLocale(segments[0])) segments.shift();
        href = `/${[locale, ...localizeSegments(segments, locale)].join('/')}${url.search}${url.hash}`;
      }
      const children = walk(entry.children);
      // a group has no page of its own: without a published child it leads nowhere, so it is not shown
      if (group && children.length === 0) return [];
      const item: NavigationItem = {
        label,
        href: group ? '' : href,
        group,
        external: entry.external,
        newTab: entry.newTab,
        linkParent: !group,
        ...(group || entry.external
          ? {}
          : { key: pageKey(entry.paths?.[defaultLocale] ?? entry.paths?.[locale] ?? entry.path) }),
        children: children.length ? children : undefined,
        current: false,
      };
      const path = href.split(/[?#]/)[0] ?? '';
      const matches =
        path === here ||
        (entry.paths === null && path !== `/${locale}` && here.startsWith(path + '/'));
      if (!group && !entry.external && matches && path.length > length) {
        selected = item;
        length = path.length;
      }
      return [item];
    });
  const items = walk(entries);
  const mark = (rows: readonly NavigationItem[]): NavigationItem[] =>
    rows.map(item => ({
      ...item,
      current: item === selected,
      children: item.children ? mark(item.children) : undefined,
    }));
  return mark(items);
}
