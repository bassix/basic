import { type MediaUsage } from './admin/media';

export interface MediaDuplicate {
  readonly id: string;
  readonly filename: string;
  readonly version: number;
  readonly canReplace: boolean;
  readonly trashed?: boolean;
}

export interface MediaConflict {
  readonly duplicate?: MediaDuplicate;
  readonly currentVersion?: number;
  readonly revision?: string;
  readonly usageRevision?: string;
  readonly contentRevision?: string;
  readonly items?: readonly MediaUsage[];
  readonly assets?: readonly {
    readonly id: string;
    readonly items: readonly MediaUsage[];
    readonly revision: string;
  }[];
  readonly assetCount?: number;
  readonly childFolders?: readonly { readonly id: string; readonly name: string }[];
  readonly collisionRenames?: readonly {
    readonly id: string;
    readonly name: string;
    readonly newName: string;
  }[];
}
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}
function bounded(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 500 &&
    !Array.from(value).some(
      character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  );
}
function id(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
}
function revision(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}
function list<T>(value: unknown, parse: (row: Record<string, unknown>) => T | undefined): T[] {
  if (!Array.isArray(value) || value.length > 1000) return [];
  return value.flatMap(row => {
    const parsed = parse(record(row));
    return parsed === undefined ? [] : [parsed];
  });
}
function usages(value: unknown): MediaUsage[] {
  return list(value, row => {
    if (!bounded(row['label'])) return undefined;
    const type = row['type'];
    const href = row['href'];
    if (type === 'site_settings' && row['id'] === '1' && href === '/admin/settings/identity')
      return { type, id: row['id'], label: row['label'], href };
    if (!id(row['id'])) return undefined;
    const linked =
      (type === 'blog_post' &&
        (href === `/admin/content/${row['id']}` || href === `/admin/blog/${row['id']}`)) ||
      (type === 'page' &&
        (href === '/admin/pages' ||
          href === `/admin/content/pages/${row['id']}` ||
          href === `/admin/editorial/pages/${row['id']}`));
    const unlinked = type === 'content' && (href === null || href === undefined);
    if (unlinked) return { type: 'content', id: row['id'], label: row['label'], href: null };
    if (linked && typeof type === 'string' && typeof href === 'string')
      return { type, id: row['id'], label: row['label'], href };
    return undefined;
  });
}
/** Conflict fields are data, never arbitrary diagnostics or executable links. */
export function mediaConflict(body: unknown): MediaConflict {
  const row = record(body);
  const version = row['currentVersion'];
  const duplicate = record(row['duplicate']);
  const filename = duplicate['filename'];
  const count = row['assetCount'];
  return {
    duplicate:
      id(duplicate['id']) &&
      (bounded(filename) || filename === null) &&
      typeof duplicate['version'] === 'number' &&
      Number.isSafeInteger(duplicate['version']) &&
      duplicate['version'] > 0 &&
      typeof duplicate['canReplace'] === 'boolean' &&
      (duplicate['trashed'] === undefined || typeof duplicate['trashed'] === 'boolean')
        ? {
            id: duplicate['id'],
            filename: filename ?? '',
            version: duplicate['version'],
            canReplace: duplicate['canReplace'] && duplicate['trashed'] !== true,
            trashed: duplicate['trashed'] === true,
          }
        : undefined,
    currentVersion:
      typeof version === 'number' && Number.isSafeInteger(version) && version > 0
        ? version
        : undefined,
    revision: revision(row['revision']),
    usageRevision: revision(row['usageRevision']),
    contentRevision: revision(row['contentRevision']),
    items: usages(row['items']),
    assets: list(row['assets'], asset => {
      const rev = revision(asset['revision']);
      return id(asset['id']) && rev !== undefined
        ? { id: asset['id'], items: usages(asset['items']), revision: rev }
        : undefined;
    }),
    assetCount:
      typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined,
    childFolders: list(row['childFolders'], child =>
      id(child['id']) && bounded(child['name'])
        ? { id: child['id'], name: child['name'] }
        : undefined,
    ),
    collisionRenames: list(row['collisionRenames'], child =>
      id(child['id']) && bounded(child['name']) && bounded(child['newName'])
        ? { id: child['id'], name: child['name'], newName: child['newName'] }
        : undefined,
    ),
  };
}
