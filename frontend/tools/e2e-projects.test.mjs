import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

import ts from 'typescript';

import { E2E_GROUPS, blobFileName } from './e2e-groups.mjs';
import { countTests, listedContentModel, mergeProblems } from './e2e-report-check.mjs';
import { tempBase } from './temp-base.mjs';

// Issue 1421: a spec file that no Playwright project matches never runs, and CI stays green (silent green).
// Every *.spec.ts under frontend/e2e belongs to exactly one project across both configs. The listing enables every
// optional project
// group at once (visual, native mail, layout, demo set, media pending); `--list` loads the config and starts no browser
// or server.
// A spec that must stay manual or pending needs its own opt-in project with a reason in playwright.config.ts, not an
// exclusion here.
const root = fileURLToPath(new URL('..', import.meta.url));
const e2e = join(root, 'e2e');

function specFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return specFiles(path);
    return entry.name.endsWith('.spec.ts') ? [relative(e2e, path)] : [];
  });
}

function projectsPerFile(config) {
  const out = execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/@playwright/test/cli.js'),
      'test',
      '-c',
      join(e2e, config),
      '--list',
      '--reporter=json',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        E2E_VISUAL: '1',
        E2E_NATIVE_MAIL: '1',
        E2E_LAYOUT: '1',
        E2E_DEMO_SET: '1',
        E2E_CONTENT_MODEL: 'v4',
        E2E_COMMENTS: '1',
        E2E_LIST_STARTER_DEMO: '1',
        CI: '',
      },
    },
  );
  const found = new Map();
  const walk = suite => {
    for (const spec of suite.specs ?? []) {
      // Reporter paths are relative to each config's testDir (Gate uses e2e/gate).
      const file = config === 'playwright.gate.config.ts' ? `gate/${spec.file}` : spec.file;
      const projects = found.get(file) ?? new Set();
      for (const test of spec.tests) projects.add(`${config}:${test.projectName}`);
      found.set(file, projects);
    }
    (suite.suites ?? []).forEach(walk);
  };
  JSON.parse(out).suites.forEach(walk);
  return found;
}

export function problems(files, found) {
  return files.flatMap(file => {
    const projects = [...(found.get(file) ?? [])];
    if (projects.length === 0)
      return [`${file}: matched by no Playwright project, it would never run`];
    if (projects.length > 1)
      return [`${file}: matched by several projects (${projects.sort().join(', ')})`];
    return [];
  });
}

it('every e2e spec file belongs to exactly one Playwright project', () => {
  const files = specFiles(e2e);
  assert.notEqual(files.length, 0, 'the spec discovery found no e2e specs');
  const found = new Map();
  for (const config of ['playwright.config.ts', 'playwright.gate.config.ts']) {
    for (const [file, projects] of projectsPerFile(config)) {
      found.set(file, new Set([...(found.get(file) ?? []), ...projects]));
    }
  }
  assert.deepEqual(problems(files, found), []);
});

it('lists the style guide without generated tokens and loads JSON only when executing its assertions', () => {
  const dir = mkdtempSync(join(tempBase(), 'styleguide-list-'));
  try {
    mkdirSync(join(dir, 'e2e/public'), { recursive: true });
    mkdirSync(join(dir, 'libs'));
    cpSync(join(e2e, 'public/styleguide.spec.ts'), join(dir, 'e2e/public/styleguide.spec.ts'));
    cpSync(join(e2e, 'helpers'), join(dir, 'e2e/helpers'), { recursive: true });
    // The enabled languages of the run (issue 2156): a tree without libs/project/site.ts has the starter's seven.
    mkdirSync(join(dir, 'tools'));
    for (const file of ['e2e-locales.mjs', 'site-locales.mjs', 'public-translations.mjs'])
      cpSync(join(root, 'tools', file), join(dir, 'tools', file));
    symlinkSync(join(root, 'libs/core'), join(dir, 'libs/core'), 'dir');
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
    writeFileSync(
      join(dir, 'playwright.config.cjs'),
      'module.exports = { testDir: "./e2e/public" };\n',
    );
    const report = execFileSync(
      process.execPath,
      [
        join(root, 'node_modules/@playwright/test/cli.js'),
        'test',
        '-c',
        join(dir, 'playwright.config.cjs'),
        '--list',
        '--reporter=json',
      ],
      { cwd: dir, encoding: 'utf8', env: { ...process.env, CI: '1' } },
    );
    assert.ok(countTests(JSON.parse(report)) > 0, 'the report must discover the style guide cases');
    mkdirSync(join(dir, 'libs/project/basics-generated'), { recursive: true });
    const data = { presets: [], type: [{ name: 'reading', size: '1rem', mobileSize: '0.9rem' }] };
    writeFileSync(
      join(dir, 'libs/project/basics-generated/styleguide-data.json'),
      JSON.stringify(data),
    );
    const helper = pathToFileURL(join(dir, 'e2e/helpers/styleguide-tokens.ts')).href;
    const loaded = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { styleguideTokens } = await import(${JSON.stringify(helper)}); console.log(JSON.stringify(await styleguideTokens()));`,
      ],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.deepEqual(JSON.parse(loaded), data);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('the guard names a stray spec and a doubly matched one', () => {
  const found = new Map([['public/b.spec.ts', new Set(['website', 'layout'])]]);
  assert.deepEqual(problems(['public/a.spec.ts', 'public/b.spec.ts'], found), [
    'public/a.spec.ts: matched by no Playwright project, it would never run',
    'public/b.spec.ts: matched by several projects (layout, website)',
  ]);
});

// Issue 1838: the full native run is split into the jobs of tools/e2e-groups.mjs (E2E_GROUP). Playwright
// runs the dependency projects of a selected project in full, so a group that kept a dependency on another
// group's project would run its cases twice and a project in no group would never run. The cases of all
// groups, listed one group at a time as the CI jobs do, are the cases of the whole suite: the same number,
// every case exactly once.
function caseIds(group, customerArea = false) {
  const out = execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/@playwright/test/cli.js'),
      'test',
      '-c',
      join(e2e, 'playwright.config.ts'),
      '--list',
      '--reporter=json',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      // The environment of the CI jobs (docs/ci.md): native mail on, no visual references, no demo set.
      env: {
        ...process.env,
        E2E_NATIVE_MAIL: '1',
        E2E_VISUAL: '',
        E2E_LAYOUT: '',
        E2E_DEMO_SET: '',
        E2E_CONTENT_MODEL: 'v4',
        CI: '1',
        E2E_GROUP: group,
        E2E_CUSTOMER_AREA: customerArea ? '1' : '',
        APP_MODULES_AVAILABLE: customerArea ? 'customer_account' : '',
      },
    },
  );
  const ids = [];
  const walk = suite => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests)
        ids.push(`${test.projectName} | ${spec.file}:${spec.line} | ${spec.title}`);
    }
    (suite.suites ?? []).forEach(walk);
  };
  JSON.parse(out).suites.forEach(walk);
  return ids;
}

function tally(ids) {
  const count = new Map();
  for (const id of ids) count.set(id, (count.get(id) ?? 0) + 1);
  return count;
}

// A title may repeat inside the suite (a loop over equal values): each id is compared with its own count.
export function splitProblems(whole, perGroup) {
  const all = Object.values(perGroup).flat();
  const jobs = tally(all);
  const suite = tally(whole);
  const sum =
    all.length === whole.length
      ? []
      : [`the jobs list ${all.length} cases, the whole suite ${whole.length}`];
  const differ = [...new Set([...jobs.keys(), ...suite.keys()])].sort().flatMap(id => {
    const inJobs = jobs.get(id) ?? 0;
    const inSuite = suite.get(id) ?? 0;
    if (inJobs === inSuite) return [];
    if (inJobs === 0) return [`in no job: ${id}`];
    if (inSuite === 0) return [`only in a job, not in the whole suite: ${id}`];
    return [`${inJobs} times in the jobs, ${inSuite} in the suite: ${id}`];
  });
  return [...sum, ...differ];
}

it('the jobs of the full run together list every case of the suite exactly once', () => {
  const whole = caseIds('');
  const perGroup = Object.fromEntries(
    Object.keys(E2E_GROUPS).map(group => [group, caseIds(group)]),
  );
  assert.notEqual(whole.length, 0, 'the whole suite lists no case');
  for (const [group, ids] of Object.entries(perGroup))
    assert.notEqual(ids.length, 0, `the group ${group} lists no case`);
  assert.deepEqual(splitProblems(whole, perGroup), []);
  const customers = perGroup.admin.filter(id => id.includes(' | native/customer-'));
  const legacy = ' | native/customer-account.spec.ts:';
  assert.equal(
    customers.some(id => id.includes(legacy)),
    !existsSync(join(root, '..', '.starter.lock')),
  );
  const area = caseIds('admin', true);
  for (const name of ['people', 'cookies'])
    assert.ok(area.some(id => id.includes(` | native/customer-${name}.spec.ts:`)));
  assert.deepEqual(area.sort(), customers.filter(id => !id.includes(legacy)).sort());
  // A project belongs to one group only.
  const groups = Object.entries(E2E_GROUPS);
  for (const [name, members] of groups) {
    for (const project of members) {
      assert.deepEqual(
        groups.filter(([, other]) => other.includes(project)).map(([group]) => group),
        [name],
        `project ${project}`,
      );
    }
  }
});

it('the split guard names a case run twice, a case in no job and the count', () => {
  assert.deepEqual(splitProblems(['a', 'b', 'c'], { one: ['a', 'b'], two: ['b', 'x'] }), [
    'the jobs list 4 cases, the whole suite 3',
    '2 times in the jobs, 1 in the suite: b',
    'in no job: c',
    'only in a job, not in the whole suite: x',
  ]);
});

// Issue 1838: the jobs upload into one folder, so their blob reports need distinct names, and the merged report must
// hold the whole suite.
it('every job writes a blob report of its own name and the merge check names a missing group', () => {
  const names = Object.keys(E2E_GROUPS).map(blobFileName);
  assert.equal(new Set(names).size, names.length, `blob names: ${names.join(', ')}`);
  assert.ok(names.every(name => name.endsWith('.zip')));
  assert.notEqual(blobFileName(undefined), blobFileName('admin'));
  assert.deepEqual(mergeProblems(336, 336), []);
  assert.equal(mergeProblems(115, 336).length, 1);
  assert.equal(
    countTests({ suites: [{ specs: [{ tests: [1, 2] }], suites: [{ specs: [{ tests: [3] }] }] }] }),
    3,
  );
});

it('only a skipped content-v4 job drops its cases from the suite the report compares with (#2136)', () => {
  assert.equal(listedContentModel({}), 'v4');
  assert.equal(listedContentModel({ E2E_CONTENT_V4_RAN: 'true' }), 'v4');
  assert.equal(listedContentModel({ E2E_CONTENT_V4_RAN: 'false' }), '');
});

for (const concurrentEdit of [false, true]) {
  it(`an interrupted dashboard journey never writes existing posts (concurrent edit: ${concurrentEdit})`, async () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`CREATE TABLE blog_post (id TEXT, kind TEXT, trashed INTEGER);
        CREATE TABLE app_user (email TEXT);
        INSERT INTO blog_post VALUES ('active', 'post', 0), ('trashed', 'post', 1);
        INSERT INTO app_user VALUES ('dashboard@example.invalid');`);
      const require = createRequire(import.meta.url);
      const { expect } = require('@playwright/test');
      const statements = [];
      let journey;
      let signedIn = false;
      const test = (_name, run) => {
        journey = run;
      };
      test.setTimeout = value => assert.equal(value, 90_000);
      const sql = (statement, ...parameters) => {
        statements.push(statement);
        const query = db.prepare(statement);
        if (/^\s*select/i.test(statement)) return query.all(...parameters);
        query.run(...parameters);
        return [];
      };
      // Execute the real journey, but interrupt sign-in before it can create any data.
      // The concurrent actor changes both trash states; cleanup must never undo either action.
      runInNewContext(
        ts.transpileModule(readFileSync(join(e2e, 'native/content-v4-dashboard.spec.ts'), 'utf8'), {
          compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText,
        {
          exports: {},
          URL,
          Intl,
          require: name => {
            if (name === '@playwright/test') return { expect };
            if (name === '../helpers/browser') return { test };
            if (name === '../helpers/managed-pages') return {};
            if (name === '../helpers/native') return { sql, resetLimits() {} };
            if (name === '../helpers/real-admin')
              return {
                REAL_ADMIN: 'http://localhost/admin/',
                SITE_ORIGIN: 'http://localhost',
                RUN: 'unit',
                createAdmin: () => ({ email: 'dashboard@example.invalid' }),
                signIn: async () => {
                  signedIn = true;
                  if (concurrentEdit) db.exec('UPDATE blog_post SET trashed = 1 - trashed');
                  throw new Error('Interrupted sign-in');
                },
              };
            throw new Error(`Unexpected dependency: ${name}`);
          },
        },
      );
      assert.equal(typeof journey, 'function');
      await assert.rejects(journey({ page: {} }));
      assert.equal(signedIn, true);
      assert.deepEqual(
        db
          .prepare('SELECT * FROM blog_post ORDER BY id')
          .all()
          .map(row => ({ ...row })),
        [
          { id: 'active', kind: 'post', trashed: concurrentEdit ? 1 : 0 },
          { id: 'trashed', kind: 'post', trashed: concurrentEdit ? 0 : 1 },
        ],
      );
      assert.deepEqual(
        statements.filter(statement => !/^\s*select/i.test(statement)),
        ['DELETE FROM app_user WHERE email = ?'],
      );
      assert.deepEqual(db.prepare('SELECT * FROM app_user').all(), []);
    } finally {
      db.close();
    }
  });
}

// The native helpers are also loaded by Playwright as CommonJS, where __dirname is supplied by its loader.
async function workerHelpers() {
  const directory = Object.getOwnPropertyDescriptor(globalThis, '__dirname');
  Object.defineProperty(globalThis, '__dirname', {
    configurable: true,
    value: join(root, 'e2e', 'helpers'),
  });
  try {
    return await import('../e2e/helpers/native.ts');
  } finally {
    if (directory) Object.defineProperty(globalThis, '__dirname', directory);
    else delete globalThis.__dirname;
  }
}

it('a fresh mail window forgets only preceding journeys charges and keeps the production budget', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE mail_intent (id TEXT, address TEXT, occasion TEXT, status TEXT, budgeted_at TEXT);
      CREATE TABLE settings (budget_mails_per_hour INTEGER);
      INSERT INTO settings VALUES (25);
      INSERT INTO mail_intent VALUES
        ('prior-sent', 'prior@example.invalid', 'contact', 'sent', '2031-01-01 12:00:00'),
        ('prior-failed', 'failed@example.invalid', 'account-confirm', 'failed', '2031-01-01 12:01:00'),
        ('own', 'journey@example.invalid', 'account-confirm', 'sent', '2031-01-01 12:02:00'),
        ('queued', 'queued@example.invalid', 'contact', 'queued', NULL);`);
    const before = db.prepare('SELECT * FROM mail_intent ORDER BY id').all();
    const require = createRequire(import.meta.url);
    const exports = {};
    // Load the real helper against this in-memory database; never open or change a running native stack.
    runInNewContext(
      ts.transpileModule(readFileSync(join(e2e, 'helpers/native.ts'), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText,
      {
        exports,
        __dirname: join(e2e, 'helpers'),
        require: name => {
          if (name === 'node:fs') return { ...require(name), existsSync: () => true };
          if (name === 'node:sqlite')
            return {
              DatabaseSync: class {
                prepare(statement) {
                  return db.prepare(statement);
                }
                close() {}
              },
            };
          return require(name);
        },
      },
    );
    exports.resetMailBudgetWindow(['journey@example.invalid']);
    const expected = before.map(row => ({
      ...row,
      budgeted_at: row.id.startsWith('prior-') ? null : row.budgeted_at,
    }));
    assert.deepEqual(
      db
        .prepare('SELECT * FROM mail_intent ORDER BY id')
        .all()
        .map(row => ({ ...row })),
      expected,
    );
    assert.equal(
      db.prepare('SELECT budget_mails_per_hour FROM settings').get().budget_mails_per_hour,
      25,
    );
    assert.throws(
      () => exports.resetMailBudgetWindow([]),
      /journey must identify its mail addresses/,
    );
  } finally {
    db.close();
  }
});

it('native worker cleanup waits for exit before the retry can start another consumer', async t => {
  const { stopWorker } = await workerHelpers();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let groupRunning = true;
  const kill = t.mock.method(process, 'kill', () => {
    if (!groupRunning) throw Object.assign(new Error('already gone'), { code: 'ESRCH' });
    return true;
  });
  const worker = Object.assign(new EventEmitter(), {
    pid: 12345,
    exitCode: null,
    signalCode: null,
  });
  let retryStarted = false;
  const retry = (async () => {
    await stopWorker(worker);
    retryStarted = true;
  })();
  await Promise.resolve();
  assert.equal(retryStarted, false);
  assert.deepEqual(
    kill.mock.calls.map(call => call.arguments),
    [[-12345, 'SIGTERM']],
  );
  worker.signalCode = 'SIGTERM';
  worker.emit('exit', null, 'SIGTERM');
  await Promise.resolve();
  assert.equal(
    retryStarted,
    false,
    'the console shell has exited but its consumer is still running',
  );
  groupRunning = false;
  t.mock.timers.tick(100);
  await retry;
  assert.equal(retryStarted, true);
  assert.equal(worker.listenerCount('exit'), 0);
  // An absent worker (stack consumer reused or startup failed) and both kinds of exit need no signal or wait.
  await stopWorker(undefined);
  await stopWorker(Object.assign(new EventEmitter(), { exitCode: null, signalCode: null }));
  await stopWorker(worker);
  await stopWorker(
    Object.assign(new EventEmitter(), { pid: 12346, exitCode: 0, signalCode: null }),
  );
  assert.equal(kill.mock.calls.filter(call => call.arguments[1] === 'SIGTERM').length, 1);
});

it('native worker cleanup fails clearly after its bounded wait and removes its exit listener', async t => {
  const { stopWorker } = await workerHelpers();
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  t.mock.method(process, 'kill', () => true);
  const worker = Object.assign(new EventEmitter(), {
    pid: 12345,
    exitCode: null,
    signalCode: null,
  });
  const stopped = assert.rejects(
    stopWorker(worker),
    /Messenger worker 12345 did not exit within 30 seconds/,
  );
  t.mock.timers.tick(30_000);
  await stopped;
  assert.equal(worker.listenerCount('exit'), 0);
});

it('native worker cleanup still awaits a queued exit after ESRCH and reports other signal errors', async t => {
  const { stopWorker } = await workerHelpers();
  const worker = Object.assign(new EventEmitter(), {
    pid: 12345,
    exitCode: null,
    signalCode: null,
  });
  const kill = t.mock.method(process, 'kill', () => {
    throw Object.assign(new Error('already gone'), { code: 'ESRCH' });
  });
  const stopped = stopWorker(worker);
  assert.equal(worker.listenerCount('exit'), 1);
  worker.emit('exit', 0);
  await stopped;
  kill.mock.mockImplementation(() => {
    throw Object.assign(new Error('signal denied'), { code: 'EPERM' });
  });
  await assert.rejects(stopWorker(worker), /signal denied/);
  assert.equal(worker.listenerCount('exit'), 0);
});
