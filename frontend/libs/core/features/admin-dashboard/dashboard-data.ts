import {
  type ApiError,
  type ScheduledJob,
  type ScheduleStatus,
  type SystemHealth,
  toApiError,
} from '@basic/api';
import { type ProblemDetails } from '@basic/components';
import { type Observable, map } from 'rxjs';

/** A card's data with the moment it arrived: the card header shows it as the data timestamp (32 "Design"). */
export interface Stamped<T> {
  readonly data: T;
  /** ISO 8601. */
  readonly at: string;
}

export function stamped<T>(source: Observable<T>): Observable<Stamped<T>> {
  return source.pipe(map(data => ({ data, at: new Date().toISOString() })));
}

/** The error state of a card that could not load: generic texts and the status, never the request or the answer. */
export function loadProblem(error: unknown, translate: (key: string) => string): ProblemDetails {
  const { status }: ApiError = toApiError(error);

  return {
    title: translate('admin.dashboard.error.title'),
    detail: translate('admin.dashboard.error.text'),
    ...(status > 0 ? { status } : {}),
  };
}

export type HealthLevel = 'ok' | 'degraded' | 'failed';

/** The system status; `schedule` is null when it could not be read. */
export type StaffHealth = SystemHealth & { readonly schedule: ScheduleStatus | null };

/** Whether every job that comes by time came, and none of them failed. */
export function scheduleOk(schedule: ScheduleStatus): boolean {
  return (
    schedule.running && schedule.jobs.every(({ state }) => state === 'ok' || state === 'waiting')
  );
}

const URGENCY: readonly ScheduledJob['state'][] = ['never', 'late', 'failed', 'waiting', 'ok'];

/** Every job, the ones somebody has to look at first. */
export const byUrgency = (jobs: readonly ScheduledJob[]): readonly ScheduledJob[] =>
  Array.from(jobs).sort((one, other) => URGENCY.indexOf(one.state) - URGENCY.indexOf(other.state));

/** The key of the name of a rhythm; null for one the platform itself does not use. */
export function rhythmKey(seconds: number): string | null {
  return { 60: 'minute', 3600: 'hour', 86_400: 'day' }[seconds] ?? null;
}

/** The one state: a failed database fails it; a mail backlog and a schedule that does not run degrade it. */
export function healthLevel(health: StaffHealth): HealthLevel {
  if (health.status !== 'ok' || health.database !== 'ok') {
    return 'failed';
  }

  return health.queue === 'ok' && health.schedule !== null && scheduleOk(health.schedule)
    ? 'ok'
    : 'degraded';
}
