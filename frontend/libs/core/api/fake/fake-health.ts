import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { HealthApi, type ScheduleStatus, type SystemHealth } from '../admin/health';

import { FAKE_API_MARKER, FAKE_API_OPTIONS, fakeResponse } from './fake-api';

/** A ready backend with a mail queue under its budget. */
export const FAKE_HEALTH: SystemHealth = {
  status: 'ok',
  version: '0.3.0-dev',
  commit: 'fake',
  database: 'ok',
  queue: 'ok',
  configurationError: null,
};

/** Every job came at its time. */
export const FAKE_SCHEDULE: ScheduleStatus = {
  running: true,
  lastRun: '2031-03-04T10:00:00+00:00',
  jobs: [
    {
      name: 'PromoteScheduledLanguages',
      every: 60,
      lastRun: '2031-03-04T09:59:00+00:00',
      state: 'ok',
    },
    {
      name: 'PromoteScheduledPages',
      every: 60,
      lastRun: '2031-03-04T10:00:00+00:00',
      state: 'ok',
    },
    { name: 'TrashSpamComments', every: 3600, lastRun: '2031-03-04T09:20:00+00:00', state: 'ok' },
    { name: 'RetainMailRecords', every: 86400, lastRun: '2031-03-04T01:20:00+00:00', state: 'ok' },
  ],
};

/** The fake readiness of the backend (R-32-23). */
@Injectable()
export class FakeHealthApi extends HealthApi {
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);

  public get(): Observable<SystemHealth> {
    return fakeResponse(FAKE_HEALTH, this.options);
  }

  public schedule(): Observable<ScheduleStatus> {
    return fakeResponse(FAKE_SCHEDULE, this.options);
  }
}
