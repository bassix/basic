import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { installCpuBudget, requestedBudgetMs } from './jest-cpu-budget.mjs';
import { cgroupDirectories, cgroupLines } from './jest-cpu-reporter.mjs';

test('CPU budget fails a spinning case, accepts a two-second stall and reports the shard maximum', () => {
  // Jest never crawls node_modules, even when the sandbox's temporary directory lives there.
  const directory = mkdtempSync(fileURLToPath(new URL('./jest-budget-fixture-', import.meta.url)));
  const previousDirectory = process.env['JEST_CPU_MEASUREMENTS'];
  try {
    const budgetModule = new URL('./jest-cpu-budget.mjs', import.meta.url).href;
    writeFileSync(
      join(directory, 'setup.mjs'),
      `
      import { installCpuBudget } from ${JSON.stringify(budgetModule)};
      installCpuBudget({ beforeEach, afterEach, expect }, 100);
    `,
    );
    writeFileSync(
      join(directory, 'burn.test.mjs'),
      `
      import { cpuUsage } from 'node:process';
      test('burns CPU', () => {
        const start = cpuUsage();
        let used;
        do { used = cpuUsage(start); } while (used.user + used.system <= 150_000);
        expect(used.user + used.system).toBeGreaterThan(150_000);
      });
    `,
    );
    writeFileSync(
      join(directory, 'stall.test.mjs'),
      `
      import { setTimeout } from 'node:timers/promises';
      test('waits without CPU', async () => {
        await setTimeout(2_000);
        expect(true).toBe(true);
      });
    `,
    );
    const config = {
      rootDir: directory,
      testEnvironment: 'node',
      testPathIgnorePatterns: [],
      transform: {},
      setupFilesAfterEnv: [join(directory, 'setup.mjs')],
      reporters: ['default', fileURLToPath(new URL('./jest-cpu-reporter.mjs', import.meta.url))],
    };
    const result = spawnSync(
      process.execPath,
      [
        '--experimental-vm-modules',
        fileURLToPath(new URL('../node_modules/jest/bin/jest.js', import.meta.url)),
        '--config',
        JSON.stringify(config),
        '--runInBand',
        '--shard=1/1',
        '--json',
        '--no-cache',
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, CI: 'true', TMPDIR: directory },
      },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.notEqual(result.stdout, '', result.stderr);
    const results = JSON.parse(result.stdout).testResults.flatMap(suite => suite.assertionResults);
    assert.equal(results.find(item => item.title === 'waits without CPU')?.status, 'passed');
    const burn = results.find(item => item.title === 'burns CPU');
    assert.equal(burn?.status, 'failed');
    assert.match(burn.failureMessages.join('\n'), /"burns CPU" used [\d.]+ ms CPU; budget 100 ms/);
    assert.match(burn.failureMessages.join('\n'), /The remedy is a lean case, not a larger budget/);
    assert.match(result.stderr, /Jest workers: 1/);
    assert.match(result.stderr, /Jest largest case CPU 1\/1: [\d.]+ ms; "burns CPU"/);
    assert.equal(
      readdirSync(directory).some(name => name.startsWith('jest-cpu-')),
      false,
    );
    assert.equal(process.env['JEST_CPU_MEASUREMENTS'], previousDirectory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the budget is measured without a limit unless JEST_CPU_BUDGET_MS or the caller names one', () => {
  const previous = process.env['JEST_CPU_BUDGET_MS'];
  const burn = milliseconds => {
    const start = process.cpuUsage();
    let used;
    do used = process.cpuUsage(start);
    while (used.user + used.system <= milliseconds * 1_000);
  };
  const run = (requested, budget) => {
    if (requested === undefined) delete process.env['JEST_CPU_BUDGET_MS'];
    else process.env['JEST_CPU_BUDGET_MS'] = requested;
    const hooks = {};
    const expect = { getState: () => ({ currentTestName: 'spins', testPath: '/spec.ts' }) };
    const install = {
      beforeEach: hook => (hooks.before = hook),
      afterEach: hook => (hooks.after = hook),
      expect,
    };
    if (budget === undefined) installCpuBudget(install);
    else installCpuBudget(install, budget);
    hooks.before();
    burn(30);
    hooks.after();
  };
  try {
    assert.doesNotThrow(() => run(undefined));
    assert.doesNotThrow(() => run(''));
    assert.throws(() => run('10'), /"spins" used [\d.]+ ms CPU; budget 10 ms/);
    assert.throws(() => run(undefined, 10), /The remedy is a lean case, not a larger budget/);
    assert.throws(() => run('fast'), /JEST_CPU_BUDGET_MS must be a positive number/);
    assert.equal(requestedBudgetMs('1500'), 1_500);
  } finally {
    if (previous === undefined) delete process.env['JEST_CPU_BUDGET_MS'];
    else process.env['JEST_CPU_BUDGET_MS'] = previous;
  }
});

test('CI hang detector is 30 seconds, local stays 5 seconds, and the budget is installed globally', async () => {
  const previous = process.env['CI'];
  try {
    for (const [ci, expected] of [
      ['true', 30_000],
      ['', 5_000],
    ]) {
      process.env['CI'] = ci;
      const { default: config } = await import(`../jest.config.mjs?cpu-budget-ci=${ci}`);
      assert.equal(config.testTimeout, expected);
      assert.ok(config.setupFilesAfterEnv.includes('<rootDir>/setup-jest.ts'));
      assert.ok(config.reporters.includes('<rootDir>/tools/jest-cpu-reporter.mjs'));
    }
  } finally {
    if (previous === undefined) delete process.env['CI'];
    else process.env['CI'] = previous;
  }
});

test('cgroup diagnostics support container namespaces and skip missing files silently', () => {
  const files = new Map([
    ['/proc/self/cgroup', '0::/runner/job\n'],
    ['/sys/fs/cgroup/runner/job/cpu.max', '200000 100000\n'],
    ['/sys/fs/cgroup/runner/job/cpu.stat', 'usage_usec 100\nnr_throttled 3\nthrottled_usec 42\n'],
    ['/sys/fs/cgroup/runner/job/memory.events', 'low 0\noom 1\noom_kill 0\n'],
  ]);
  const read = path => {
    if (!files.has(path)) throw new Error('missing file');
    return files.get(path);
  };
  assert.deepEqual(cgroupDirectories(read), ['/sys/fs/cgroup', '/sys/fs/cgroup/runner/job']);
  assert.deepEqual(cgroupLines(['cpu.max', 'cpu.stat', 'memory.events'], read), [
    'Jest cpu.max: 200000 100000 (/sys/fs/cgroup/runner/job)',
    'Jest cpu.stat: nr_throttled 3, throttled_usec 42 (/sys/fs/cgroup/runner/job)',
    'Jest memory.events: low 0, oom 1, oom_kill 0 (/sys/fs/cgroup/runner/job)',
  ]);
  files.clear();
  assert.deepEqual(cgroupLines(['cpu.max', 'cpu.stat', 'memory.events'], read), []);
  files.set('/proc/self/cgroup', '0::/\n');
  assert.deepEqual(cgroupDirectories(read), ['/sys/fs/cgroup']);
});
