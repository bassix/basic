import { Pipe, type PipeTransform, inject } from '@angular/core';
import { type TimestampStyle, formatNumber, formatTimestamp } from '@basic/i18n';

import { injectLocale } from './locale';
import { TIMEZONE_READER } from './timezone';

/**
 * Shows a UTC timestamp (ISO 8601 string) in the time zone of the settings and the active language: `25.10.2026` in
 * German, `25/10/2026` in English (`en-GB`), 24-hour clock. Wrap the result in `<time [attr.datetime]="value">`.
 * Not pure on purpose: the output changes with the language.
 */
@Pipe({ name: 'bxDate', pure: false })
export class FormatDate implements PipeTransform {
  private readonly locale = injectLocale();
  private readonly timeZone = inject(TIMEZONE_READER);

  public transform(iso: string, style: TimestampStyle = 'datetime'): string {
    return formatTimestamp(iso, this.locale(), style, this.timeZone());
  }
}

/** Shows a number in the active language: `1.234,5` in German, `1,234.5` in English. Not pure: follows the language. */
@Pipe({ name: 'bxNumber', pure: false })
export class FormatNumber implements PipeTransform {
  private readonly locale = injectLocale();

  public transform(value: number, options?: Intl.NumberFormatOptions): string {
    return formatNumber(value, this.locale(), options);
  }
}
