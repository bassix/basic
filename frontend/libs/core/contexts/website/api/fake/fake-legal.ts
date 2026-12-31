import { Injectable, inject } from '@angular/core';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  FAKE_API_MARKER,
  FAKE_API_OPTIONS,
  fakeFailure,
  fakeResponse,
} from '../../../../api/fake/fake-api';
import { FAKE_ADMIN } from '../../../accounts/api/fake/fake-auth';
import {
  LEGAL_KINDS,
  LegalAdminApi,
  type LegalDocument,
  type LegalKind,
  type LegalPlaceholder,
  type LegalPreview,
  type LegalRevision,
  type LegalText,
} from '../admin/legal';

const SLUGS: Readonly<Record<LegalKind, string>> = {
  imprint: 'legal-notice',
  privacy: 'privacy',
  terms: 'terms',
};

const PLACEHOLDERS: readonly LegalPlaceholder[] = [
  { key: 'operator.public.legalName', value: 'Example Ltd', masked: false },
  { key: 'operator.public.address', value: 'Meßweg 7, 41542 Dormagen', masked: false },
  { key: 'operator.public.email', value: null, masked: true },
  { key: 'operator.public.phone', value: null, masked: true },
];

/** The id of an account that no longer exists: the sample draft shows the "deleted user" (SR-08). */
const GONE = '00000000-0000-4000-8000-0000000000ff';

function escape(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * The fake legal documents (R-32-23): the English privacy policy is published by the administrator, the German imprint
 * has a draft by a deleted account, every other document shows the starter text. Writes check `expectedVersion` like
 * the backend and answer 409 `version_conflict`; the preview is the text in escaped paragraphs, never Markdown.
 */
@Injectable()
export class FakeLegalAdminApi extends LegalAdminApi {
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private readonly revisions = new Map<string, LegalRevision>();
  private next = 1;

  constructor() {
    super();
    const published = this.add(
      'privacy',
      'en',
      'Privacy policy',
      'We keep what you send us.',
      FAKE_ADMIN.id,
    );

    this.revisions.set(published.id, {
      ...published,
      state: 'published',
      live: true,
      publishedAt: published.createdAt,
    });
    this.add('imprint', 'de', 'Impressum', 'Angaben gemäß {{ operator.public.legalName }}.', GONE);
  }

  public documents(): Observable<readonly LegalDocument[]> {
    const all = [...this.revisions.values()];
    const documents = LEGAL_KINDS.flatMap(kind =>
      SUPPORTED_LOCALES.map((locale): LegalDocument => {
        const own = all.filter(item => item.kind === kind && item.locale === locale);
        const published = own.find(item => item.live) ?? null;
        const draft = own.filter(item => item.state === 'draft').at(-1) ?? null;
        const changes = [published?.updatedAt, draft?.updatedAt]
          .filter(at => at !== undefined)
          .sort();

        return {
          kind,
          locale,
          published: this.listed(published),
          draft: this.listed(draft),
          changedAt: changes.at(-1) ?? null,
          template: null,
        };
      }),
    );

    return fakeResponse(documents, this.options);
  }

  public revision(id: string): Observable<LegalRevision> {
    const found = this.revisions.get(id);

    return found === undefined
      ? fakeFailure(new ApiError(404), this.options)
      : fakeResponse(this.shown(found), this.options);
  }

  public placeholders(): Observable<readonly LegalPlaceholder[]> {
    return fakeResponse(PLACEHOLDERS, this.options);
  }

  public preview(id: string): Observable<LegalPreview> {
    const found = this.revisions.get(id);

    if (found === undefined) {
      return fakeFailure(new ApiError(404), this.options);
    }

    const bodyHtml = (found.body ?? '')
      .split(/\n{2,}/)
      .map(paragraph => `<p>${escape(paragraph)}</p>`)
      .join('');

    return fakeResponse(
      {
        id,
        slug: SLUGS[found.kind],
        title: found.title,
        bodyHtml,
        updatedAt: found.updatedAt,
        // no end, or another comment opens before it
        damagedComment: /<!--(?!-?>)(?:(?!-->)[^])*?(?:<!--|$)/.test(found.body ?? ''),
      },
      this.options,
    );
  }

  public createDraft(
    kind: LegalKind,
    locale: Locale,
    text: LegalText,
    baseRevision?: number,
  ): Observable<LegalRevision> {
    const live = [...this.revisions.values()].find(
      item => item.kind === kind && item.locale === locale && item.live,
    );

    if (baseRevision !== undefined && baseRevision !== (live?.revision ?? 0)) {
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    }

    return fakeResponse(
      this.shown(this.add(kind, locale, text.title, text.body, FAKE_ADMIN.id)),
      this.options,
    );
  }

  public reviseDraft(
    id: string,
    expectedVersion: number,
    text: LegalText,
  ): Observable<LegalRevision> {
    const found = this.revisions.get(id);

    if (found === undefined) {
      return fakeFailure(new ApiError(404), this.options);
    }
    if (found.state !== 'draft' || found.version !== expectedVersion) {
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    }

    const revised = {
      ...found,
      ...text,
      version: found.version + 1,
      updatedAt: new Date().toISOString(),
    };

    this.revisions.set(id, revised);

    return fakeResponse(this.shown(revised), this.options);
  }

  public publish(id: string, expectedVersion: number): Observable<LegalRevision> {
    const found = this.revisions.get(id);

    if (found === undefined) {
      return fakeFailure(new ApiError(404), this.options);
    }
    if (
      found.state !== 'draft' ||
      found.version !== expectedVersion ||
      this.shown(found).outdated
    ) {
      return fakeFailure(new ApiError(409, { code: 'version_conflict' }), this.options);
    }

    for (const item of this.revisions.values()) {
      if (item.kind === found.kind && item.locale === found.locale && item.live) {
        this.revisions.set(item.id, { ...item, live: false });
      }
    }
    const now = new Date().toISOString();
    const published: LegalRevision = {
      ...found,
      state: 'published',
      live: true,
      version: found.version + 1,
      updatedAt: now,
      publishedAt: now,
    };

    this.revisions.set(id, published);

    return fakeResponse(this.shown(published), this.options);
  }

  private add(
    kind: LegalKind,
    locale: Locale,
    title: string,
    body: string,
    authorId: string,
  ): LegalRevision {
    const own = [...this.revisions.values()].filter(
      item => item.kind === kind && item.locale === locale,
    );
    const now = new Date().toISOString();
    const revision: LegalRevision = {
      id: `fake-legal-${String(this.next++)}`,
      kind,
      locale,
      revision: own.length + 1,
      version: 1,
      state: 'draft',
      live: false,
      outdated: false,
      baseRevision: own.find(item => item.live)?.revision ?? 0,
      title,
      body,
      authorId,
      createdAt: now,
      updatedAt: now,
      publishedAt: null,
    };

    this.revisions.set(revision.id, revision);

    return revision;
  }

  /** With `outdated` judged now, as the backend does on every read. */
  private shown(revision: LegalRevision): LegalRevision {
    const live = [...this.revisions.values()].find(
      item => item.kind === revision.kind && item.locale === revision.locale && item.live,
    );

    return {
      ...revision,
      outdated: revision.state === 'draft' && revision.baseRevision !== (live?.revision ?? 0),
    };
  }

  private listed(revision: LegalRevision | null): LegalRevision | null {
    return revision === null ? null : { ...this.shown(revision), body: null };
  }
}
