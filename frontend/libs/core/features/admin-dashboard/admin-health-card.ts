import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { HealthApi, type ScheduledJob, type ScheduleStatus } from '@basic/api';
import {
  AccordionItem,
  type BadgeTone,
  Badge,
  Button,
  Card,
  ErrorState,
  FormatDate,
  Skeleton,
} from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, combineLatest, map, of } from 'rxjs';

import {
  type HealthLevel,
  type StaffHealth,
  byUrgency,
  healthLevel,
  loadProblem,
  rhythmKey,
  scheduleOk,
  stamped,
} from './dashboard-data';

const TONES: Readonly<Record<HealthLevel, BadgeTone>> = {
  ok: 'success',
  degraded: 'warning',
  failed: 'error',
};

const JOB_TONES: Readonly<Record<ScheduledJob['state'], BadgeTone>> = {
  ok: 'success',
  waiting: 'neutral',
  late: 'warning',
  never: 'warning',
  failed: 'error',
};

/**
 * The system status from `/api/health` (R-32-20, R-94-05): one state as text and icon, not by colour alone, and the
 * database, the mail queue and the scheduled jobs it follows from (issue 3055). The dashboard creates the card only for
 * administrators.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccordionItem, Badge, Button, Card, ErrorState, FormatDate, Skeleton, TranslocoPipe],
  selector: 'bx-admin-health-card',
  styleUrl: './admin-dashboard-card.scss',
  templateUrl: './admin-health-card.html',
})
export class AdminHealthCard {
  private readonly api = inject(HealthApi);
  private readonly transloco = inject(TranslocoService);

  protected readonly health = rxResource({
    stream: () =>
      stamped(
        combineLatest([
          this.api.get(),
          // With the database away the staff route has no answer, and the state of the database is still worth showing.
          this.api.schedule().pipe(catchError(() => of(null))),
        ]).pipe(map(([health, schedule]): StaffHealth => ({ ...health, schedule }))),
      ),
  });
  protected readonly rhythmKey = rhythmKey;
  protected readonly jobTones = JOB_TONES;
  private readonly schedule = computed(() =>
    this.health.hasValue() ? this.health.value().data.schedule : null,
  );
  protected readonly jobs = computed(() => byUrgency(this.schedule()?.jobs ?? []));
  /** The list opens by itself when a job needs somebody; opened by hand it stays open. */
  protected readonly jobsOpen = linkedSignal<ScheduleStatus | null, boolean>({
    source: this.schedule,
    computation: (schedule, before) =>
      (schedule !== null && !scheduleOk(schedule)) || before?.value === true,
  });

  protected readonly level = computed(() =>
    this.health.hasValue() ? healthLevel(this.health.value().data) : 'failed',
  );
  protected readonly tone = computed(() => TONES[this.level()]);
  private readonly lang = toSignal(this.transloco.langChanges$);

  /** When the shown data arrived: the data timestamp in the card header (32 "Design"). */
  protected readonly stamp = computed(() =>
    this.health.hasValue() && !this.health.isLoading() ? this.health.value().at : null,
  );
  protected readonly problem = computed(() => {
    this.lang();

    return loadProblem(this.health.error(), key => this.transloco.translate(key));
  });

  /** What a job does, in words; one of the project has the name of its class, as in the log. */
  protected jobName(name: string): string {
    this.lang();
    const key = `admin.dashboard.health.jobs.${name}`;
    return typeof this.transloco.getTranslation(this.transloco.getActiveLang())[key] === 'string'
      ? this.transloco.translate(key)
      : name;
  }

  protected scheduleKey(health: StaffHealth): string {
    if (health.schedule === null) return 'unknown';
    if (!health.schedule.running) return 'stopped';
    return scheduleOk(health.schedule) ? 'ok' : 'degraded';
  }
}
