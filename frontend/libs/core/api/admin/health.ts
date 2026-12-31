import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';

import { ApiClient } from '../api-client';

/** Readiness requires a reachable database and a valid public origin (R-94-05). */
export interface SystemHealth {
  readonly status: 'ok' | 'failed';
  readonly version: string;
  readonly commit: string;
  readonly database: 'ok' | 'failed';
  readonly configurationError?: 'APP_PUBLIC_BASE_URL' | null;
  readonly queue: 'ok' | 'degraded';
}

/** A job that comes by time: `waiting` has not had its first time yet, `never` had it and did not come. */
export interface ScheduledJob {
  /** As the log names it. */
  readonly name: string;
  /** Seconds from one run to the next. */
  readonly every: number;
  readonly lastRun: string | null;
  readonly state: 'ok' | 'waiting' | 'late' | 'never' | 'failed';
}
/** Whether the jobs run that come by time (issue 3055): for staff only, `/api/health` says nothing of it. */
export interface ScheduleStatus {
  readonly running: boolean;
  readonly lastRun: string | null;
  readonly jobs: readonly ScheduledJob[];
}

/** Fallback for a 503 without a readable health response. */
export const HEALTH_FAILED: SystemHealth = {
  status: 'failed',
  version: '',
  commit: '',
  database: 'failed',
  queue: 'degraded',
  configurationError: null,
};

function failedHealth(body: unknown): SystemHealth {
  if (!body || typeof body !== 'object' || !('status' in body) || body.status !== 'failed') {
    return HEALTH_FAILED;
  }

  return {
    status: 'failed',
    version: 'version' in body && typeof body.version === 'string' ? body.version : '',
    commit: 'commit' in body && typeof body.commit === 'string' ? body.commit : '',
    database: 'database' in body && body.database === 'ok' ? 'ok' : 'failed',
    queue: 'queue' in body && body.queue === 'ok' ? 'ok' : 'degraded',
    configurationError:
      'configurationError' in body && body.configurationError === 'APP_PUBLIC_BASE_URL'
        ? body.configurationError
        : null,
  };
}

/** The readiness of the backend for the admin's system status (R-32-20); the fake serves it in development. */
export abstract class HealthApi {
  public abstract get(): Observable<SystemHealth>;
  public abstract schedule(): Observable<ScheduleStatus>;
}

@Injectable()
export class HttpHealthApi extends HealthApi {
  private readonly api = inject(ApiClient);

  /** A 503 is the backend saying it is not ready, so it is a state to show, not a failure to load. */
  public get(): Observable<SystemHealth> {
    return this.api.get<SystemHealth>(
      '/api/health',
      {},
      {
        cache: false,
        onUnavailable: failedHealth,
      },
    );
  }

  public schedule(): Observable<ScheduleStatus> {
    return this.api.get<ScheduleStatus>('/api/admin/schedule', {}, { cache: false });
  }
}
