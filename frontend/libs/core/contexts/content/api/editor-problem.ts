import { isLocale, type Locale } from '@basic/i18n';

export interface EditorConflict {
  readonly scope: 'page' | 'content';
  readonly contentId?: string;
  readonly currentVersion: number;
}

export interface EditorProblem {
  readonly conflicts: readonly EditorConflict[];
  readonly paths?: readonly EditorPathChange[];
  readonly collision?: {
    readonly locale: Locale;
    readonly path: string;
    readonly pageId: string;
    readonly title: string;
  };
}

export interface EditorPathChange {
  readonly locale: Locale;
  readonly from: string;
  readonly to: string | null;
}

const ID = /^[0-9a-f-]{36}$/;

/** Only the editor's finite conflict contract survives; never retain an arbitrary problem body. */
export function editorProblem(body: unknown): EditorProblem | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const row = body as Record<string, unknown>;
  if (row['code'] === 'paths_change' && Array.isArray(row['paths'])) {
    if (row['paths'].length === 0 || row['paths'].length > 100_000) return undefined;
    const paths: EditorPathChange[] = [];
    for (const value of row['paths']) {
      if (typeof value !== 'object' || value === null) return undefined;
      const path = value as Record<string, unknown>;
      const locale = path['locale'];
      const from = path['from'];
      const to = path['to'];
      if (
        typeof locale !== 'string' ||
        !isLocale(locale) ||
        typeof from !== 'string' ||
        from.length > 16384 ||
        (to !== null && (typeof to !== 'string' || to.length > 16384))
      )
        return undefined;
      paths.push({ locale, from, to });
    }
    return { conflicts: [], paths };
  }
  if (row['code'] === 'version_conflict' && Array.isArray(row['conflicts'])) {
    const conflicts = row['conflicts'].slice(0, 21).flatMap((value: unknown): EditorConflict[] => {
      if (typeof value !== 'object' || value === null) return [];
      const conflict = value as Record<string, unknown>;
      const version = conflict['currentVersion'];
      const id = conflict['contentId'];
      if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return [];
      if (conflict['scope'] === 'page') return [{ scope: 'page', currentVersion: version }];
      return conflict['scope'] === 'content' && typeof id === 'string' && ID.test(id)
        ? [{ scope: 'content', contentId: id, currentVersion: version }]
        : [];
    });
    return { conflicts };
  }
  const locale = row['locale'];
  const path = row['path'];
  const pageId = row['pageId'];
  const title = row['pageTitle'];
  if (
    row['code'] === 'route_collision' &&
    typeof locale === 'string' &&
    isLocale(locale) &&
    typeof path === 'string' &&
    path.length <= 16384 &&
    typeof pageId === 'string' &&
    ID.test(pageId) &&
    typeof title === 'string' &&
    title.length <= 200
  ) {
    return { conflicts: [], collision: { locale, path, pageId, title } };
  }
  return undefined;
}
