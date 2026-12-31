import { computed, Injector, inject, linkedSignal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MediaAdminApi, type MediaAsset, toApiError } from '@basic/api';
import { mediaLabel } from '@basic/contexts/media';
import type { Locale } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';
import { catchError, forkJoin, map, of } from 'rxjs';

export function documentId(value: string): string | undefined {
  return /^media:([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.exec(value)?.[1]?.toLowerCase();
}

export function documentAddress(asset: MediaAsset): string | undefined {
  const id = documentId(`media:${asset.id}`);
  return id && asset.kind === 'document' && asset.status === 'ready' && !asset.trashed
    ? `media:${id}`
    : undefined;
}

interface Notice {
  name: string;
  warning: string;
  loading?: boolean;
}

function status(asset: MediaAsset, locale: Locale): Notice {
  const name = mediaLabel(asset, locale) || (asset.filename ?? '');
  const warning =
    asset.kind !== 'document'
      ? 'media.document.error.invalid'
      : asset.trashed
        ? 'media.linkTrash'
        : asset.releaseState !== 'public' || !asset.publicUrl
          ? 'media.linkUnavailable'
          : '';
  return { name, warning };
}

/** Resolve pasted and saved references too. Unrelated edits do not reload the same set of documents. */
export function documentLinks(
  values: () => readonly string[],
  allowed: () => boolean,
  locale: () => Locale,
): {
  selected(asset: MediaAsset): void;
  notice(value: string): Notice | null;
  display(value: string): string;
  refusal(value: string): string;
} {
  const injector = inject(Injector);
  const text = inject(TranslocoService);
  const ids = computed(() =>
    allowed() ? [...new Set(values().map(documentId).filter(Boolean))].sort().join(',') : '',
  );
  // The picker already re-read the chosen document. Show it immediately, even on a slow connection.
  const picked = linkedSignal((): MediaAsset | null => {
    ids();
    return null;
  });
  const references = rxResource({
    params: () => {
      const current = picked()?.id.toLowerCase();
      const remaining = ids()
        .split(',')
        .filter(id => id !== current)
        .join(',');
      return remaining === '' ? undefined : remaining;
    },
    stream: ({ params }) =>
      forkJoin(
        params.split(',').map(id =>
          injector
            .get(MediaAdminApi)
            .get(id)
            .pipe(
              map(asset => ({ id, asset, error: '' })),
              catchError((error: unknown) =>
                of({
                  id,
                  asset: null,
                  error: [401, 403].includes(toApiError(error).status)
                    ? 'media.error.forbidden'
                    : 'media.document.error.load',
                }),
              ),
            ),
        ),
      ),
  });
  return {
    selected: asset => picked.set(asset),
    display(value: string): string {
      const doc = this.notice(value.trim());
      if (!doc) return value;
      if (doc.loading) return text.translate<string>('media.document.viewer.loading');
      if (!doc.name) return text.translate<string>('media.linkUnknown');
      if (!doc.warning) return doc.name;
      const state = doc.warning === 'media.linkTrash' ? 'media.linkTrashed' : 'media.linkPrivate';
      return doc.name + ' (' + text.translate<string>(state) + ')';
    },
    refusal(value: string): string {
      const name = this.notice(value.trim())?.name;
      return name
        ? text.translate<string>('media.linkRefused', { name })
        : text.translate<string>('admin.blocks.error.document_not_public');
    },
    notice(value: string): Notice | null {
      const id = documentId(value);
      if (!id) return null;
      if (!allowed()) return { name: '', warning: 'media.error.forbidden' };
      const chosen = picked();
      if (chosen?.id.toLowerCase() === id) return status(chosen, locale());
      const row = references.hasValue()
        ? references.value().find(item => item.id === id)
        : undefined;
      if (!row) return { name: '', warning: '', loading: true };
      return row.asset ? status(row.asset, locale()) : { name: '', warning: row.error };
    },
  };
}
