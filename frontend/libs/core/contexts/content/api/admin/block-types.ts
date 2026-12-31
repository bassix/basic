import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';

export type BlockFieldKind =
  | 'plain'
  | 'markdown'
  | 'link'
  | 'media'
  | 'document'
  | 'embed'
  | 'page'
  | 'choice'
  | 'items';

/** One typed field of a block type as the catalog declares it (R-32-03); the editor knows nothing else per type. */
export interface BlockFieldSchema {
  readonly name: string;
  readonly kind: BlockFieldKind;
  readonly translated: boolean;
  readonly required: boolean;
  /** Only HTTPS destinations when true; empty values still follow required. */
  readonly external?: boolean;
  /** A length in characters, or the number of records of an `items` field. */
  readonly max?: number;
  /** The fewest records of a non-empty `items` field (a gallery needs two). */
  readonly min?: number;
  readonly options?: readonly string[];
  readonly items?: readonly BlockFieldSchema[];
}
export interface BlockTypeSchema {
  readonly name: string;
  readonly version: number;
  /** A build-out type (`x-` prefix). */
  readonly project: boolean;
  readonly fields: readonly BlockFieldSchema[];
}
export interface BlockTypeCatalog {
  readonly types: readonly BlockTypeSchema[];
}
/** A block of a page: shared values, values per language and the languages that hide it (R-32-10, R-32-12). */
export interface PageBlock {
  /** Reserved access metadata is preserved; enforcement belongs to the access package. */
  readonly access?: 'everyone' | 'signed-in' | 'groups';
  readonly accessGroups?: readonly string[];
  readonly id?: string;
  readonly type: string;
  readonly version: number;
  readonly shared: Readonly<Record<string, unknown>>;
  readonly translations: Readonly<Partial<Record<Locale, Readonly<Record<string, unknown>>>>>;
  readonly omittedIn: readonly Locale[];
  readonly visibleFrom?: string | null;
  readonly visibleUntil?: string | null;
  /** A stored block this code cannot handle: kept untouched, never edited (R-32-05). */
  readonly unavailable?: boolean;
}

@Injectable({ providedIn: 'root' })
export class BlockTypesApi {
  private readonly api = inject(ApiClient);
  public get(): Observable<BlockTypeCatalog> {
    return this.api.get('/api/admin/block-types', {}, { cache: false });
  }
}
