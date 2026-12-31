import { type AdminNavigationEntry, type NavigationChange } from '@basic/api';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';

export interface NavigationModel {
  readonly labels: Readonly<Record<Locale, string>>;
  readonly parentId: string;
  readonly type: string;
  readonly value: string;
  readonly visible: boolean;
  readonly newTab: boolean;
}
export interface NavigationRow {
  readonly entry: AdminNavigationEntry;
  readonly children: readonly NavigationRow[];
}
/** Keep live entries and their ancestors without changing the full tree's sibling positions. */
export function navigationWorkingEntries(
  entries: readonly AdminNavigationEntry[],
): readonly AdminNavigationEntry[] {
  const included = new Set<string>();
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  for (const entry of entries) {
    if (entry.contentTrashed === true) continue;
    let current: AdminNavigationEntry | undefined = entry;
    while (current !== undefined && !included.has(current.id)) {
      included.add(current.id);
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
  }
  return entries.filter(entry => included.has(entry.id));
}
export function navigationModel(entry: AdminNavigationEntry | null): NavigationModel {
  const labels: Record<string, string> = {};
  if (entry?.labels) {
    for (const [locale, label] of Object.entries(entry.labels)) {
      if (typeof label === 'string') {
        labels[locale] = label;
      }
    }
  }
  for (const locale of SUPPORTED_LOCALES) {
    labels[locale] ??= '';
  }
  return {
    labels: labels as Record<Locale, string>,
    parentId: entry?.parentId ?? '',
    type: entry?.target.type ?? 'page',
    value: entry?.target.value ?? '',
    visible: entry?.visible ?? true,
    newTab: entry?.newTab ?? false,
  };
}
export function navigationChange(model: NavigationModel, revision: number): NavigationChange {
  return {
    labels: Object.fromEntries(
      Object.entries(model.labels)
        .filter(([, value]) => value.trim() !== '')
        .map(([locale, value]) => [locale, value.trim()]),
    ),
    revision,
    parentId: model.parentId || null,
    target: {
      type: model.type === 'category' ? 'category' : model.type === 'link' ? 'link' : 'page',
      value: model.value.trim(),
    },
    visible: model.visible,
    newTab: model.type === 'link' && /^https:\/\//i.test(model.value) && model.newTab,
  };
}
export function navigationName(entry: AdminNavigationEntry, locale: Locale): string {
  return entry.labels[locale] ?? Object.values(entry.labels)[0] ?? '';
}
/** The same exclusion is used by keyboard parent choices and pointer drop targets. */
export function navigationDescendants(
  entries: readonly AdminNavigationEntry[],
  id: string,
): ReadonlySet<string> {
  const ids = new Set([id]);
  for (const entry of entries)
    if (entry.parentId !== null && ids.has(entry.parentId)) ids.add(entry.id);
  return ids;
}
export function navigationTree(
  entries: readonly AdminNavigationEntry[],
  query: string,
  additionalText: (entry: AdminNavigationEntry) => string = () => '',
): NavigationRow[] {
  const included = new Set<string>();
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const search = query.trim().toLocaleLowerCase();
  for (const entry of entries) {
    if (
      search !== '' &&
      !`${Object.values(entry.labels).join(' ')} ${entry.target.value} ${additionalText(entry)}`
        .toLocaleLowerCase()
        .includes(search)
    )
      continue;
    let current: AdminNavigationEntry | undefined = entry;
    while (current !== undefined && !included.has(current.id)) {
      included.add(current.id);
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
  }
  const children = new Map<string | null, AdminNavigationEntry[]>();
  for (const entry of entries)
    if (included.has(entry.id))
      children.set(entry.parentId, [...(children.get(entry.parentId) ?? []), entry]);
  const walk = (parent: string | null): NavigationRow[] =>
    (children.get(parent) ?? [])
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(entry => ({ entry, children: walk(entry.id) }));
  return walk(null);
}

export interface NavigationDrop {
  readonly anchorId: string;
  readonly zone: 'before' | 'inside' | 'after';
  readonly parentId: string | null;
  readonly beforeId: string | null;
}

/** Pointer and keyboard moves share the same versioned API; never offer a node its own subtree. */
export function navigationDrop(
  entries: readonly AdminNavigationEntry[],
  sourceId: string,
  anchorId: string,
  zone: NavigationDrop['zone'],
): NavigationDrop | null {
  const anchor = entries.find(entry => entry.id === anchorId);
  const excluded = navigationDescendants(entries, sourceId);
  if (anchor === undefined || excluded.has(anchorId)) return null;
  const parentId = zone === 'inside' ? anchorId : anchor.parentId;
  if (parentId !== null && excluded.has(parentId)) return null;
  const siblings = entries.filter(entry => entry.parentId === parentId && entry.id !== sourceId);
  const beforeId =
    zone === 'inside'
      ? null
      : zone === 'before'
        ? anchorId
        : (siblings[siblings.findIndex(entry => entry.id === anchorId) + 1]?.id ?? null);
  return { anchorId, zone, parentId, beforeId };
}
