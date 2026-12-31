import { InjectionToken, type Provider, type Signal, computed, inject } from '@angular/core';
import { DEFAULT_TIMEZONE } from '@basic/i18n';

/**
 * The time zone in which timestamps are shown (`Settings.timezone`, R-23-35). Timestamps are stored and exchanged in
 * UTC; the default is `Europe/Berlin`. Provide the value of the settings with `provideTimezone`.
 */
export const TIMEZONE = new InjectionToken<string>('TIMEZONE', {
  providedIn: 'root',
  factory: () => DEFAULT_TIMEZONE,
});

type TimezoneValue = string | undefined | Signal<string | undefined>;
const TIMEZONE_SOURCE = new InjectionToken<TimezoneValue>('TIMEZONE_SOURCE');

/** Reactive component reader; the public TIMEZONE token remains a string for existing integrations. */
export const TIMEZONE_READER = new InjectionToken<Signal<string>>('TIMEZONE_READER', {
  providedIn: 'root',
  factory: () => {
    const value = inject(TIMEZONE);
    return computed(() => value);
  },
});

function timezone(value: TimezoneValue): string {
  const current = typeof value === 'function' ? value() : value;
  return isTimezone(current) ? current : DEFAULT_TIMEZONE;
}

/** True for an IANA time zone name that `Intl` knows, such as `Europe/Berlin` or `Asia/Tokyo`. */
export function isTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || value === '') {
    return false;
  }

  try {
    new Intl.DateTimeFormat('en', { timeZone: value });

    return true;
  } catch {
    return false;
  }
}

/**
 * Provides the time zone for `bxDate` and the table: a name, or a function that returns it (called once, in an
 * injection context, so it can read a service). The function may return a signal for settings loaded during rendering.
 * Missing or invalid values fall back to Europe/Berlin. Components follow the signal without blocking the start of SSR;
 * TIMEZONE remains a string snapshot for existing integrations (issue 122).
 */
export function provideTimezone(source: string | undefined | (() => TimezoneValue)): Provider {
  return [
    {
      provide: TIMEZONE_SOURCE,
      useFactory: (): TimezoneValue => (typeof source === 'function' ? source() : source),
    },
    { provide: TIMEZONE, useFactory: (): string => timezone(inject(TIMEZONE_SOURCE)) },
    {
      provide: TIMEZONE_READER,
      useFactory: (): Signal<string> => {
        const value = inject(TIMEZONE_SOURCE);
        return computed(() => timezone(value));
      },
    },
  ];
}
