import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  DEFAULT_TIMEZONE,
  formatDate,
  formatDuration,
  formatDurationUnit,
  formatNumber,
  formatTimestamp,
  INTL_LOCALES,
} from './formatting';
import { type Locale, SUPPORTED_LOCALES } from './locales';

describe('European formatting', () => {
  it('never maps a language to en-US', () => {
    expect(Object.values(INTL_LOCALES)).not.toContain('en-US');
    expect(INTL_LOCALES.en).toBe('en-GB');
    expect(Object.keys(INTL_LOCALES)).toEqual([...SUPPORTED_LOCALES]);
  });

  it('writes the day before the month and uses a 24-hour clock in English', () => {
    const date = new Date(2026, 9, 25, 15, 4);

    expect(formatDate(date, 'en', { day: '2-digit', month: '2-digit', year: 'numeric' })).toBe(
      '25/10/2026',
    );
    expect(formatDate(date, 'en', { hour: '2-digit', minute: '2-digit' })).toBe('15:04');
    expect(formatDate(date, 'de', { day: '2-digit', month: '2-digit', year: 'numeric' })).toBe(
      '25.10.2026',
    );
  });

  it('writes the first of a month in French as an ordinal', () => {
    const long = { day: 'numeric', month: 'long', timeZone: 'UTC' } as const;

    expect(formatDate(Date.UTC(2026, 2, 1), 'fr', { weekday: 'long', ...long })).toBe(
      'dimanche 1er mars',
    );
    expect(formatDate(Date.UTC(2026, 2, 1), 'fr', { ...long, month: 'short' })).toBe('1er mars');
    expect(formatDate(Date.UTC(2026, 2, 21), 'fr', long)).toBe('21 mars');
    expect(formatDate(Date.UTC(2026, 2, 1), 'fr', { timeZone: 'UTC', dateStyle: 'short' })).toBe(
      '01/03/2026',
    );
    expect(formatDate(Date.UTC(2026, 2, 1), 'es', long)).toBe('1 de marzo');
  });

  it('uses the decimal comma where the locale does', () => {
    expect(formatNumber(1234.5, 'de')).toBe('1.234,5');
    expect(formatNumber(1234.5, 'en')).toBe('1,234.5');
  });
});

// Fixed instants, so the result never depends on the machine: 25.10.2026 14:04 UTC is 15:04 in Berlin (winter time
// began that morning), 14.07.2026 22:30 UTC is 00:30 on the next day in Berlin (summer time).
const WINTER = '2026-10-25T14:04:00Z';
const SUMMER = '2026-07-14T22:30:00Z';

const TIMESTAMPS: readonly [Locale, string, string, string][] = [
  ['en', '25/10/2026', '15:04', '25/10/2026, 15:04'],
  ['de', '25.10.2026', '15:04', '25.10.2026, 15:04'],
  ['pl', '25.10.2026', '15:04', '25.10.2026, 15:04'],
  ['fr', '25/10/2026', '15:04', '25/10/2026 15:04'],
  ['es', '25/10/2026', '15:04', '25/10/2026, 15:04'],
  ['nl', '25-10-2026', '15:04', '25-10-2026, 15:04'],
  ['it', '25/10/2026', '15:04', '25/10/2026, 15:04'],
];

describe('timestamps in the time zone of the settings', () => {
  it('uses Europe/Berlin by default', () => {
    expect(DEFAULT_TIMEZONE).toBe('Europe/Berlin');
  });

  it.each(TIMESTAMPS)(
    '%s: day first, 24-hour clock, shown in Berlin',
    (locale, date, time, both) => {
      expect(formatTimestamp(WINTER, locale, 'date')).toBe(date);
      expect(formatTimestamp(WINTER, locale, 'time')).toBe(time);
      expect(formatTimestamp(WINTER, locale, 'datetime')).toBe(both);
      expect(formatTimestamp(WINTER, locale)).toBe(both);
    },
  );

  it.each([
    ['en', '15/07/2026', '00:30'],
    ['de', '15.07.2026', '00:30'],
    ['pl', '15.07.2026', '00:30'],
    ['fr', '15/07/2026', '00:30'],
    ['es', '15/07/2026', '00:30'],
    ['nl', '15-07-2026', '00:30'],
    ['it', '15/07/2026', '00:30'],
  ] as const)(
    '%s: summer time moves the date to the next day and midnight is 00:30, not 24:30',
    (locale, date, time) => {
      expect(formatTimestamp(SUMMER, locale, 'date')).toBe(date);
      expect(formatTimestamp(SUMMER, locale, 'time')).toBe(time);
    },
  );

  it('pads day, month and the hour to two digits', () => {
    expect(formatTimestamp('2026-01-05T08:07:00Z', 'de', 'datetime')).toBe('05.01.2026, 09:07');
    expect(formatTimestamp('2026-01-05T08:07:00Z', 'en', 'datetime')).toBe('05/01/2026, 09:07');
  });

  it('shows another time zone when one is given, and UTC is not Berlin', () => {
    expect(formatTimestamp(WINTER, 'de', 'time', 'UTC')).toBe('14:04');
    expect(formatTimestamp(WINTER, 'de', 'time', 'Asia/Tokyo')).toBe('23:04');
  });

  it('never shows AM or PM and never uses the US order', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(formatTimestamp('2026-10-25T20:04:00Z', locale, 'datetime')).not.toMatch(
        /AM|PM|am|pm/,
      );
    }

    expect(formatTimestamp('2026-12-24T12:00:00Z', 'en', 'date')).toBe('24/12/2026');
  });

  it('returns an empty string for a value that is not a date', () => {
    expect(formatTimestamp('not a date', 'en')).toBe('');
    expect(formatTimestamp('', 'de')).toBe('');
  });
});

describe('numbers in the seven languages', () => {
  // U+00A0 (no-break space) groups Polish, U+202F (narrow no-break space) French; Spanish and Polish do not group
  // four digits ("1234,5"), as the languages themselves do not.
  it.each([
    ['en', '1,234,567.89', '1,234.5', '65.5%'],
    ['de', '1.234.567,89', '1.234,5', '65,5\u00A0%'],
    ['pl', '1\u00A0234\u00A0567,89', '1234,5', '65,5%'],
    ['fr', '1\u202F234\u202F567,89', '1\u202F234,5', '65,5\u00A0%'],
    ['es', '1.234.567,89', '1234,5', '65,5\u00A0%'],
    ['nl', '1.234.567,89', '1.234,5', '65,5%'],
    ['it', '1.234.567,89', '1234,5', '65,5%'],
  ] as const)(
    '%s: decimal and group separators and the percent sign',
    (locale, large, small, percent) => {
      expect(formatNumber(1234567.89, locale)).toBe(large);
      expect(formatNumber(1234.5, locale)).toBe(small);
      expect(formatNumber(0.655, locale, { style: 'percent', maximumFractionDigits: 1 })).toBe(
        percent,
      );
    },
  );
});

// French writes a no-break space (U+00A0) between the number and "heure" or "secondes", but a plain space before
// "minutes": that is what the CLDR data of the browser and of Node say.
describe('a wait in words (Retry-After)', () => {
  it.each([
    ['en', '2 minutes, 30 seconds', '1 hour, 2 minutes, 5 seconds', '1 second'],
    ['de', '2 Minuten, 30 Sekunden', '1 Stunde, 2 Minuten und 5 Sekunden', '1 Sekunde'],
    ['pl', '2 minuty i 30 sekund', '1 godzina, 2 minuty i 5 sekund', '1 sekunda'],
    [
      'fr',
      '2 minutes et 30\u00A0secondes',
      '1\u00A0heure, 2 minutes et 5\u00A0secondes',
      '1\u00A0seconde',
    ],
    ['es', '2 minutos y 30 segundos', '1 hora, 2 minutos y 5 segundos', '1 segundo'],
    ['nl', '2 minuten en 30 seconden', '1 uur, 2 minuten en 5 seconden', '1 seconde'],
    ['it', '2 minuti e 30 secondi', '1 ora, 2 minuti e 5 secondi', '1 secondo'],
  ] as const)(
    '%s: seconds become hours, minutes and seconds in words',
    (locale, short, long, one) => {
      expect(formatDuration(150, locale)).toBe(short);
      expect(formatDuration(3725, locale)).toBe(long);
      expect(formatDuration(1, locale)).toBe(one);
    },
  );

  it.each([
    [1, '1 godzinę, 1 minutę i 1 sekundę'],
    [2, '2 godziny, 2 minuty i 2 sekundy'],
    [5, '5 godzin, 5 minut i 5 sekund'],
  ] as const)('inflects each Polish wait unit for %i', (count, expected) => {
    expect(formatDuration(count * 3661, 'pl', 'wait')).toBe(expected);
  });

  it('keeps standalone labels and applies the case after rounding each wait', () => {
    expect(formatDuration(60, 'pl')).toBe('1 minuta');
    expect(formatDuration(59.2, 'pl', 'wait')).toBe('1 minutę');
    expect(formatDuration(121, 'pl', 'wait')).toBe('2 minuty i 1 sekundę');
    expect(formatDuration(-1, 'pl', 'wait')).toBe('0 sekund');
  });

  it.each([
    ['en', 'Retry available in 1 second.'],
    ['de', 'Erneut versuchen in 1 Sekunde.'],
    ['pl', 'Ponowna próba za 1 sekundę.'],
    ['fr', 'Nouvelle tentative dans 1\u00A0seconde.'],
    ['es', 'Podrá reintentarlo en 1 segundo.'],
    ['nl', 'Opnieuw proberen over 1 seconde.'],
    ['it', 'Potrà riprovare tra 1 secondo.'],
  ] as const)('uses the formatted unit exactly once in the %s countdown', (locale, expected) => {
    const core = JSON.parse(readFileSync(join(__dirname, '..', locale, 'core.json'), 'utf8')) as {
      media: { retryIn: string };
    };
    const wait = formatDurationUnit(1, 'second', locale, 'wait');
    expect(core.media.retryIn.replace('{{wait}}', wait)).toBe(expected);
  });

  it('rounds up, leaves out units that are zero and never shows a negative or unknown wait', () => {
    expect(formatDuration(59.2, 'en')).toBe('1 minute');
    expect(formatDuration(120, 'en')).toBe('2 minutes');
    expect(formatDuration(0, 'en')).toBe('0 seconds');
    expect(formatDuration(-5, 'de')).toBe('0 Sekunden');
    expect(formatDuration(Number.NaN, 'en')).toBe('0 seconds');
  });
});
