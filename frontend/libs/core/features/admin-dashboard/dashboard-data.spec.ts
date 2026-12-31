import { ApiError, type ScheduledJob, type ScheduleStatus } from '@basic/api';
import { FAKE_HEALTH, FAKE_SCHEDULE } from '@basic/api/fake';
import { Subject } from 'rxjs';

import { type Stamped, healthLevel, loadProblem, stamped } from './dashboard-data';

describe('dashboard data', () => {
  const HEALTH = { ...FAKE_HEALTH, schedule: FAKE_SCHEDULE };
  const withState = (state: ScheduledJob['state']): ScheduleStatus => ({
    ...FAKE_SCHEDULE,
    jobs: FAKE_SCHEDULE.jobs.map((job, index) => (index === 1 ? { ...job, state } : job)),
  });

  it('does not mind a job that has not had its first time yet', () => {
    expect(healthLevel({ ...HEALTH, schedule: withState('waiting') })).toBe('ok');
  });

  it('fails the system on the database and degrades it on the mail queue', () => {
    expect(healthLevel(HEALTH)).toBe('ok');
    expect(healthLevel({ ...HEALTH, queue: 'degraded' })).toBe('degraded');
    expect(healthLevel({ ...HEALTH, database: 'failed', queue: 'degraded' })).toBe('failed');
    expect(healthLevel({ ...HEALTH, status: 'failed' })).toBe('failed');
  });

  it.each<[string, ScheduleStatus | null]>([
    ['the schedule does not run', { ...FAKE_SCHEDULE, running: false }],
    ['one job is late beside others of its rhythm', withState('late')],
    ['one job never came', withState('never')],
    ['a job failed', withState('failed')],
    ['nobody could tell', null],
  ])('degrades it when %s', (_reason, schedule) => {
    expect(healthLevel({ ...HEALTH, schedule })).toBe('degraded');
  });

  it('turns a failure into generic texts with the status only, and leaves out the status of a lost connection', () => {
    const translate = (key: string): string => `t:${key}`;

    expect(loadProblem(new ApiError(502, { code: 'secret' }), translate)).toEqual({
      title: 't:admin.dashboard.error.title',
      detail: 't:admin.dashboard.error.text',
      status: 502,
    });
    expect(loadProblem(new ApiError(0), translate)).not.toHaveProperty('status');
  });

  it('stamps the data with the moment it arrived', () => {
    const subject = new Subject<{ value: number }>();
    const received: Stamped<{ value: number }>[] = [];

    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-10T09:00:00.000Z'));
      const source = stamped(subject);

      jest.setSystemTime(new Date('2026-12-10T09:01:00.000Z'));
      const subscription = source.subscribe(item => received.push(item));

      try {
        expect(received).toEqual([]);

        jest.setSystemTime(new Date('2026-12-10T09:02:00.000Z'));
        const first = { value: 42 };
        subject.next(first);

        jest.setSystemTime(new Date('2026-12-10T09:03:00.000Z'));
        const second = { value: 43 };
        subject.next(second);

        expect(received).toHaveLength(2);
        expect(received.map(item => item.data)).toEqual([{ value: 42 }, { value: 43 }]);
        expect(received.map(item => item.at)).toEqual([
          '2026-12-10T09:02:00.000Z',
          '2026-12-10T09:03:00.000Z',
        ]);
        expect(received[0]?.data).toBe(first);
        expect(received[1]?.data).toBe(second);
      } finally {
        subscription.unsubscribe();
      }
    } finally {
      jest.useRealTimers();
    }
  });
});
