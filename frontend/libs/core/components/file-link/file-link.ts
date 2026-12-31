import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MediaApi } from '@basic/api';
import { formatNumber } from '@basic/i18n';

import { injectLocale } from '../format/locale';
import { Icon } from '../icon/icon';

const UNITS = ['B', 'KB', 'MB', 'GB'] as const;

/**
 * A download link to a document of the media library by its stable key (R-35-31), for example `Download catalogue`.
 * The link text is the content of the element, else the title of the document in the current language; behind it
 * stand the type and the size (`PDF, 2.3 MB`), so nobody starts a large download blind. The file is always a
 * download (`Content-Disposition: attachment`), never rendered in the page. A key that is unknown, not declared,
 * not released or revoked renders nothing: no error, no dead link.
 *
 * ```html
 * <bx-file-link key="catalogue">Download catalogue</bx-file-link>
 * ```
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  selector: 'bx-file-link',
  styleUrl: './file-link.scss',
  templateUrl: './file-link.html',
})
export class FileLink {
  /** The key declared in `backend/config/project/media-keys.yaml` with `kind: document`. */
  public readonly key = input.required<string>();

  private readonly locale = injectLocale();
  private readonly media = inject(MediaApi);
  private readonly reference = rxResource({
    params: () => ({ key: this.key(), locale: this.locale() }),
    stream: ({ params }) => this.media.fileByKey(params.key, params.locale),
  });

  /** The released document, or none while loading, for a missing key and for an unreleased one (empty `url`). */
  protected readonly file = computed(() => {
    const ref = this.reference.hasValue() ? this.reference.value() : null;

    return ref === null || ref.url === ''
      ? null
      : { ...ref, meta: this.describe(ref.mime, ref.bytes) };
  });

  private describe(mime: string, bytes: number): string {
    const unit = Math.min(
      UNITS.length - 1,
      Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)),
    );
    const size = formatNumber(bytes / 1024 ** unit, this.locale(), {
      maximumFractionDigits: unit < 2 ? 0 : 1,
    });
    const type = (mime.split('/').at(-1) ?? '').toUpperCase();

    return `${type}, ${size} ${UNITS[unit]}`;
  }
}
