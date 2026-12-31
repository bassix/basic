import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpuUsage } from 'node:process';

// The CPU time of every case is measured and the largest case of a run is reported; nothing is enforced unless
// JEST_CPU_BUDGET_MS names a budget. CPU time is no stable measure: the largest case uses 583 ms on a quiet
// developer machine, 2,216 ms on the same machine under load (2026-11-26, load average 26), 3,857 ms on a runner
// and 10,408 ms with a cold transform cache, because the lazy compilation inside a case is charged to it.
export function requestedBudgetMs(value = process.env['JEST_CPU_BUDGET_MS']) {
  if (value === undefined || value === '') return undefined;
  const budgetMs = Number(value);
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) {
    throw new Error(
      `JEST_CPU_BUDGET_MS must be a positive number of milliseconds, got "${value}".`,
    );
  }
  return budgetMs;
}

export function measurementPath(directory, testPath) {
  return join(directory, `${createHash('sha256').update(testPath).digest('hex')}.json`);
}

export function installCpuBudget(
  { beforeEach, afterEach, expect },
  budgetMs = requestedBudgetMs(),
) {
  let started;
  let largestMs = -1;
  const directory = process.env['JEST_CPU_MEASUREMENTS'];
  beforeEach(() => {
    started = cpuUsage();
  });
  afterEach(() => {
    const used = cpuUsage(started);
    const cpuMs = (used.user + used.system) / 1_000;
    const { currentTestName: name, testPath } = expect.getState();
    if (cpuMs > largestMs) {
      largestMs = cpuMs;
      if (directory) {
        writeFileSync(
          measurementPath(directory, testPath),
          JSON.stringify({ cpuMs, name, testPath }),
        );
      }
    }
    if (budgetMs !== undefined && cpuMs > budgetMs) {
      throw new Error(
        `CPU speed budget exceeded: "${name}" used ${cpuMs.toFixed(1)} ms CPU; budget ${budgetMs} ms. ` +
          'The remedy is a lean case, not a larger budget.',
      );
    }
  });
}
