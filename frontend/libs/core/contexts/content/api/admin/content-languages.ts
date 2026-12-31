import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';
import { type PublicationBlocker, type ReleaseMedia } from '../publication-references';

/** The five states of one language of a page (R-32-30). */
export type LanguageStatus = 'absent' | 'not_planned' | 'draft' | 'scheduled' | 'published';

/** One language in the strip: its state, whether the saved draft differs from the public text and where it may go. */
export interface AdminLanguageState {
  readonly publicPath?: string;
  readonly locale: Locale;
  readonly state: LanguageStatus;
  /** 0: the page has no stored states yet and the state is derived from its publication status. */
  readonly version: number;
  readonly hasTranslation: boolean;
  readonly publishAt: string | null;
  readonly publishedAt: string | null;
  /** Its planned time passed and nothing published it: the schedule on the server does not run (issue 3055). */
  readonly overdue?: boolean;
  readonly unpublishedChanges: boolean;
  readonly publishFailure?: string | null;
  readonly transitions: readonly LanguageStatus[];
  /** Page-only publication prerequisites; legacy content language responses omit these. */
  readonly blocked?: readonly PublicationBlocker[];
}
export interface AdminLanguageStates {
  readonly languages: readonly AdminLanguageState[];
}
export interface LanguageStateChange {
  readonly listingId?: string;
  readonly releaseMedia?: readonly ReleaseMedia[];
  readonly to: LanguageStatus;
  /** Only with `scheduled`: an instant in the future. */
  readonly publishAt?: string;
  readonly version?: number;
}

/** The language strip contract (R-32-51): read the states of a page, change one language. */
@Injectable({ providedIn: 'root' })
export class ContentLanguagesApi {
  private readonly api = inject(ApiClient);
  public list(contentId: string): Observable<AdminLanguageStates> {
    return this.api.get(this.path(contentId), {}, { cache: false });
  }
  public change(
    contentId: string,
    locale: Locale,
    change: LanguageStateChange,
  ): Observable<AdminLanguageStates> {
    return this.api.post(`${this.path(contentId)}/${encodeURIComponent(locale)}/state`, change, {
      handleForbidden: true,
    });
  }
  private path(contentId: string): string {
    return `/api/admin/content/${encodeURIComponent(contentId)}/languages`;
  }
}
