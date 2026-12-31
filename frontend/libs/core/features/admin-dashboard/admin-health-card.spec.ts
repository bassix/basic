import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { HealthApi, type ScheduledJob, type ScheduleStatus, type SystemHealth } from '@basic/api';
import { FAKE_SCHEDULE } from '@basic/api/fake';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { type Observable, Subject, of, throwError } from 'rxjs';

import admin from '../../i18n/en/admin.json';
import { find } from '../../testing/dom';

import { AdminHealthCard } from './admin-health-card';

const HEALTH: SystemHealth = {
  status: 'ok',
  version: 'fixture-initial',
  commit: 'fixture-commit',
  database: 'ok',
  queue: 'ok',
};
const INITIAL_STAMP = '2031-03-04T10:01:00.000Z';
const REFRESH_STAMP = '2031-03-04T10:03:00.000Z';

describe('AdminHealthCard refresh timestamps', () => {
  let fixture: ComponentFixture<AdminHealthCard>;
  let root: HTMLElement;
  let reads: Subject<SystemHealth>[];
  let isoString: jest.SpyInstance;
  let schedule: Observable<ScheduleStatus>;

  // Pending card reads keep whenStable waiting; render through bounded macrotask turns instead.
  async function update(): Promise<void> {
    for (let round = 0; round < 3; round++) {
      fixture.detectChanges();
      await new Promise(resolve => setTimeout(resolve));
    }
    fixture.detectChanges();
  }

  function read(index: number): Subject<SystemHealth> {
    const response = reads[index];
    if (response === undefined) {
      throw new Error(`Missing health read ${index}`);
    }
    return response;
  }

  beforeEach(async () => {
    reads = [];
    schedule = of(FAKE_SCHEDULE);
    const api: HealthApi = {
      get: () => {
        const response = new Subject<SystemHealth>();
        reads.push(response);
        return response;
      },
      schedule: () => schedule,
    };
    isoString = jest
      .spyOn(Date.prototype, 'toISOString')
      .mockReturnValue('2031-03-04T09:00:00.000Z');
    TestBed.configureTestingModule({
      providers: [
        { provide: HealthApi, useValue: api },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    await TestBed.inject(AdminLanguage).follow('en');
    fixture = TestBed.createComponent(AdminHealthCard);
    root = fixture.nativeElement as HTMLElement;
    await update();
  });

  afterEach(() => {
    isoString.mockRestore();
  });

  it('shows the invalid setting only while the configuration fails', async () => {
    read(0).next({ ...HEALTH, status: 'failed', configurationError: 'APP_PUBLIC_BASE_URL' });
    await update();
    expect(root.textContent).toContain('Invalid setting');
    expect(root.textContent).toContain('APP_PUBLIC_BASE_URL');

    read(0).next(HEALTH);
    read(0).complete();
    await update();
    expect(root.textContent).not.toContain('Invalid setting');
    expect(root.textContent).not.toContain('APP_PUBLIC_BASE_URL');
  });

  describe('the scheduled jobs', () => {
    const shown = (selector: string): Element[] => [
      ...root.querySelectorAll(`:not(.measure) > ${selector}`),
    ];
    const facts = (): string[] =>
      shown('.facts > .fact')
        .filter(fact => fact.closest('.measure') === null)
        .map(fact => [...fact.children].map(part => part.textContent?.trim()).join(': '));
    const jobs = (): string[] =>
      [...root.querySelectorAll('.jobs li')].map(
        job => job.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      );
    const isOpen = (): boolean =>
      find<HTMLDetailsElement>(root, 'bx-accordion-item:not(.measure) details').open;
    const [languages, pages, comments, mails] = FAKE_SCHEDULE.jobs as readonly [
      ScheduledJob,
      ScheduledJob,
      ScheduledJob,
      ScheduledJob,
    ];

    async function answer(next: Observable<ScheduleStatus>): Promise<void> {
      schedule = next;
      if (reads[0]?.closed === false) {
        read(0).next(HEALTH);
        read(0).complete();
        await update();
      }
      find<HTMLButtonElement>(root, 'bx-button.refresh button').click();
      await update();
      read(reads.length - 1).next(HEALTH);
      read(reads.length - 1).complete();
      await update();
    }

    it('say in one line that they run, and each has its own last run in the closed list', async () => {
      await answer(of(FAKE_SCHEDULE));

      expect(facts()).toContainEqual(
        expect.stringMatching(/^Scheduled jobs: Operational: Last run: .*, 11:00$/),
      );
      expect(isOpen()).toBe(false);
      expect(jobs()).toEqual([
        expect.stringMatching(
          /^Publish scheduled posts and content ?Operational ?Every minute ?Last run: .*:59/,
        ),
        expect.stringMatching(
          /^Publish scheduled pages ?Operational ?Every minute ?Last run: .*:00/,
        ),
        expect.stringMatching(/^Move spam comments to the trash ?Operational ?Every hour/),
        expect.stringMatching(/^Delete old emails from the history ?Operational ?Every day/),
      ]);
    });

    it('open the list for the ones in trouble and put them first, with the name for the log', async () => {
      await answer(
        of({
          ...FAKE_SCHEDULE,
          jobs: [
            languages,
            { ...pages, lastRun: null, state: 'never' },
            { ...comments, state: 'late' },
            { ...mails, name: 'SendOffers', state: 'failed' },
          ],
        }),
      );

      expect(facts()).toContainEqual(
        expect.stringMatching(/^Scheduled jobs: Degraded: Last run: .*, 11:00$/),
      );
      expect(find(root, 'bx-badge').textContent).toContain('Degraded');
      expect(isOpen()).toBe(true);
      expect(jobs()).toEqual([
        expect.stringMatching(
          /^Publish scheduled pages ?Never ran ?Every minute ?PromoteScheduledPages$/,
        ),
        expect.stringMatching(
          /^Move spam .* ?Overdue ?Every hour ?Last run: .* ?TrashSpamComments$/,
        ),
        expect.stringMatching(/^SendOffers ?Failed last time ?Every day/),
        expect.stringMatching(/^Publish scheduled posts .* ?Operational/),
      ]);

      // Closed again, once all is well; opened by hand, it stays open.
      find<HTMLDetailsElement>(root, 'bx-accordion-item:not(.measure) details').open = false;
      await update();
      await answer(of(FAKE_SCHEDULE));
      expect(isOpen()).toBe(false);
      find<HTMLDetailsElement>(root, 'bx-accordion-item:not(.measure) details').open = true;
      await update();
      await answer(of(FAKE_SCHEDULE));
      expect(isOpen()).toBe(true);
    });

    it('stay listed with their last known run when the service stands still', async () => {
      await answer(
        of({
          running: false,
          lastRun: pages.lastRun,
          jobs: [
            { ...languages, state: 'late' },
            { ...pages, state: 'late' },
            { ...comments, lastRun: null, state: 'waiting' },
          ],
        }),
      );

      expect(facts()).toContainEqual(
        expect.stringMatching(/^Scheduled jobs: Not running: Last run: .*:00/),
      );
      expect(isOpen()).toBe(true);
      expect(jobs()).toEqual([
        expect.stringMatching(/^Publish scheduled posts .*Overdue.*Last run: .*:59/),
        expect.stringMatching(/^Publish scheduled pages.*Overdue.*Last run: .*:00/),
        expect.stringMatching(/^Move spam comments to the trash ?No run yet ?Every hour$/),
      ]);
    });

    it('name no time while no run of any job is known', async () => {
      const jobs = [{ ...pages, lastRun: null, state: 'waiting' as const }];
      await answer(of({ running: false, lastRun: null, jobs }));

      expect(facts()).toContain('Scheduled jobs: Not running');
    });

    it('are unknown when nobody could tell, and the rest is still shown', async () => {
      await answer(throwError(() => new Error('Schedule unavailable')));

      expect(facts()).toContain('Scheduled jobs: Unknown');
      expect(facts()).toContain('Database: Operational');
      expect(root.querySelector('.jobs')).toBeNull();
    });

    it('have a name in words for every job of the starter', () => {
      const core = join(process.cwd(), '../backend/src/Core');
      const classes = readdirSync(core, { recursive: true, encoding: 'utf8' })
        .filter(
          file =>
            file.endsWith('.php') &&
            /^#\[As(Periodic|Cron)Task\(/m.test(readFileSync(join(core, file), 'utf8')),
        )
        .map(file => basename(file, '.php'));

      expect(classes.length).toBeGreaterThan(0);
      expect(Object.keys(admin.dashboard.health.jobs).sort()).toEqual(classes.sort());
    });
  });

  it('hides the old timestamp while refreshing and stamps the replacement when it arrives', async () => {
    expect(reads).toHaveLength(1);
    expect(root.querySelector('bx-skeleton')).not.toBeNull();
    expect(root.querySelector('.stamp time')).toBeNull();
    expect(root.querySelectorAll('.measure[inert] .fact')).toHaveLength(4);
    expect(root.querySelector('.measure button')?.hasAttribute('disabled')).toBe(true);
    // in the header of the card, where the timestamp will stand: elsewhere it adds a line and the tile shrinks later
    expect(root.querySelector('.header p.measure')?.textContent).toContain('As of 00:00');
    expect(root.querySelector('.body p.measure')).toBeNull();

    isoString.mockReturnValue(INITIAL_STAMP);
    read(0).next(HEALTH);
    read(0).complete();
    await update();
    expect(find(root, '.stamp time').getAttribute('datetime')).toBe(INITIAL_STAMP);
    expect(root.textContent).toContain(HEALTH.version);

    const refresh = find<HTMLButtonElement>(root, 'bx-button.refresh button');
    expect(refresh.textContent?.trim()).toBe('Refresh');
    refresh.click();
    await update();
    expect(reads).toHaveLength(2);
    expect(root.querySelector('bx-skeleton')).not.toBeNull();
    expect(root.querySelector('.stamp time')).toBeNull();

    isoString.mockReturnValue(REFRESH_STAMP);
    read(1).next({ ...HEALTH, version: 'fixture-refreshed' });
    read(1).complete();
    await update();
    expect(find(root, '.stamp time').getAttribute('datetime')).toBe(REFRESH_STAMP);
    expect(root.textContent).toContain('fixture-refreshed');
    expect(root.textContent).not.toContain(HEALTH.version);
    expect(root.querySelector('bx-skeleton')).toBeNull();
  });

  it('keeps the timestamp absent after refresh failure and until retry data arrives', async () => {
    isoString.mockReturnValue(INITIAL_STAMP);
    read(0).next(HEALTH);
    read(0).complete();
    await update();
    expect(find(root, '.stamp time').getAttribute('datetime')).toBe(INITIAL_STAMP);

    find<HTMLButtonElement>(root, 'bx-button.refresh button').click();
    await update();
    expect(reads).toHaveLength(2);
    expect(root.querySelector('.stamp time')).toBeNull();
    read(1).error(new Error('Fixture refresh failure'));
    await update();
    const error = find(root, 'bx-error-state');
    expect(root.querySelector('.stamp time')).toBeNull();

    const retry = find<HTMLButtonElement>(error, 'button');
    expect(retry.textContent?.trim()).toBe('Try again');
    retry.click();
    await update();
    expect(reads).toHaveLength(3);
    expect(root.querySelector('bx-skeleton')).not.toBeNull();
    expect(root.querySelector('.stamp time')).toBeNull();

    isoString.mockReturnValue(REFRESH_STAMP);
    read(2).next({ ...HEALTH, version: 'fixture-recovered' });
    read(2).complete();
    await update();
    expect(find(root, '.stamp time').getAttribute('datetime')).toBe(REFRESH_STAMP);
    expect(root.textContent).toContain('fixture-recovered');
    expect(root.textContent).not.toContain(HEALTH.version);
    expect(root.querySelector('bx-error-state, bx-skeleton')).toBeNull();
  });
});
