import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { map, type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';

/** The legal documents the admin edits (SR-07, `LegalRevision::KINDS`), in the order the admin lists them. */
export const LEGAL_KINDS = ['imprint', 'privacy', 'terms'] as const;
export type LegalKind = (typeof LEGAL_KINDS)[number];

export function isLegalKind(value: string): value is LegalKind {
  return LEGAL_KINDS.some(kind => kind === value);
}

/**
 * One revision of `GET /api/admin/legal/revisions/{id}` (SR-07): `version` is the token for `expectedVersion`,
 * `revision` the number within kind and language. A draft is `outdated` when the live revision is not the one it was
 * based on: publishing it is refused. `body` is the Markdown source, absent (null) in lists.
 */
export interface LegalRevision {
  readonly id: string;
  readonly kind: LegalKind;
  readonly locale: Locale;
  readonly revision: number;
  readonly version: number;
  readonly state: 'draft' | 'published';
  readonly live: boolean;
  readonly outdated: boolean;
  readonly baseRevision: number;
  readonly title: string;
  readonly body: string | null;
  /** The account that wrote the revision; it may belong to a deleted account (SR-08). */
  readonly authorId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly publishedAt: string | null;
}

/** One document of `GET /api/admin/legal`: revisions without bodies and the template for an unsaved document. */
export interface LegalDocument {
  readonly kind: LegalKind;
  readonly locale: Locale;
  readonly published: LegalRevision | null;
  readonly draft: LegalRevision | null;
  readonly changedAt: string | null;
  /** Raw Markdown with unresolved placeholders; null with a revision or without a template in this language. */
  readonly template: string | null;
}

/** An approved public placeholder: `{{ key }}` in the text; contact kinds are `masked` and carry no value. */
export interface LegalPlaceholder {
  readonly key: string;
  readonly value: string | null;
  readonly masked: boolean;
}

/** `GET /api/admin/legal/revisions/{id}/preview`: the revision rendered like the public page, sanitized by the API. */
export interface LegalPreview {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly bodyHtml: string;
  readonly updatedAt: string;
  /** A comment in the text has no end, so all its comments are visible on the page. */
  readonly damagedComment: boolean;
}

/** The text of a draft as the editor sends it. */
export interface LegalText {
  readonly title: string;
  readonly body: string;
}

/**
 * The legal documents of the admin API (SR-07): reading with `legal.read`, drafts with `legal.write`, publishing with
 * `legal.publish`; the server decides. Every answer is `no-store` and nothing goes through the transfer cache. A write
 * on a stale `expectedVersion` (or, for publish, a draft whose base is no longer live) is a 409 `version_conflict`
 * `ApiError`; a body with its own `#` heading is a 422 with the violation `body`/`heading`.
 */
export abstract class LegalAdminApi {
  public abstract documents(): Observable<readonly LegalDocument[]>;
  public abstract revision(id: string): Observable<LegalRevision>;
  public abstract placeholders(locale: Locale): Observable<readonly LegalPlaceholder[]>;
  public abstract preview(id: string): Observable<LegalPreview>;
  /**
   * A new draft; with `baseRevision` (the live revision the editor started from, 0: none) the server refuses with 409
   * when another revision is live now, so the draft never replaces a publication its editor did not see.
   */
  public abstract createDraft(
    kind: LegalKind,
    locale: Locale,
    text: LegalText,
    baseRevision?: number,
  ): Observable<LegalRevision>;
  public abstract reviseDraft(
    id: string,
    expectedVersion: number,
    text: LegalText,
  ): Observable<LegalRevision>;
  public abstract publish(id: string, expectedVersion: number): Observable<LegalRevision>;
}

@Injectable()
export class HttpLegalAdminApi extends LegalAdminApi {
  private readonly api = inject(ApiClient);

  public documents(): Observable<readonly LegalDocument[]> {
    return this.api
      .get<{ items: LegalDocument[] }>('/api/admin/legal', {}, { cache: false })
      .pipe(map(page => page.items));
  }

  public revision(id: string): Observable<LegalRevision> {
    return this.api.get<LegalRevision>(
      `/api/admin/legal/revisions/${encodeURIComponent(id)}`,
      {},
      { cache: false },
    );
  }

  public placeholders(locale: Locale): Observable<readonly LegalPlaceholder[]> {
    return this.api
      .get<{ items: LegalPlaceholder[] }>(
        '/api/admin/legal/placeholders',
        { locale },
        { cache: false },
      )
      .pipe(map(list => list.items));
  }

  public preview(id: string): Observable<LegalPreview> {
    return this.api.get<LegalPreview>(
      `/api/admin/legal/revisions/${encodeURIComponent(id)}/preview`,
      {},
      { cache: false },
    );
  }

  public createDraft(
    kind: LegalKind,
    locale: Locale,
    text: LegalText,
    baseRevision?: number,
  ): Observable<LegalRevision> {
    return this.api.post<LegalRevision>(`/api/admin/legal/${kind}/${locale}/drafts`, {
      title: text.title,
      body: text.body,
      ...(baseRevision === undefined ? {} : { baseRevision }),
    });
  }

  public reviseDraft(
    id: string,
    expectedVersion: number,
    text: LegalText,
  ): Observable<LegalRevision> {
    return this.api.put<LegalRevision>(`/api/admin/legal/revisions/${encodeURIComponent(id)}`, {
      title: text.title,
      body: text.body,
      expectedVersion,
    });
  }

  public publish(id: string, expectedVersion: number): Observable<LegalRevision> {
    return this.api.post<LegalRevision>(
      `/api/admin/legal/revisions/${encodeURIComponent(id)}/publish`,
      {
        expectedVersion,
      },
    );
  }
}
