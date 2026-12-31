import { type SelectOption } from '@basic/components';
import { formatDate, type Locale } from '@basic/i18n';

import { type ActiveFilter } from './active-filters';

/** Each function returns the chip of one filter, or nothing while the filter is not set: spread them into one list. */
type Chips = readonly ActiveFilter[];

/** The text of the search as it is applied. `name` is the label of the field, here and below. */
export function searchChip(key: string, name: string, text: string | undefined | null): Chips {
  return text ? [{ key, name, label: text }] : [];
}

/** The option a field shows. The empty value and `usual` are the field at rest. */
export function choiceChip(
  key: string,
  name: string,
  options: readonly SelectOption[],
  value: string | undefined | null,
  usual = '',
): Chips {
  if (!value || value === usual) return [];
  return [{ key, name, label: options.find(option => option.value === value)?.label ?? value }];
}

/**
 * A day (YYYY-MM-DD). An address can carry something else; the server judges it, so it counts as set and shows as it
 * is.
 */
export function dayChip(
  key: string,
  name: string,
  day: string | undefined | null,
  locale: Locale,
): Chips {
  if (!day) return [];
  const date = new Date(`${day}T12:00:00Z`);
  // JavaScript turns 31 February into a day of March, so the day has to come back as it was
  const exists = !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
  const shown = exists ? formatDate(new Date(`${day}T12:00:00`), locale) : day;
  return [{ key, name, label: shown }];
}
