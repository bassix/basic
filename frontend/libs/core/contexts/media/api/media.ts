import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { catchError, type Observable, of } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

/** One released WebP rendition of a public image. */
export interface MediaRefVariant {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
}

/** `GET /api/media/by-key/{key}` (R-35-30): the released renditions of a declared key, the alt text of the language. */
export interface MediaRef {
  readonly key: string;
  readonly variants: readonly MediaRefVariant[];
  readonly alt: string;
}

/**
 * `GET /api/media/files/by-key/{key}`: a released document (PDF) of a declared key; address, title, type and size.
 * A declared key without a released document answers an empty `url` (issue 1233).
 */
export interface MediaFileRef {
  readonly key: string;
  /** Download address (attachment); it changes with the bytes. */
  readonly url: string;
  readonly title: string;
  readonly mime: string;
  readonly bytes: number;
}

/**
 * Reads media of the library by their stable key; an unknown or failing key is `null`, never an error. A declared key
 * without a released image answers an empty `variants` list (issue 1170), which `bx-picture` renders as nothing.
 */
@Injectable({ providedIn: 'root' })
export class MediaApi {
  private readonly api = inject(ApiClient);

  public byKey(key: string, locale: Locale): Observable<MediaRef | null> {
    return this.api
      .get<MediaRef>(`/api/media/by-key/${encodeURIComponent(key)}`, { locale })
      .pipe(catchError(() => of(null)));
  }

  /** The released document of a key; an unknown or failing key is `null`, never an error; unreleased: empty `url`. */
  public fileByKey(key: string, locale: Locale): Observable<MediaFileRef | null> {
    return this.api
      .get<MediaFileRef>(`/api/media/files/by-key/${encodeURIComponent(key)}`, { locale })
      .pipe(catchError(() => of(null)));
  }
}

/**
 * Select only an existing public rendition; never turn a preview, original or external URL into metadata. A released
 * rendition carries the public name of its image before the width (issue 2596); the form without a name is the one of
 * earlier releases and of answers a browser still holds, and it redirects, so both are public renditions.
 */
export function shareImageRendition(
  image: { readonly variants: readonly MediaRefVariant[] } | null,
): MediaRefVariant | undefined {
  return image?.variants
    .filter(
      variant =>
        Number.isInteger(variant.width) &&
        Number.isInteger(variant.height) &&
        variant.width >= 1200 &&
        variant.height >= 630 &&
        variant.mime === 'image/webp' &&
        new RegExp(
          '^/media/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/v[12]-[a-f0-9]{64}/' +
            '(?:[a-z0-9][a-z0-9-]{0,79}-)?' +
            variant.width +
            '[.]webp$',
        ).test(variant.url),
    )
    .sort((a, b) => a.width - b.width)[0];
}
