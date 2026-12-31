import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../api-client';

/** Counts of one content kind by publication state; `notPlaced` has no placement in any structure root. */
export interface ContentCounts {
  readonly published: number;
  readonly draft: number;
  readonly scheduled: number;
  readonly expired: number;
  readonly notPlaced: number;
}

export interface RecentContent {
  readonly id: string;
  readonly kind: 'page' | 'post';
  readonly title: string;
  readonly publicationState: 'draft' | 'published' | 'scheduled' | 'expired';
  readonly changedAt: string | null;
}

/** `GET /api/admin/content-summary` (`blog.read`): the dashboard numbers of the content in one read. */
export interface ContentSummary {
  readonly pages: ContentCounts;
  readonly posts: ContentCounts;
  /** True when the server counted only the newest items (the cap of the content list). */
  readonly truncated: boolean;
  readonly recent: readonly RecentContent[];
}

export interface RecentMedia {
  readonly id: string;
  readonly filename: string | null;
  readonly uploadedAt: string | null;
}

/** `GET /api/admin/media-summary` (`media.read`): aggregates only. */
export interface MediaSummary {
  readonly count: number;
  /** Bytes of the original files. */
  readonly bytes: number;
  /** Assets that are not released for the public website. */
  readonly notReleased: number;
  readonly recent: readonly RecentMedia[];
}

/** The ranges of the usage statistics: the last 7, 30 or 90 days including today (UTC). */
export type UsageRange = '7d' | '30d' | '90d';

/** One line of a ranking: a route path or a referrer host name, and its count. */
export interface UsageRanked {
  readonly name: string;
  readonly hits: number;
}

export interface UsageDay {
  /** `YYYY-MM-DD`, UTC. */
  readonly day: string;
  readonly visitors: number;
  readonly pageViews: number;
  /** Requests of addresses that do not exist. */
  readonly notFound: number;
}

/** The sums of the full days exactly one range earlier; the counterpart of today is left out. */
export interface UsagePrevious {
  readonly from: string;
  readonly to: string;
  readonly days: number;
  readonly visitors: number;
  readonly pageViews: number;
  readonly notFound: number;
}

/** A visited website without a page view for three full days or more. */
export interface UsageQuiet {
  /** The first silent day. */
  readonly since: string;
  /** The usual page views a day before it. */
  readonly average: number;
}

/**
 * `GET /api/admin/insights/summary?range=7d|30d|90d` (`insights.visitors`): cookieless aggregates only. `visitors` is
 * the sum of the daily estimates, not the number of different people in the range.
 */
export interface UsageSummary {
  readonly range: UsageRange;
  /** False while the Statistics module is off: nothing is counted. */
  readonly enabled: boolean;
  readonly from: string;
  readonly to: string;
  readonly visitors: number;
  readonly pageViews: number;
  readonly daily: readonly UsageDay[];
  readonly pages: readonly UsageRanked[];
  readonly referrers: readonly UsageRanked[];
  readonly notFound: readonly UsageRanked[];
  readonly notFoundTotal: number;
  /** The first day with a count, null when nothing was ever counted. */
  readonly since: string | null;
  /** The day the module was switched on again after counted days, the start of the comparison; null without a pause. */
  readonly resumed: string | null;
  readonly retentionDays: number;
  /** Null until every day of the period before was counted without a pause. */
  readonly previous: UsagePrevious | null;
  readonly quiet: UsageQuiet | null;
}

/** The aggregate reads behind the dashboard tiles; the lists keep their own endpoints. */
@Injectable({ providedIn: 'root' })
export class AdminDashboardApi {
  private readonly api = inject(ApiClient);

  public content(locale?: Locale): Observable<ContentSummary> {
    return this.api.get<ContentSummary>('/api/admin/content-summary', locale ? { locale } : {}, {
      cache: false,
    });
  }

  public media(): Observable<MediaSummary> {
    return this.api.get<MediaSummary>('/api/admin/media-summary', {}, { cache: false });
  }

  public usage(range: UsageRange): Observable<UsageSummary> {
    return this.api.get<UsageSummary>('/api/admin/insights/summary', { range }, { cache: false });
  }
}
