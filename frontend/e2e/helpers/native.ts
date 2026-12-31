/// <reference types="node" />
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { expect } from '@playwright/test';

// The native SQLite stack of `bin/dev-native.sh` seen from the tests of the mail projects (issue #265): its database
// file, its console (`bin/dev-native-console.sh`, the same environment as the stack) and its worker. Only the projects
// enabled by `E2E_NATIVE_MAIL=1` use it, so a Docker stack never meets these helpers.
export const ROOT = join(__dirname, '..', '..', '..');
export const DATABASE = join(ROOT, 'backend', 'var', 'data', 'basic.sqlite');
const LOG_DIR = join(ROOT, 'backend', 'var', 'log');

export function database(): DatabaseSync {
  if (!existsSync(DATABASE))
    throw new Error(`No native database at ${DATABASE}: start bin/dev-native.sh --detach.`);

  return new DatabaseSync(DATABASE, { timeout: 10_000 });
}

/** One statement against the stack's database; returns the rows of a query. */
export function sql(statement: string, ...parameters: SQLInputValue[]): Record<string, unknown>[] {
  const db = database();

  try {
    const prepared = db.prepare(statement);

    if (/^\s*select/i.test(statement)) return prepared.all(...parameters);
    prepared.run(...parameters);

    return [];
  } finally {
    db.close();
  }
}

export function count(statement: string, ...parameters: SQLInputValue[]): number {
  return Number(Object.values(sql(statement, ...parameters)[0] ?? {})[0] ?? 0);
}

/** Forgets every rate-limit window (R-95-12), so a test starts with the full 5/h and 3/h. */
export function resetLimits(): void {
  sql('DELETE FROM rate_limit_states');
}

/** Forget preceding journeys' mail charges once, before this journey sends mail; keep its own charges and 25/h. */
export function resetMailBudgetWindow(journeyAddresses: readonly string[]): void {
  if (journeyAddresses.length === 0)
    throw new Error('The journey must identify its mail addresses.');
  sql(
    `UPDATE mail_intent SET budgeted_at = NULL
     WHERE budgeted_at IS NOT NULL AND address NOT IN (${journeyAddresses.map(() => '?').join(', ')})`,
    ...journeyAddresses,
  );
}

export interface Budgets {
  budget_intake_per_hour: number;
  budget_queue_max: number;
  budget_mails_per_hour: number;
}

/** The budgets of the settings row (R-95-18); `setBudgets` returns the previous values for the restore. */
export function setBudgets(budgets: Partial<Budgets>): Budgets {
  const previous = sql(
    'SELECT budget_intake_per_hour, budget_queue_max, budget_mails_per_hour FROM settings',
  )[0] as unknown as Budgets;

  for (const [column, value] of Object.entries(budgets)) {
    if (!/^budget_[a-z_]+$/.test(column)) throw new Error(`not a budget column: ${column}`);
    sql(`UPDATE settings SET ${column} = ?`, value);
  }

  return previous;
}

export interface ContactMailSettings {
  confirmation: boolean | null;
  notifyOperator: boolean | null;
}

/** Contact reads JSON module preferences. Restore absent rows to let the schema supply its defaults. */
export function setContactMail(settings: ContactMailSettings): ContactMailSettings {
  const db = database();
  try {
    db.exec('BEGIN IMMEDIATE');
    const previous: ContactMailSettings = { confirmation: null, notifyOperator: null };
    for (const key of ['confirmation', 'notifyOperator'] as const) {
      const row = db
        .prepare(
          "SELECT setting_value FROM module_settings WHERE module = 'contact' AND setting_key = ?",
        )
        .get(key);
      if (row) {
        const value: unknown = JSON.parse(String(row['setting_value']));
        if (typeof value !== 'boolean') throw new Error(`Invalid contact setting: ${key}`);
        previous[key] = value;
      }
      if (settings[key] === null) {
        db.prepare("DELETE FROM module_settings WHERE module = 'contact' AND setting_key = ?").run(
          key,
        );
      } else {
        db.prepare(
          `INSERT INTO module_settings (module, setting_key, setting_value, version, updated_at)
           VALUES ('contact', ?, ?, 1, CURRENT_TIMESTAMP)
           ON CONFLICT(module, setting_key) DO UPDATE SET setting_value = excluded.setting_value`,
        ).run(key, JSON.stringify(settings[key]));
      }
    }
    db.exec('COMMIT');
    return previous;
  } finally {
    db.close();
  }
}

/** The seeded mail routing of the operator: sender and contact recipients (R-31-04). */
export function mailRouting(): { from: string; recipients: string[] } {
  const row = sql('SELECT from_address, contact_recipients FROM operators')[0] ?? {};

  return {
    from: String(row['from_address']),
    recipients: JSON.parse(String(row['contact_recipients'])) as string[],
  };
}

export const queuedMails = (): number =>
  count("SELECT COUNT(*) FROM mail_intent WHERE status = 'queued'");

/** Intents the worker has not finished yet (queued or sending). */
export const pendingMails = (): number =>
  count("SELECT COUNT(*) FROM mail_intent WHERE status IN ('queued', 'sending')");

/**
 * Processes of the backend that can serve a request at the same time on Linux: `php -S` with PHP_CLI_SERVER_WORKERS
 * forks one process per worker, the Symfony CLI runs php-fpm pool processes.
 */
export function backendServers(): number {
  return readdirSync('/proc')
    .filter(entry => /^\d+$/.test(entry))
    .map(pid => {
      try {
        return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
      } catch {
        return '';
      }
    })
    .filter(command => /^php -S |^php-fpm: pool/.test(command)).length;
}

/** Runs `bin/console` with the stack's environment and returns its output. */
export function runConsole(...args: string[]): string {
  return execFileSync(join(ROOT, 'bin', 'dev-native-console.sh'), args, { encoding: 'utf8' });
}

/** The processes of this host with their command lines (Linux `/proc`, otherwise `ps`). */
function processes(): { pid: number; command: string }[] {
  if (!existsSync('/proc')) {
    return execFileSync('ps', ['-A', '-o', 'pid=,args='], { encoding: 'utf8' })
      .split('\n')
      .map(line => /^\s*(\d+)\s+(.*)$/.exec(line))
      .filter(match => match !== null)
      .map(([, pid, command]) => ({ pid: Number(pid), command: command ?? '' }));
  }

  return readdirSync('/proc')
    .filter(entry => /^\d+$/.test(entry))
    .map(pid => {
      try {
        return {
          pid: Number(pid),
          command: readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' '),
        };
      } catch {
        return { pid: Number(pid), command: '' };
      }
    });
}

/** True while any `messenger:consume` process runs on this host (the stack's worker or one of `startWorker`). */
export function workerRunning(): boolean {
  return processes().some(({ command }) => command.includes('bin/console messenger:consume'));
}

/** The Messenger consumers themselves, without the shells that start them. */
const consumers = (): number[] =>
  processes()
    .filter(({ command }) => /(?:^|\/)php\S* bin\/console messenger:consume /.test(command))
    .map(({ pid }) => pid);

/**
 * Holds every Messenger worker for a bounded part of a journey (#1669): the stack's recycling loop
 * (bin/lib/dev-native-worker.sh) is paused with SIGSTOP so that it cannot start a worker again, and every running
 * consumer gets SIGTERM, on which Messenger finishes its current message and exits (pcntl, as in the CI job image).
 * `messenger:stop-workers` is no substitute: the stack's worker runs with --no-debug, so it reads its restart signal
 * from another cache namespace than a console call. Messages then move only through `consumeOne`. The returned
 * release continues the loop, which starts its worker five seconds later; the stack's supervisor still ends a held
 * loop on stop (it escalates to SIGKILL).
 */
export async function holdWorkers(): Promise<() => void> {
  const loops = processes()
    .filter(({ command }) => command.includes('bin/lib/dev-native-worker.sh'))
    .filter(({ command }) => !command.includes('bin/lib/dev-native-process.sh'))
    .map(({ pid }) => pid);
  const release = (): void => {
    for (const pid of loops) {
      try {
        process.kill(pid, 'SIGCONT');
      } catch {
        // the stack is gone
      }
    }
  };

  for (const pid of loops) process.kill(pid, 'SIGSTOP');
  try {
    for (const pid of consumers()) process.kill(pid, 'SIGTERM');
    await expect
      .poll(consumers, { message: 'no Messenger consumer runs', timeout: 30_000, intervals: [250] })
      .toEqual([]);
  } catch (error) {
    release();
    throw error;
  }

  return release;
}

/** While the workers are held: handles exactly one message of `async`, waiting at most 15 seconds for one. */
export function consumeOne(): void {
  expect(consumers(), 'the held workers stay held').toEqual([]);
  runConsole('messenger:consume', 'async', '--limit=1', '--time-limit=15', '--no-debug');
}

/**
 * The persona mailboxes of the native stack (#1668): their logins and the Admin mailbox password, from the private
 * state file bin/lib/dev-native.sh writes (var/dev-native.personas, also in the CI job). Never printed.
 */
export function personas(): {
  admin: string;
  editorial: string;
  contact: string;
  adminPassword: string;
} {
  const file = join(ROOT, 'var', 'dev-native.personas');

  if (!existsSync(file))
    throw new Error(
      'No persona mailboxes: var/dev-native.personas is missing (start the stack with MAIL_PERSONAS=1).',
    );
  const values = new Map(
    readFileSync(file, 'utf8')
      .split('\n')
      .map(line => /^([A-Z_]+)=(.*)$/.exec(line))
      .filter(match => match !== null)
      .map(([, key, value]) => [key, value]),
  );
  const value = (key: string): string => {
    const found = values.get(key);

    if (!found) throw new Error(`var/dev-native.personas lacks ${key}.`);

    return found;
  };

  return {
    admin: value('MAIL_PERSONA_ADMIN'),
    editorial: value('MAIL_PERSONA_EDITORIAL'),
    contact: value('MAIL_PERSONA_CONTACT'),
    adminPassword: value('MAIL_PERSONA_ADMIN_PASSWORD'),
  };
}

/** A worker of the test, in its own process group, for the receivers that `bin/dev-native.sh` consumes. */
export function startWorker(): ChildProcess {
  // its output goes to var/ next to the stack's own logs, so the log run of admin-logs (R-95-37) scans it as well
  mkdirSync(join(ROOT, 'var'), { recursive: true });
  const log = openSync(join(ROOT, 'var', 'dev-native-e2e-worker.log'), 'a', 0o600);

  try {
    return spawn(
      join(ROOT, 'bin', 'dev-native-console.sh'),
      ['messenger:consume', 'async', 'scheduler_default', '--time-limit=900'],
      { detached: true, stdio: ['ignore', log, log] },
    );
  } finally {
    closeSync(log);
  }
}

/** Waits for the owned worker and its console wrapper's process group before a retry checks for a consumer. */
export async function stopWorker(worker: ChildProcess | undefined): Promise<void> {
  if (worker?.pid === undefined) return;
  const pid = worker.pid;
  await new Promise<void>((resolve, reject) => {
    let exited = worker.exitCode !== null || worker.signalCode !== null;
    const cleanup = (): void => {
      clearTimeout(timeout);
      clearInterval(poll);
      worker.off('exit', onExit);
    };
    const failed = (error: unknown): void => {
      cleanup();
      reject(error instanceof Error ? error : new Error(`Could not stop Messenger worker ${pid}.`));
    };
    const check = (): void => {
      if (!exited) return;
      try {
        // SIGTERM may end the shell before Messenger finishes its current message.
        process.kill(-pid, 0);
      } catch (error: unknown) {
        if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
          cleanup();
          resolve();
        } else failed(error);
      }
    };
    const onExit = (): void => {
      exited = true;
      check();
    };
    const timeout = setTimeout(() => {
      failed(new Error(`Messenger worker ${pid} did not exit within 30 seconds after SIGTERM.`));
    }, 30_000);
    const poll = setInterval(check, 100);
    worker.once('exit', onExit);
    try {
      if (!exited) process.kill(-pid, 'SIGTERM');
    } catch (error: unknown) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) failed(error);
    }
    check();
  });
}

/** Sizes of the backend logs, so that `logLinesSince` reads only what a test appended. */
export function logSizes(): Map<string, number> {
  if (!existsSync(LOG_DIR)) return new Map();

  return new Map(
    readdirSync(LOG_DIR)
      .filter(name => name.endsWith('.log'))
      .map(name => [name, readFileSync(join(LOG_DIR, name)).length]),
  );
}

export function logLinesSince(sizes: Map<string, number>): string[] {
  return [...logSizes().keys()].flatMap(name =>
    readFileSync(join(LOG_DIR, name))
      .subarray(sizes.get(name) ?? 0)
      .toString('utf8')
      .split('\n'),
  );
}
