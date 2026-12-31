import { type MediaAsset, type PublicationReference, type ReferenceState } from '@basic/api';
import { isLocale } from '@basic/i18n';

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** Only the documented inventory is retained from a refused write, never arbitrary error text. */
export function publicationReferences(rows: unknown): readonly PublicationReference[] | undefined {
  if (!Array.isArray(rows) || rows.length > 200) return undefined;
  const result: PublicationReference[] = [];
  for (const value of rows as unknown[]) {
    const row = record(value);
    const { id, version, state, usedIn, asset } = row;
    if (
      typeof id !== 'string' ||
      !/^[a-f0-9-]{36}$/i.test(id) ||
      !(
        version === null ||
        (typeof version === 'number' && Number.isSafeInteger(version) && version > 0)
      ) ||
      !['releasable', 'alt_missing', 'not_ready', 'failed', 'missing'].includes(String(state)) ||
      !Array.isArray(usedIn)
    )
      return undefined;
    const uses: PublicationReference['usedIn'][number][] = [];
    for (const use of usedIn as unknown[]) {
      const { place, locale } = record(use);
      if (
        (place !== 'teaser' && place !== 'text' && place !== 'block') ||
        (locale !== undefined && !isLocale(locale))
      )
        return undefined;
      uses.push({ place, ...(locale === undefined ? {} : { locale }) });
    }
    const item = record(asset);
    // MediaItem is the same private DTO as the normal media GET. Null is significant: no media.read.
    if (
      asset !== null &&
      (item['id'] !== id ||
        item['kind'] !== 'image' ||
        !['ready', 'failed', 'processing'].includes(String(item['status'])) ||
        !Array.isArray(item['variants']) ||
        !item['title'] ||
        !item['alt'])
    )
      return undefined;
    result.push({
      id,
      version,
      state: state as ReferenceState,
      usedIn: uses,
      asset: asset as MediaAsset | null,
    });
  }
  return new Set(result.map(row => row.id)).size === result.length ? result : undefined;
}
