import { injectLocale } from '@basic/components';
import { type Locale, formatNumber } from '@basic/i18n';

// the active language as a signal now lives with the components; the style guide keeps importing it from here
export { injectLocale };

/** Formats the number of a CSS value such as `2.4414rem` or `-0.02em` in the language ("2,4414 rem" in German). */
export function formatCssValue(value: string, locale: Locale): string {
  const match = /^(-?[\d.]+)([a-z%]*)$/.exec(value);

  if (match === null) {
    return value;
  }

  const number = formatNumber(Number(match[1]), locale, { maximumFractionDigits: 4 });

  return match[2] ? `${number} ${match[2]}` : number;
}

/** A number formatter for the active language ("4,5" in German); call in an injection context. */
export function injectNumberFormat(): (value: number) => string {
  const locale = injectLocale();

  return value => formatNumber(value, locale(), { maximumFractionDigits: 4 });
}
