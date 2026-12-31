import { type PageBlock } from '@basic/api';
import { formatDate, type Locale } from '@basic/i18n';

/** Matches the local input clock, with a named month and zone so numeric input order cannot be misread. */
export function publicationDateLabel(timestamp: string | null, locale: Locale): string {
  if (timestamp === null) return '';
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  return formatDate(date, locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  });
}

/** Native datetime-local values use the operator's browser time zone, independently of the content language. */
export function publicationTime(timestamp: string | null): string {
  if (timestamp === null) return '';
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (value: number, length = 2): string => String(value).padStart(length, '0');
  const day = `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `${day}T${time}`;
}

/** Undefined means invalid; null explicitly clears the date. Untouched instants retain their exact wire value. */
export function publicationTimestamp(
  value: string,
  previous: string | null,
): string | null | undefined {
  if (value === '') return null;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (parts === null) return undefined;
  const normalized = parts[6] === undefined ? `${value}:00` : value;
  if (previous !== null && normalized === publicationTime(previous)) return previous;
  const date = new Date(value);
  // Refuse rolled-over dates and a local clock time skipped by a daylight-saving transition.
  if (
    !Number.isFinite(date.getTime()) ||
    date.getFullYear() !== Number(parts[1]) ||
    date.getMonth() + 1 !== Number(parts[2]) ||
    date.getDate() !== Number(parts[3]) ||
    date.getHours() !== Number(parts[4]) ||
    date.getMinutes() !== Number(parts[5]) ||
    date.getSeconds() !== Number(parts[6] ?? 0)
  )
    return undefined;
  // WriteBlog accepts RFC3339 whole seconds, without JavaScript's fractional suffix.
  return date.toISOString().replace('.000Z', 'Z');
}

export function visibilityBoundary(
  from: string | null,
  until: string | null,
  now = Date.now(),
): {
  readonly key: 'from' | 'until' | 'ended';
  readonly time: string;
} | null {
  if (from !== null && Date.parse(from) > now) return { key: 'from', time: from };
  if (until !== null) return { key: Date.parse(until) <= now ? 'ended' : 'until', time: until };
  return from === null ? null : { key: 'from', time: from };
}

/**
 * The sentence of a publish confirmation about blocks that start later: one block is named, several are
 * summarised with the first start. Null when no block starts in the future.
 */
export function laterBlockNotice(
  blocks: readonly PageBlock[] | undefined,
  label: (type: string) => string,
  time: (timestamp: string) => string,
  now = Date.now(),
): { readonly key: string; readonly params: Record<string, unknown> } | null {
  const later = (blocks ?? [])
    .filter(block => typeof block.visibleFrom === 'string' && Date.parse(block.visibleFrom) > now)
    .sort((a, b) => Date.parse(a.visibleFrom ?? '') - Date.parse(b.visibleFrom ?? ''));
  const first = later[0];
  if (first === undefined) return null;
  const when = time(first.visibleFrom ?? '');
  return later.length === 1
    ? { key: 'admin.blocks.laterOne', params: { block: label(first.type), time: when } }
    : { key: 'admin.blocks.laterMany', params: { count: later.length, time: when } };
}
