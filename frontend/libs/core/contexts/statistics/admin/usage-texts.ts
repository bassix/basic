import { Injectable, inject } from '@angular/core';
import type { UsageRange, UsageSummary } from '@basic/api';
import { AdminLanguage } from '@basic/features/admin-language';
import { formatDate, formatNumber } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';

import { daysOf, rangeChoice } from './usage-figures';

/**
 * The sentences of the usage figures with their numbers and days in the language of the admin. The days are calendar
 * days of the counter (UTC) and are never shifted into the time zone of the reader. A computed that calls it follows
 * the language.
 */
@Injectable({ providedIn: 'root' })
export class UsageTexts {
  private readonly transloco = inject(TranslocoService);
  private readonly locale = inject(AdminLanguage).locale;

  public of(key: string, params: Record<string, unknown> = {}): string {
    return this.transloco.translate<string>(`admin.statistics.${key}`, params, this.locale());
  }

  /** The name of the module, the heading of its page. */
  public name(): string {
    return this.transloco.translate<string>('admin.moduleNames.statistics', {}, this.locale());
  }

  /** A text in the form the number needs, such as "1 view" and "2 views". */
  public counted(key: string, count: number): string {
    const form = new Intl.PluralRules(this.locale()).select(count);

    return this.of(`${key}.${form}`, { count: this.number(count) });
  }

  /** Why a range cannot be chosen yet: the day it opens, or that days are not kept long enough. Null: it can. */
  public closed(summary: UsageSummary, range: UsageRange): string | null {
    const choice = rangeChoice(summary, range);

    if (choice.open) return null;
    const days = this.of(`range${daysOf(range)}`);

    return choice.from === null
      ? this.of('rangeKept', { range: days, days: this.days(summary.retentionDays) })
      : this.of('rangeFrom', { range: days, day: this.day(choice.from) });
  }

  /** "400 days" and "1 day" */
  public days(count: number): string {
    return this.counted('days', count);
  }

  public number(value: number, format?: Intl.NumberFormatOptions): string {
    return formatNumber(value, this.locale(), format);
  }

  /** "3 January" */
  public day(day: string): string {
    return this.format(day, { day: 'numeric', month: 'long' });
  }

  /** "24/11" and "23/12/2026": a period names its year at the end, and at both ends when it crosses one. */
  public period(from: string, to: string): { readonly from: string; readonly to: string } {
    const short: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit' };
    const complete: Intl.DateTimeFormatOptions = { ...short, year: 'numeric' };

    return {
      from: this.format(from, from.slice(0, 4) === to.slice(0, 4) ? short : complete),
      to: this.format(to, complete),
    };
  }

  private format(day: string, options: Intl.DateTimeFormatOptions): string {
    return formatDate(Date.parse(day), this.locale(), { ...options, timeZone: 'UTC' });
  }
}
