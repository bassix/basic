import { type Locale } from './locales';

// Numbers, dates and times follow European conventions in every language: 24-hour clock, day.month.year or the
// locale's European order, decimal comma where the locale uses it. English formats with en-GB, never en-US
// (plan/90-reference/93-design-system.md, defaults of the starter).
export const INTL_LOCALES: Readonly<Record<Locale, string>> = {
  en: 'en-GB',
  de: 'de-DE',
  pl: 'pl-PL',
  fr: 'fr-FR',
  es: 'es-ES',
  nl: 'nl-NL',
  it: 'it-IT',
};

export function formatNumber(
  value: number,
  locale: Locale,
  options: Intl.NumberFormatOptions = {},
): string {
  return new Intl.NumberFormat(INTL_LOCALES[locale], options).format(value);
}

export function formatDate(
  value: Date | number,
  locale: Locale,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' },
): string {
  const text = new Intl.DateTimeFormat(INTL_LOCALES[locale], {
    hourCycle: 'h23',
    ...options,
  }).format(value);

  return locale === 'fr' ? text.replace(FRENCH_FIRST, day => `${day}er`) : text;
}

/** French writes the first of a month as an ordinal, "1er mars"; the browser writes "1 mars". */
const FRENCH_FIRST = /(?<!\d)1(?=\s(?:janv|févr|mars|avr|mai|juin|juil|août|sept|oct|nov|déc))/u;

/** `Settings.timezone` when nothing else is configured (R-23-35). */
export const DEFAULT_TIMEZONE = 'Europe/Berlin';

export type TimestampStyle = 'date' | 'time' | 'datetime';

const TIMESTAMP_OPTIONS: Readonly<Record<TimestampStyle, Intl.DateTimeFormatOptions>> = {
  date: { day: '2-digit', month: '2-digit', year: 'numeric' },
  time: { hour: '2-digit', minute: '2-digit' },
  datetime: {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  },
};

/**
 * Shows a timestamp that is stored as an ISO 8601 string with an offset (UTC `Z` in the API, R-23-35) in the time zone
 * of the settings: day, month and year in the order of the language, a 24-hour clock. A value that is not a date
 * returns an empty string, so a bad API value never shows "Invalid Date".
 */
export function formatTimestamp(
  iso: string,
  locale: Locale,
  style: TimestampStyle = 'datetime',
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const time = Date.parse(iso);

  return Number.isNaN(time)
    ? ''
    : formatDate(time, locale, { ...TIMESTAMP_OPTIONS[style], timeZone });
}

const DURATION_UNITS = [
  { unit: 'hour', seconds: 3600 },
  { unit: 'minute', seconds: 60 },
  { unit: 'second', seconds: 1 },
] as const;

const POLISH_WAIT_SINGULAR = { hour: 'godzinę', minute: 'minutę', second: 'sekundę' };

type DurationContext = 'standalone' | 'wait';

/** A countdown can keep its own unit. Polish za takes the accusative for each singular part. */
export function formatDurationUnit(
  count: number,
  unit: (typeof DURATION_UNITS)[number]['unit'],
  locale: Locale,
  context: DurationContext,
): string {
  return context === 'wait' && locale === 'pl' && count === 1
    ? `${formatNumber(count, locale)} ${POLISH_WAIT_SINGULAR[unit]}`
    : formatNumber(count, locale, { style: 'unit', unit, unitDisplay: 'long' });
}

/**
 * Writes a number of seconds as a wait in words, in the language: `150` is "2 minutes, 30 seconds" in English and
 * "2 Minuten, 30 Sekunden" in German. Seconds are rounded up (a wait is never shown shorter than it is); a value
 * below zero or not finite is "0 seconds". Use 'wait' inside retry sentences and the default for standalone labels.
 */
export function formatDuration(
  totalSeconds: number,
  locale: Locale,
  context: DurationContext = 'standalone',
): string {
  let rest = Number.isFinite(totalSeconds) ? Math.max(0, Math.ceil(totalSeconds)) : 0;
  const parts: string[] = [];

  for (const { unit, seconds } of DURATION_UNITS) {
    const count = Math.floor(rest / seconds);

    rest -= count * seconds;

    if (count > 0 || (unit === 'second' && parts.length === 0)) {
      parts.push(formatDurationUnit(count, unit, locale, context));
    }
  }

  return new Intl.ListFormat(INTL_LOCALES[locale], { style: 'long', type: 'unit' }).format(parts);
}
