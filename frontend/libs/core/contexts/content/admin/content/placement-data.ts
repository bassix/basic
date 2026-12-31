import { type AdminNavigationEntry, type StructureRoot } from '@basic/api';
import { type Locale } from '@basic/i18n';

import { pickLabel } from './content-data';

export interface PlaceOption {
  readonly value: string;
  readonly label: string;
}
/** Parent choices in tree order: the top level of the root first, then every entry indented by its depth. */
export function parentOptions(
  entries: readonly AdminNavigationEntry[],
  root: StructureRoot | undefined,
  locale: Locale,
  top: string,
): readonly PlaceOption[] {
  const byParent = new Map<string | null, AdminNavigationEntry[]>();
  for (const entry of entries)
    byParent.set(entry.parentId, [...(byParent.get(entry.parentId) ?? []), entry]);
  const rows: PlaceOption[] = [{ value: '', label: `${pickLabel(root?.labels, locale)} (${top})` }];
  const walk = (parent: string | null, depth: number): void => {
    for (const entry of (byParent.get(parent) ?? []).sort((a, b) => a.sortOrder - b.sortOrder)) {
      rows.push({
        value: entry.id,
        label: `${'– '.repeat(depth)}${pickLabel(entry.labels, locale)}`,
      });
      walk(entry.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}
/** "As last" plus "Before <sibling>" for the siblings under the chosen parent, in tree order. */
export function positionOptions(
  entries: readonly AdminNavigationEntry[],
  parentId: string,
  locale: Locale,
  last: string,
  before: string,
): readonly PlaceOption[] {
  return [
    { value: '', label: last },
    ...entries
      .filter(entry => (entry.parentId ?? '') === parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(entry => ({
        value: entry.id,
        label: `${before} ${pickLabel(entry.labels, locale)}`,
      })),
  ];
}
