import { type MediaAsset } from '@basic/contexts/media';
import { type Locale } from '@basic/i18n';

export type ReferenceState = 'releasable' | 'alt_missing' | 'not_ready' | 'failed' | 'missing';
export interface ReleaseMedia {
  readonly id: string;
  readonly version: number;
  /**
   * The public name the publish dialog showed for an image that has none (issue 2596). The server derives no name: an
   * image released without it is public under its plain address. A schedule keeps the name until it runs.
   */
  readonly name?: string;
}
export interface PublicationReference {
  readonly id: string;
  readonly version: number | null;
  readonly state: ReferenceState;
  readonly usedIn: readonly {
    readonly place: 'teaser' | 'text' | 'block';
    readonly locale?: Locale;
  }[];
  readonly asset: MediaAsset | null;
}
export interface PublicationCheck {
  readonly references: readonly PublicationReference[];
  readonly releasableBy: readonly string[];
  readonly limit: number;
  readonly truncated: boolean;
  /** Present only for the v4 page publication contract. */
  readonly sharedContents?: readonly SharedPublicationContent[];
  readonly blocked?: readonly PublicationBlocker[];
  readonly checkRevisions?: Readonly<Partial<Record<Locale, string>>>;
  readonly pageVersion?: number;
  readonly contentVersions?: readonly { readonly contentId: string; readonly version: number }[];
}

export interface PublicationBlocker {
  readonly code: 'needs_content';
}

export interface SharedPublicationContent {
  readonly contentId: string;
  readonly name: string;
  readonly pages: readonly {
    readonly pageId: string;
    readonly title: string;
    readonly path: string;
    readonly publishedLanguages: readonly Locale[];
  }[];
}
