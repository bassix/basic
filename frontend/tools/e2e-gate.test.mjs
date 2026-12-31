import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { it } from 'node:test';
import { clearTimeout, setTimeout } from 'node:timers';
import { URL, fileURLToPath } from 'node:url';
import { inspect } from 'node:util';

import ts from 'typescript';

import {
  withGateFinalizer,
  gateCleanupLedger,
  gateBrowserAudit,
  requireGateMedia,
  withGateMediaPublication,
  withGateAccount,
  withGateNewsletterCleanup,
  withGateEntries,
  withTermsRestore,
  waitForContactDelivery,
} from '../e2e/gate/fixtures.ts';
import { expectHomeContent } from '../e2e/gate/home-content.ts';
import { newsletterConfirmationLink } from '../e2e/gate/newsletter-link.ts';
import {
  includeAdminModuleRoute,
  requireModules,
  withActiveModule,
} from '../e2e/helpers/modules.ts';
import { inbox } from '../e2e/helpers/smtp4dev.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const cli = fileURLToPath(new URL('../node_modules/@playwright/test/cli.js', import.meta.url));
const configPath = fileURLToPath(new URL('../e2e/playwright.gate.config.ts', import.meta.url));
const args = [cli, 'test', '-c', configPath, '--list', '--reporter=json'];
// Discovery must be inert even when native SQLite, SMTP and process helpers are imported.
const guard = `data:text/javascript,${encodeURIComponent(`
  import sqlite from 'node:sqlite';
  import child from 'node:child_process';
  import net from 'node:net';
  import http from 'node:http';
  import https from 'node:https';
  import { syncBuiltinESMExports } from 'node:module';
  const refuse = () => { throw new Error('Gate discovery attempted database/network/process I/O'); };
  sqlite.DatabaseSync = new Proxy(sqlite.DatabaseSync, { construct: refuse });
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) child[name] = refuse;
  net.Socket.prototype.connect = refuse;
  for (const module of [http, https]) { module.request = refuse; module.get = refuse; }
  globalThis.fetch = refuse;
  syncBuiltinESMExports();
`)}`;

it('G1 checks the configured home even when another variant renders successfully', () => {
  const site = { blog: { paths: { en: '/en/blog' } } };
  const sections = '<bx-content-section></bx-content-section>'.repeat(3);
  const copied =
    '<bx-start-page>' +
    sections +
    ['/en/blog', '/en/contact', '/admin/login?lang=en']
      .map(path => `<bx-tile><a href="${path}"></a></bx-tile>`)
      .join('') +
    '</bx-start-page>';
  const managed =
    '<bx-managed-page><bx-blocks><p>Welcome to our website.</p></bx-blocks></bx-managed-page>';
  const presentation =
    '<bx-starter-start-page>' +
    sections +
    '<a class="action" href="/admin/login?lang=en"></a>'.repeat(2) +
    '<a class="action secondary" href="/en#how-it-fits"></a></bx-starter-start-page>';

  for (const model of [undefined, 'v3', 'v4']) {
    assert.equal(expectHomeContent(presentation, true, model, site), 'presentation');
    assert.throws(() => expectHomeContent(presentation, false, model, site));
  }
  for (const model of ['', 'v33']) {
    assert.throws(() => expectHomeContent(copied, false, model, site), /E2E_CONTENT_MODEL.*v3.*v4/);
    assert.throws(
      () => expectHomeContent(presentation, true, model, site),
      /E2E_CONTENT_MODEL.*v3.*v4/,
    );
  }
  assert.equal(expectHomeContent(copied, false, undefined, site), 'copied');
  assert.equal(expectHomeContent(copied, false, 'v3', site), 'copied');
  assert.equal(expectHomeContent(managed, false, 'v4', site), 'managed');
  assert.throws(() => expectHomeContent(copied, false, 'v4', site));
  assert.throws(() => expectHomeContent(managed, false, 'v3', site));
  const withPresentation = copied + '<bx-starter-start-page></bx-starter-start-page>';
  const missingSection = copied.replace('<bx-content-section></bx-content-section>', '');
  assert.throws(() => expectHomeContent(withPresentation, false, 'v3', site));
  assert.throws(() => expectHomeContent(missingSection, false, 'v3', site));
  assert.throws(() =>
    expectHomeContent(copied.replace('/admin/login?lang=en', '/admin'), false, 'v3', site),
  );
  const wrongLogin = copied.replace('/admin/login?lang=en', '/en/login');
  assert.throws(() => expectHomeContent(wrongLogin, false, 'v3', site));
  const missingManagedPage = managed.replaceAll('bx-managed-page', 'div');
  const withTile = managed + '<bx-tile></bx-tile>';
  assert.throws(() => expectHomeContent(missingManagedPage, false, 'v4', site));
  assert.throws(() => expectHomeContent(withTile, false, 'v4', site));
  assert.throws(() => expectHomeContent(managed.replace('Welcome', 'Missing'), false, 'v4', site));
});

it('G1 takes the Blog tile from the settings of the site', () => {
  const home = paths =>
    '<bx-start-page>' +
    '<bx-content-section></bx-content-section>'.repeat(3) +
    paths
      .map(path => `<bx-tile>${path === null ? '' : `<a href="${path}"></a>`}</bx-tile>`)
      .join('') +
    '</bx-start-page>';
  const others = ['/en/contact', '/admin/login?lang=en'];
  const check = (paths, site) => expectHomeContent(home(paths), false, 'v3', site);
  const withBlog = { blog: { paths: { de: '/de/aktuelles', en: '/en/news' } } };

  assert.equal(check(['/en/news', ...others], withBlog), 'copied');
  for (const site of [{}, { blog: null }, { blog: {} }, { blog: { paths: { de: '/de/blog' } } }]) {
    assert.equal(check(others, site), 'copied');
    // a tile whose listing the site does not have in this language
    assert.throws(() => check(['/en/blog', ...others], site));
    // a tile without a target, and a missing one
    assert.throws(() => check([null, ...others], site));
    assert.throws(() => check(others.slice(0, 1), site));
  }
  // the listing exists, its tile is missing, leads elsewhere or nowhere
  assert.throws(() => check(others, withBlog));
  assert.throws(() => check(['/en/blog', ...others], withBlog));
  assert.throws(() => check([null, ...others], withBlog));
});

it('uses the live site module list and only skips in a build-out', async () => {
  const calls = [];
  let status = 200;
  let payload = { modules: ['statistics'] };
  const request = {
    get(url, options) {
      calls.push({ url, options });
      return { status: () => status, json: () => payload };
    },
  };
  const skipped = [];
  const info = {
    project: { use: { baseURL: 'https://site.example' } },
    config: { metadata: { buildOut: true } },
    skip: (...args) => skipped.push(args),
  };
  await requireModules(request, info, ['statistics']);
  assert.deepEqual(calls, [{ url: 'https://site.example/api/site', options: { maxRedirects: 0 } }]);
  assert.deepEqual(skipped, []);
  await requireModules(request, info, ['newsletter']);
  assert.deepEqual(skipped, [[true, 'module unavailable: newsletter']]);

  info.config.metadata.buildOut = false;
  await assert.rejects(requireModules(request, info, ['newsletter']), {
    message: 'Starter coverage: module unavailable: newsletter',
  });
  info.config.metadata.buildOut = true;
  status = 403;
  await assert.rejects(requireModules(request, info, ['newsletter']), /HTTP 403/);
  status = 200;
  payload = { modules: [null] };
  await assert.rejects(requireModules(request, info, ['newsletter']), /Invalid module list/);
  assert.equal(skipped.length, 1);
});

it('activates available Customers even when off and restores the switch after a failed assertion', async () => {
  const info = { config: { metadata: { buildOut: false } } };
  const origin = 'https://site.example';
  const state = { id: 'customers', available: true, active: false };
  const writes = [];
  const api = {
    get(url, options) {
      assert.equal(url, origin + '/api/admin/modules');
      assert.deepEqual(options, { maxRedirects: 0 });
      return { status: () => 200, json: () => [state] };
    },
    put(url, { data }) {
      assert.equal(url, origin + '/api/admin/modules/customers');
      assert.equal(data.confirmed, true);
      writes.push(data.active);
      return { status: () => 200 };
    },
  };
  await assert.rejects(
    withActiveModule(api, origin, info, 'customers', async available => {
      assert.equal(available, true);
      assert.deepEqual(writes, [true]);
      throw new Error('Sidebar assertion failed');
    }),
    /Sidebar assertion failed/,
  );
  assert.deepEqual(writes, [true, false]);

  state.available = false;
  await assert.rejects(
    withActiveModule(api, origin, info, 'customers', async () => {
      assert.fail('Starter must fail if Customers is unavailable');
    }),
    /Starter coverage: module unavailable: customers/,
  );
  info.config.metadata.buildOut = true;
  await withActiveModule(api, origin, info, 'customers', async available => {
    assert.equal(available, false);
  });
  assert.deepEqual(writes, [true, false]);
});

it('keeps shared routes in an admin sweep when Newsletter or Blog is off', () => {
  const info = { config: { metadata: { buildOut: true } } };
  const routes = [
    'content/:id',
    'content/tags',
    'content/posts',
    'email/outbox/:id',
    'newsletter/campaigns/:id',
  ];
  assert.deepEqual(
    routes.filter(route => includeAdminModuleRoute(route, [], info)),
    ['content/:id', 'email/outbox/:id'],
  );
  assert.deepEqual(
    routes.filter(route => includeAdminModuleRoute(route, ['blog', 'newsletter'], info)),
    routes,
  );
  info.config.metadata.buildOut = false;
  assert.throws(
    () => includeAdminModuleRoute('content/tags', [], info),
    /Starter coverage: module unavailable: blog/,
  );
});

it('isolated Gate config lists exactly its implemented contracts without servers or artifacts', async () => {
  const previous = { ...process.env };
  const fixture = mkdtempSync(resolve(root, 'tools/gate-fixture-'));
  process.env.PWTEST_CACHE_DIR = resolve(fixture, 'transform');
  const directory = Object.getOwnPropertyDescriptor(globalThis, '__dirname');
  Object.defineProperty(globalThis, '__dirname', {
    configurable: true,
    value: fileURLToPath(new URL('../e2e/', import.meta.url)),
  });
  try {
    for (const key of Object.keys(process.env)) {
      if (
        key.includes('EVIDENCE') ||
        ['PWDEBUG', 'PW_TEST_TRACE', 'E2E_GATE_ACTIVATE'].includes(key)
      ) {
        delete process.env[key];
      }
    }
    // These normally enable servers and dependency projects. Gate must ignore them.
    Object.assign(process.env, { E2E_NATIVE_MAIL: '1', E2E_LAYOUT: '1', E2E_VISUAL: '1', CI: '1' });
    const {
      default: config,
      manifest,
      validateManifest,
      validateGateCases,
      gateStartup,
      GATE_STARTUP_ESTIMATE_MS,
      GATE_WALL_CLOCK_MS,
    } = await import('../e2e/playwright.gate.config.ts?offline');
    const checkConfig = value => {
      assert.equal(value.timeout, 30_000);
      assert.deepEqual(value.expect, { timeout: 5_000 });
      assert.equal(value.retries, 0);
    };
    checkConfig(config);
    assert.equal(gateStartup.startupMeasured, false);
    assert.equal(GATE_STARTUP_ESTIMATE_MS, 140_000);
    const boundary = structuredClone(manifest);
    boundary[0].budgetMs +=
      GATE_WALL_CLOCK_MS -
      GATE_STARTUP_ESTIMATE_MS -
      boundary.reduce((sum, entry) => sum + entry.budgetMs, 0);
    assert.doesNotThrow(() => validateManifest(boundary));
    boundary[0].budgetMs++;
    assert.throws(() => validateManifest(boundary), /wall-clock remainder/);
    assert.equal(
      manifest.reduce((sum, entry) => sum + entry.budgetMs, 0),
      160_000,
    );
    assert.equal(manifest.find(entry => entry.ids.includes('G5')).budgetMs, 30_000);
    assert.equal(manifest.find(entry => entry.ids.includes('G7')).budgetMs, 45_000);
    assert.deepEqual(
      manifest.filter(entry => entry.module).map(entry => [entry.ids, entry.module]),
      [
        [['G5'], 'contact'],
        [['G9'], 'newsletter'],
      ],
    );
    assert.ok(manifest.every(entry => entry.measured === false));
    assert.equal(config.projects.length, 1);
    const [project] = config.projects;
    assert.deepEqual(project.dependencies, []);
    assert.equal(config.workers, 1);
    assert.equal(config.retries, 0);
    assert.equal(config.webServer, undefined);
    assert.equal(config.globalSetup, undefined);
    assert.equal(config.globalTeardown, undefined);
    assert.equal(config.reporter, 'list');
    assert.equal(config.forbidOnly, true);
    assert.equal(config.updateSnapshots, 'none');
    assert.deepEqual(project.use, {
      browserName: 'chromium',
      baseURL: process.env.E2E_BASE_URL,
      locale: 'en',
      colorScheme: 'light',
      viewport: { width: 1440, height: 900 },
      trace: 'off',
      video: 'off',
      screenshot: 'off',
    });
    assert.equal(process.env.PLAYWRIGHT_NO_COPY_PROMPT, '1');

    const list = (extra = []) =>
      JSON.parse(
        execFileSync(process.execPath, ['--import', guard, ...args, ...extra], {
          cwd: root,
          encoding: 'utf8',
          env: process.env,
        }),
      );
    const cases = [];
    const walk = (suite, parents = []) => {
      for (const spec of suite.specs ?? []) {
        assert.equal(spec.tests.length, 1);
        assert.equal(spec.tests[0].projectName, 'gate');
        const item = spec.tests[0];
        cases.push({
          file: spec.file,
          title: [...parents, spec.title].filter(Boolean).join(' '),
          expectedStatus: item.expectedStatus,
          annotations: item.annotations,
          timeout: item.timeout,
        });
      }
      for (const child of suite.suites ?? []) walk(child, [...parents, child.title]);
    };
    const listed = list();
    assert.deepEqual(listed.errors, []);
    listed.suites.forEach(suite => walk(suite));
    assert.equal(cases.length, 9);
    assert.equal(cases.filter(item => /^G1 English home/.test(item.title)).length, 1);
    assert.equal(
      cases.filter(item => /^G6 Structure/.test(item.title) && item.file === 'pages.spec.ts')
        .length,
      1,
    );
    assert.equal(
      cases.filter(
        item =>
          /^G7\/G8 One browser upload/.test(item.title) &&
          item.file === 'media-publication.spec.ts',
      ).length,
      1,
    );
    validateGateCases(manifest, cases);
    for (const extra of [['--trace=off'], ['--trace', 'off']]) {
      assert.deepEqual(list(extra).errors, []);
    }
    assert.deepEqual(
      validateManifest(manifest).flatMap(entry => entry.ids),
      ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10'],
    );
    assert.deepEqual(
      manifest.filter(entry => entry.status === 'planned').flatMap(entry => entry.ids),
      [],
    );
    // Walk local imports structurally: the Gate owns its cases and must not inherit parent spec hooks.
    const visited = new Set();
    const inspect = (file, entry = false) => {
      if (visited.has(file)) return;
      visited.add(file);
      assert.ok(entry || !file.endsWith('.spec.ts'), `Imported parent spec: ${file}`);
      const source = ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
      const callChain = expression => {
        if (ts.isCallExpression(expression)) return callChain(expression.expression);
        if (ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) {
          return [
            ...callChain(expression.expression),
            ts.isPropertyAccessExpression(expression)
              ? expression.name.text
              : expression.argumentExpression?.text,
          ];
        }
        return [expression.getText(source)];
      };
      const visit = (node, infoBindings = new Set(['testInfo'])) => {
        if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
          const parent = node.parent;
          const chain = ts.isCallExpression(parent) ? callChain(parent.expression) : [];
          const isTest = chain[0] === 'test';
          const parameter = node.parameters[isTest ? (chain.at(-1) === 'step' ? 0 : 1) : 2]?.name;
          if (parameter && ts.isIdentifier(parameter))
            infoBindings = new Set([...infoBindings, parameter.text]);
        }
        if (
          ts.isCallExpression(node) &&
          (ts.isPropertyAccessExpression(node.expression) ||
            ts.isElementAccessExpression(node.expression))
        ) {
          const [rootName, ...chain] = callChain(node.expression);
          const moduleSkip =
            file === resolve(root, 'e2e/helpers/modules.ts') &&
            node.expression.getText(source) === 'testInfo.skip';
          if (!moduleSkip && (rootName === 'test' || infoBindings.has(rootName)))
            assert.ok(
              !chain.some(name =>
                ['skip', 'fixme', 'fail', 'slow', 'setTimeout', 'only'].includes(name),
              ),
              `Gate weakening call: ${file}`,
            );
          if (rootName === 'test' && chain.at(-1) === 'configure') {
            for (const argument of node.arguments) {
              if (!ts.isObjectLiteralExpression(argument)) continue;
              for (const property of argument.properties) {
                const name = property.name;
                const key =
                  name && (ts.isComputedPropertyName(name) ? name.expression.text : name.text);
                if (!['retries', 'timeout'].includes(key)) continue;
                assert.ok(
                  file === resolve(root, 'e2e/gate/test.ts') &&
                    key === 'timeout' &&
                    property.initializer?.getText(source) === 'entry.budgetMs',
                  `Gate weakening configure: ${file}`,
                );
              }
            }
          }
          assert.ok(
            !['beforeAll', 'beforeEach', 'afterAll', 'afterEach'].includes(
              node.expression.name?.text,
            ),
            `Gate imported lifecycle hooks: ${file}`,
          );
        }
        if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
          const path = node.moduleSpecifier.text;
          if (path.startsWith('.')) {
            const target = /\.[cm]?[jt]s$/.test(path) ? path : `${path}.ts`;
            inspect(resolve(dirname(file), target));
          }
        }
        ts.forEachChild(node, child => visit(child, infoBindings));
      };
      visit(source);
    };
    const checkFiles = directory =>
      assert.deepEqual(
        readdirSync(directory, { recursive: true })
          .filter(file => file.endsWith('.spec.ts'))
          .sort(),
        [...new Set(validateManifest(manifest).map(entry => entry.file))].sort(),
      );
    checkFiles(resolve(root, 'e2e/gate'));
    // Every negative mutation lives in a disposable fixture, never in an actual Gate spec.
    const fixtureFile = resolve(fixture, 'negative.spec.ts');
    const negative = (value, check) => {
      writeFileSync(fixtureFile, JSON.stringify(value));
      assert.throws(() => check(JSON.parse(readFileSync(fixtureFile, 'utf8'))));
    };
    try {
      for (const [field, value] of [
        ['timeout', 30_001],
        ['expect', { timeout: 5_001 }],
        ['retries', 1],
      ]) {
        negative({ ...config, [field]: value }, checkConfig);
      }
      for (const status of ['skipped', 'failed', 'timedOut']) {
        negative(
          cases.map((item, index) => (index ? item : { ...item, expectedStatus: status })),
          value => validateGateCases(manifest, value),
        );
      }
      for (const type of ['skip', 'fixme', 'fail', 'slow']) {
        negative(
          cases.map((item, index) => (index ? item : { ...item, annotations: [{ type }] })),
          value => validateGateCases(manifest, value),
        );
      }
      negative(
        cases.map((item, index) => (index ? item : { ...item, timeout: item.timeout + 1 })),
        value => validateGateCases(manifest, value),
      );
      negative(
        manifest.map((entry, index) =>
          index ? entry : { ...entry, budgetMs: entry.budgetMs + 1 },
        ),
        validateManifest,
      );
      for (const method of ['skip', 'fixme', 'fail', 'slow', 'setTimeout', 'only']) {
        for (const prefix of ['test.', 'test.describe.', 'test.describe.serial.']) {
          writeFileSync(fixtureFile, `${prefix}${method}('weakened', () => {});`);
          assert.throws(() => inspect(fixtureFile, true), /weakening call/);
          visited.delete(fixtureFile);
        }
        writeFileSync(fixtureFile, `test['${method}']('weakened', () => {});`);
        assert.throws(() => inspect(fixtureFile, true), /weakening call/);
        visited.delete(fixtureFile);
      }
      for (const line of [
        'test.info().setTimeout(300_000);',
        'testInfo.setTimeout(0);',
        'testInfo.skip();',
        'test.info().fail();',
        `test.step('checks', async step => { step.skip(); });`,
        `test.step('checks', async renamed => { renamed['skip'](); });`,
        ...['fixme', 'slow', 'skip', 'fail', 'setTimeout'].flatMap(method => [
          `test.info()['${method}']();`,
          `test('case', async ({}, renamed) => { renamed.${method}(); });`,
          `test.extend({ fixture: async ({}, use, renamed) => { renamed.${method}(); } });`,
        ]),
        'test.describe.configure({ retries: 1 });',
        'test.describe.configure({ timeout: 0 });',
      ]) {
        writeFileSync(fixtureFile, line);
        assert.throws(() => inspect(fixtureFile, true), /weakening/);
        visited.delete(fixtureFile);
      }
      // Shared SSR/E2E helpers can be JavaScript; they must receive the same weakening checks as TypeScript.
      for (const extension of ['mjs', 'ts']) {
        const helper = resolve(fixture, `helper.${extension}`);
        writeFileSync(fixtureFile, `import './helper.${extension}';`);
        writeFileSync(helper, 'export const value = 1;');
        assert.doesNotThrow(() => inspect(fixtureFile, true));
        visited.delete(fixtureFile);
        visited.delete(helper);
        writeFileSync(helper, "test.skip('weakened', () => {});");
        assert.throws(() => inspect(fixtureFile, true), /weakening call/);
        visited.delete(fixtureFile);
        visited.delete(helper);
      }
      for (const { file } of validateManifest(manifest)) writeFileSync(resolve(fixture, file), '');
      assert.throws(() => checkFiles(fixture));
    } finally {
      visited.delete(fixtureFile);
    }
    for (const { file } of validateManifest(manifest))
      inspect(resolve(root, 'e2e/gate', file), true);
    // Remove grep filtering to expose stray cases in implemented files as well.
    cases.length = 0;
    list(['--grep', '.*']).suites.forEach(suite => walk(suite));
    validateGateCases(manifest, cases);

    const duplicate = structuredClone(manifest);
    duplicate[1].ids = ['G1'];
    assert.throws(() => validateManifest(duplicate), /duplicate Gate ID/);
    const missing = structuredClone(manifest);
    delete missing[0].title;
    assert.throws(() => validateManifest(missing), /file\/title selector/);
    assert.throws(
      () => validateGateCases(manifest, [...cases, { file: 'home.spec.ts', title: 'stray' }]),
      /cases differ/,
    );
    assert.throws(() => validateGateCases(manifest, []), /cases differ/);
    const nonexistent = structuredClone(manifest);
    nonexistent.find(entry => entry.ids.includes('G7')).title =
      'No physical test has this selector';
    assert.throws(() => validateGateCases(nonexistent, cases), /cases differ/);
    for (const id of ['G7', 'G8']) {
      const twoOwners = [
        ...manifest,
        { ...manifest.find(entry => entry.ids.includes(id)), ids: [id] },
      ];
      assert.throws(() => validateManifest(twoOwners), /duplicate Gate ID/);
    }
    assert.equal(validateManifest(manifest).length, 9);
    const incomplete = manifest.map(entry =>
      entry.ids.includes('G9')
        ? {
            ...entry,
            status: 'planned',
            file: undefined,
            title: undefined,
          }
        : entry,
    );
    negative(incomplete, validateManifest);
    negative(
      manifest.filter(entry => !entry.ids.includes('G9')),
      validateManifest,
    );
    const unjoined = manifest.flatMap(entry =>
      entry.ids.includes('G7')
        ? entry.ids.map(id => ({
            ...entry,
            ids: [id],
            title: id + ' split case',
            budgetMs: entry.budgetMs / 2,
          }))
        : [entry],
    );
    negative(unjoined, validateManifest);
    negative(
      cases.filter(item => item.file !== 'newsletter.spec.ts'),
      value => validateGateCases(manifest, value),
    );
    negative([...cases, cases.find(item => item.file === 'media-publication.spec.ts')], value =>
      validateGateCases(manifest, value),
    );
    negative([...cases, { file: 'unmanifested.spec.ts', title: 'extra' }], value =>
      validateGateCases(manifest, value),
    );
    const activated = spawnSync(process.execPath, ['--import', guard, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, E2E_GATE_ACTIVATE: '1' },
    });
    assert.equal(activated.status, 0);

    for (const [key, value, message] of [
      ['UX_EVIDENCE_DIR', 'fixture', 'refuses evidence'],
      ['PW_TEST_TRACE', 'on', 'refuses evidence'],
    ]) {
      const result = spawnSync(process.execPath, args, {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, [key]: value },
      });
      assert.notEqual(result.status, 0);
      assert.ok(`${result.stdout}${result.stderr}`.includes(message));
    }
    for (const mode of [
      'on',
      'retain-on-failure',
      'on-first-retry',
      'on-all-retries',
      'retain-on-first-failure',
      'retain-on-failure-and-retries',
    ]) {
      for (const extra of [
        [`--trace=${mode}`],
        ['--trace', mode],
        ['--trace=off', '--trace', mode],
      ]) {
        const result = spawnSync(process.execPath, [...args, ...extra], {
          cwd: root,
          encoding: 'utf8',
          env: process.env,
        });
        assert.equal(result.status, 1, `Gate must reject ${extra.join(' ')}`);
        assert.match(`${result.stdout}${result.stderr}`, /Gate refuses evidence\/debug overrides/);
      }
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true });
    if (directory) Object.defineProperty(globalThis, '__dirname', directory);
    else delete globalThis.__dirname;
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  }
});

it('newsletter links use the delivered plaintext or HTML URL with generic non-secret failures', () => {
  const origin = 'http://localhost:10252';
  const link = origin + '/en/newsletter/confirm/' + 'A'.repeat(22);
  for (const [text, html] of [
    [`Confirm sign-up: ${link}\n`, ''],
    ['', `<a href="${link}">Confirm sign-up</a>`],
    ['', `<a href="${link.replace('http:', 'http&#58;')}">Confirm sign-up</a>`],
    [`Confirm sign-up: ${link}`, `<a href="${link}">Confirm sign-up</a>`],
  ])
    assert.equal(newsletterConfirmationLink(text, html, origin) === link, true);
  for (const [text, html, expected] of [
    ['', '', origin],
    ['No confirmation link', '<a href="/en/privacy">Privacy</a>', origin],
    [link.replace(origin, 'https://unexpected.example'), '', origin],
    [link.replace('/en/', '/de/'), '', origin],
    [link.replace('/confirm/', '/unsubscribe/'), '', origin],
    [link + '/extra', '', origin],
    [link + '?private=fixture', '', origin],
    [link + '#fixture', '', origin],
    [link.replace('http://', 'http://reader:fixture@'), '', origin],
    [link, `<a href="${link.slice(0, -1)}B">Confirm</a>`, origin],
    [link, `<a href="${link.replace(origin, 'https://unexpected.example')}">Confirm</a>`, origin],
    ['', '<a href="http&#999999999;/newsletter/confirm/fixture">Confirm</a>', origin],
    [link, '', 'invalid origin'],
  ])
    assert.throws(
      () => newsletterConfirmationLink(text, html, expected),
      error => {
        assert.equal(
          error.message,
          'Gate confirmation mail must contain one expected confirmation link',
        );
        assert.equal(error.cause, undefined);
        assert.equal(String(error).includes('A'.repeat(22)), false);
        return true;
      },
    );
});

function newsletterCleanupFixture() {
  const events = [];
  const session = 'session-canary-newsletter-private';
  const sessions = new Set(['foreign-session']);
  const failure = () =>
    new Error('Request call log: Cookie: bx_session=' + session, {
      cause: new Error(session),
    });
  const context = {
    get: async () => ({ status: () => 200, json: async () => ({ token: 'fixture' }) }),
    post: async (url, options) => {
      assert.ok(options.timeout > 0 && options.timeout <= 5000);
      if (url.endsWith('/login')) {
        sessions.add(session);
        events.push('login');
        return { status: () => 200 };
      }
      assert.ok(url.endsWith('/logout'));
      events.push('logout');
      sessions.delete(session);
      return { status: () => 204 };
    },
    delete: async () => {
      events.push('subscriber');
      return { status: () => 204 };
    },
    storageState: async () => ({
      cookies: [
        { name: 'bx_session', value: session, domain: 'localhost', path: '/' },
        { name: 'unrelated', value: 'foreign-session', domain: 'localhost', path: '/' },
      ],
    }),
    dispose: async () => {
      events.push('dispose');
    },
  };
  const options = {
    api: 'http://localhost:10201',
    deadline: () => performance.now() + 30_000,
    context: async () => context,
    accounts: {
      create: () => 'fixture-password',
      assign: () => {},
      read: () => [{ status: 'active', profiles: '["ROLE_ADMIN"]' }],
      remove: () => {
        assert.equal(sessions.has(session), false, 'Session must end before account removal');
        events.push('account');
      },
    },
    sessions: {
      exists: id => sessions.has(id),
      remove: id => {
        events.push('session-fallback');
        sessions.delete(id);
      },
    },
  };
  return { options, context, events, sessions, session, failure };
}

it('newsletter cleanup ends only its session before account removal after success or subscriber failure', async () => {
  for (const mode of ['success', 'subscriber failure', 'logout failure', 'logout leaves row']) {
    const fixture = newsletterCleanupFixture();
    const { options, context, events, sessions, failure } = fixture;
    if (mode === 'subscriber failure')
      context.delete = async () => {
        events.push('subscriber');
        throw failure();
      };
    if (mode.startsWith('logout')) {
      const post = context.post;
      context.post = async (url, args) => {
        if (!url.endsWith('/logout')) return post(url, args);
        events.push('logout');
        if (mode === 'logout failure') throw failure();
        return { status: () => 204 };
      };
    }
    const run = withGateNewsletterCleanup(options, async cleanup => {
      await cleanup.delete();
    });
    if (mode.endsWith('failure')) await assert.rejects(run, /details redacted/);
    else await run;
    assert.deepEqual([...sessions], ['foreign-session']);
    assert.deepEqual(events, [
      'login',
      'subscriber',
      'logout',
      ...(mode.startsWith('logout') ? ['session-fallback'] : []),
      'account',
      'dispose',
    ]);
  }
});

it('newsletter cleanup drops credential-bearing messages, stacks and causes from final aggregated errors', async () => {
  const { options, context, events, session, failure } = newsletterCleanupFixture();
  context.delete = async () => {
    events.push('subscriber');
    throw failure();
  };
  const post = context.post;
  context.post = async (url, args) => {
    if (!url.endsWith('/logout')) return post(url, args);
    events.push('logout');
    throw failure();
  };
  const remove = options.accounts.remove;
  options.accounts.remove = () => {
    remove();
    throw failure();
  };
  context.dispose = async () => {
    events.push('dispose');
    throw failure();
  };
  const ledger = gateCleanupLedger();
  ledger.defer(() =>
    withGateNewsletterCleanup(options, async cleanup => {
      await cleanup.delete();
    }),
  );
  await assert.rejects(ledger.run(), error => {
    assert.equal(error.message, 'Gate teardown failed');
    assert.equal(error.errors.length, 1);
    assert.equal(error.errors[0].message, 'Gate newsletter cleanup failed (details redacted)');
    assert.equal(error.errors[0].cause, undefined);
    assert.equal(error.errors[0].errors, undefined);
    assert.equal(inspect(error, { depth: null, showHidden: true }).includes(session), false);
    return true;
  });
  assert.deepEqual(events, [
    'login',
    'subscriber',
    'logout',
    'session-fallback',
    'account',
    'dispose',
  ]);
});

it('newsletter inbox listing and detail stalls preserve logout, account removal and disposal reserves', async () => {
  const original = globalThis.fetch;
  // AbortSignal.timeout alone does not keep Node alive while the offline transport is stalled.
  const keepAlive = setTimeout(() => {}, 2000);
  try {
    for (const stage of ['listing', 'detail']) {
      const { options, context, events, sessions } = newsletterCleanupFixture();
      const deadline = performance.now() + 20_100;
      options.deadline = () => deadline;
      const post = context.post;
      context.post = async (url, args) => {
        if (url.endsWith('/logout')) assert.ok(deadline - performance.now() > 15_000);
        return post(url, args);
      };
      let requests = 0;
      let budgets = 0;
      globalThis.fetch = async (_url, init) => {
        requests++;
        assert.equal(init.signal.aborted, false);
        if (stage === 'detail' && requests === 1)
          return {
            ok: true,
            json: async () => ({ results: [{ id: 'stalled-detail', subject: 'Owned' }] }),
          };
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener(
            'abort',
            () => {
              events.push('aborted');
              reject(new Error('Stalled smtp4dev request'));
            },
            { once: true },
          );
        });
      };
      await assert.rejects(
        withGateNewsletterCleanup(options, async (_context, timeout) => {
          await inbox(() => {
            budgets++;
            const remaining = timeout();
            assert.ok(remaining > 0 && remaining <= 100);
            return remaining;
          });
        }),
        /details redacted/,
      );
      assert.equal(requests, stage === 'listing' ? 1 : 2);
      assert.equal(budgets, requests, 'Every fetch must use a fresh remaining deadline');
      assert.deepEqual([...sessions], ['foreign-session']);
      assert.deepEqual(events, ['login', 'aborted', 'logout', 'account', 'dispose']);
    }
  } finally {
    globalThis.fetch = original;
    clearTimeout(keepAlive);
  }
});

it('Gate media selection requires the uploaded ID, real readiness and the expected release state', () => {
  const ready = { id: 'uploaded', status: 'ready', releaseState: 'protected' };
  requireGateMedia(ready, 'uploaded', 'protected');
  requireGateMedia({ ...ready, releaseState: 'public' }, 'uploaded', 'public');
  assert.throws(() => requireGateMedia(ready, 'another', 'protected'), /ID mismatch/);
  for (const status of ['processing', 'failed']) {
    assert.throws(
      () => requireGateMedia({ ...ready, status }, 'uploaded', 'protected'),
      /not ready/,
    );
  }
  assert.throws(() => requireGateMedia(ready, 'uploaded', 'public'), /release state mismatch/);
  assert.equal(ready.releaseState, 'protected');
});

it('Gate runtime backstop fails skipped, expected-failure and changed-budget browserless cases', () => {
  const fixture = mkdtempSync(resolve(root, 'tools/gate-fixture-'));
  try {
    const manifest = JSON.parse(readFileSync(resolve(root, 'e2e/gate/manifest.json'), 'utf8'));
    const entry = manifest.find(entry => entry.ids.includes('G1'));
    writeFileSync(
      resolve(fixture, 'playwright.config.ts'),
      `
      export default { testDir: '.', testMatch: 'contract.spec.ts', workers: 1, retries: 0,
        reporter: 'json', outputDir: './results' };
    `,
    );
    writeFileSync(
      resolve(fixture, 'contract.spec.ts'),
      `
      import { test, gateCase } from '../../e2e/gate/test';
      for (const mode of ['control', 'disabled', 'extended', 'skip', 'fail', 'fixme', 'slow']) {
        test.describe(mode, () => gateCase('G1', () => {
          test(${JSON.stringify(entry.title)}, async ({}, info) => {
            if (mode === 'disabled') info.setTimeout(0);
            if (mode === 'extended') test.info().setTimeout(300_000);
            if (mode === 'skip') info.skip();
            if (mode === 'fixme') info.fixme();
            if (mode === 'slow') info.slow();
            if (mode === 'fail') { test.info().fail(); throw new Error('expected failure cannot go green'); }
          });
        }));
      }
    `,
    );
    const result = spawnSync(
      process.execPath,
      [cli, 'test', '-c', resolve(fixture, 'playwright.config.ts')],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 30_000,
        env: { ...process.env, PWTEST_CACHE_DIR: resolve(fixture, 'transform') },
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    const report = JSON.parse(result.stdout);
    assert.deepEqual(report.errors, []);
    const runs = [];
    const walk = suite => {
      for (const spec of suite.specs ?? []) runs.push(spec.tests[0]);
      for (const child of suite.suites ?? []) walk(child);
    };
    report.suites.forEach(walk);
    assert.equal(runs.length, 7);
    assert.equal(runs[0].results[0].status, 'passed');
    for (const run of runs.slice(1)) {
      assert.equal(run.expectedStatus, 'passed');
      assert.equal(run.results[0].status, 'failed');
      assert.match(JSON.stringify(run.results[0].errors), /Gate runtime contract changed/);
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

it('Gate fixture teardown completes owned cleanup after a real browserless test timeout', () => {
  const fixture = mkdtempSync(resolve(root, 'tools/gate-fixture-'));
  try {
    const marker = resolve(fixture, 'cleanup-');
    const config = resolve(root, 'tools/fixtures/gate-timeout/playwright.config.mjs');
    // In CI Playwright asks Git and prints a line in front of the JSON when the answer takes over 3 seconds.
    writeFileSync(resolve(fixture, 'git'), '#!/bin/sh\nsleep 4\n', { mode: 0o755 });
    const result = spawnSync(process.execPath, [cli, 'test', '-c', config], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        ...process.env,
        GITHUB_ACTIONS: 'true',
        PATH: `${fixture}:${process.env.PATH}`,
        GATE_TIMEOUT_MARKER: marker,
        PWTEST_CACHE_DIR: resolve(fixture, 'transform'),
      },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    const report = JSON.parse(result.stdout);
    assert.deepEqual(report.errors, []);
    for (const [index, mode] of ['ready', 'processing'].entries()) {
      const run = report.suites[0].specs[index].tests[0].results[0];
      assert.equal(run.status, 'timedOut');
      // The armed body deadline also deliberately violates the runtime manifest guard.
      assert.equal(run.errors.length, mode === 'ready' ? 2 : 5, JSON.stringify(run.errors));
      assert.match(run.errors[0].message, /Test timeout of 1ms exceeded/);
      assert.match(run.errors.at(-1).message, /Gate runtime contract changed/);
      if (mode === 'processing')
        assert.match(JSON.stringify(run.errors), /processing deadline exceeded/);
      const { remaining, ...cleaned } = JSON.parse(readFileSync(marker + mode + '.json', 'utf8'));
      assert.ok(remaining > 0, 'All cleanup must finish within the fixture deadline');
      assert.deepEqual(cleaned, {
        removed:
          mode === 'ready'
            ? ['entry', 'content', 'asset', 'terms', 'context', 'account']
            : ['entry', 'content', 'terms', 'context', 'account'],
        state: { revision: 3, items: [], pages: [] },
        terms: 1,
      });
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

it('Gate media cleanup removes owned placements, content and assets in reference order after failed publication', async () => {
  const origin = 'http://admin.invalid';
  const mutationOrigin = 'http://public.invalid';
  const label = 'Owned image page';
  const response = (body, code = 200) => ({
    status: () => code,
    json: async () => structuredClone(body),
  });
  for (const failure of [
    'none',
    'already trashed',
    'conversion',
    'publication',
    'foreign reference',
    'delete refused',
    'trash refused',
    'foreign placement',
  ]) {
    const asset = {
      id: 'uploaded',
      version: 7,
      status: 'ready',
      releaseState: 'protected',
      trashed: failure === 'already trashed',
    };
    let state = { revision: 1, items: [], pages: [] };
    const deleted = [];
    let trashCalls = 0;
    const client = {
      get: async url => {
        if (url.endsWith('/pages')) return response(state);
        if (url.endsWith('/media/uploaded')) return response(asset);
        assert.equal(url, origin + '/api/admin/media/uploaded/usages');
        return response({
          items: failure === 'foreign reference' ? [{ id: 'foreign' }] : [],
          revision: 'fresh-usage',
        });
      },
      post: async (url, options) => {
        assert.equal(url, origin + '/api/admin/media/uploaded/trash');
        assert.deepEqual(options.headers, {
          Origin: mutationOrigin,
          'Content-Type': 'application/json',
        });
        assert.ok(options.timeout > 0 && options.timeout <= 5000);
        assert.deepEqual(options.data, { version: 7 });
        assert.equal(asset.trashed, false);
        trashCalls++;
        if (failure === 'trash refused') return response({}, 409);
        asset.trashed = true;
        asset.version++;
        return response(asset);
      },
      delete: async (url, options) => {
        assert.equal(options.headers.Origin, mutationOrigin);
        deleted.push(url.split('/').at(-2));
        if (url.endsWith('/pages/entry')) {
          assert.equal(options.params.revision, '2');
          assert.equal(options.params.confirmPaths, 'true');
          state = { revision: 3, items: [], pages: [] };
        } else if (url.endsWith('/blog/posts/content')) {
          assert.equal(state.pages.length, 0);
          if (failure === 'delete refused') return response({}, 409);
        } else {
          assert.equal(url, origin + '/api/admin/media/uploaded');
          assert.equal(asset.trashed, true);
          assert.deepEqual(options.params, { version: failure === 'already trashed' ? '7' : '8' });
        }
        return response({}, 204);
      },
    };
    const run = () =>
      withGateMediaPublication(client, origin, mutationOrigin, label, async owned => {
        owned.assetId = asset.id;
        if (failure === 'conversion') throw new Error('conversion failed');
        state = {
          revision: 2,
          items: [{ id: 'entry', labels: { en: label }, parentId: null }],
          pages: [{ ownerId: 'entry', id: 'placed', contentId: 'content', members: [] }],
        };
        if (failure === 'foreign placement')
          state.pages.push({
            ownerId: 'foreign',
            id: 'foreign',
            contentId: 'content',
            members: ['placed'],
          });
        if (failure === 'publication') throw new Error('publication failed');
      });
    if (['none', 'already trashed'].includes(failure)) await run();
    else
      await assert.rejects(
        run(),
        {
          conversion: /conversion failed/,
          publication: /publication failed/,
          'foreign reference': /still has references/,
          'delete refused': /HTTP 409/,
          'trash refused': /HTTP 409/,
          'foreign placement': error =>
            error instanceof AggregateError &&
            /dependent records/.test(error.errors[0].message) &&
            /still has placements/.test(error.errors[1].message),
        }[failure],
      );
    assert.deepEqual(
      deleted,
      failure === 'conversion'
        ? ['media']
        : failure === 'foreign placement'
          ? []
          : ['foreign reference', 'delete refused', 'trash refused'].includes(failure)
            ? ['pages', 'posts']
            : ['pages', 'posts', 'media'],
    );
    assert.equal(
      trashCalls,
      ['none', 'conversion', 'publication', 'trash refused'].includes(failure) ? 1 : 0,
    );
    assert.equal(asset.releaseState, 'protected');
  }
});

it('contact delivery requires terminal acceptance and matching SMTP evidence, rejecting duplicates and deadlines', async () => {
  const intent = { id: 'synthetic-intent', status: 'accepted' };
  const mail = { id: 'sink-id', subject: 'Synthetic', headers: { 'x-basic-intent': intent.id } };
  const queued = { intents: [{ ...intent, status: 'queued' }], mails: [] };
  const accepted = { intents: [intent], mails: [] };
  const delivered = { intents: [intent], mails: [mail] };
  const poll = (snapshots, timeout = 1000) => {
    let elapsed = 0;
    let index = 0;
    return waitForContactDelivery(
      async () => snapshots[Math.min(index++, snapshots.length - 1)],
      timeout,
      {
        now: () => elapsed,
        pause: async milliseconds => {
          elapsed += milliseconds;
        },
      },
    );
  };
  assert.deepEqual(await poll([{ intents: [], mails: [] }, queued, accepted, delivered]), mail);
  assert.deepEqual(await poll([{ ...queued, mails: [mail] }, delivered]), mail);
  for (const duplicate of [
    { intents: [intent, { ...intent, id: 'another-intent' }], mails: [mail] },
    { intents: [intent], mails: [mail, { ...mail, id: 'duplicate-smtp-acceptance' }] },
  ])
    await assert.rejects(poll([duplicate]), /duplicate or unexpected/);
  for (const status of ['failed', 'unknown', 'cancelled']) {
    await assert.rejects(
      poll([{ intents: [{ ...intent, status }], mails: [] }]),
      /unsuccessful terminal/,
    );
  }
  for (const snapshot of [
    queued,
    accepted,
    { intents: [intent], mails: [{ ...mail, headers: {} }] },
  ]) {
    await assert.rejects(poll([snapshot], 500), /deadline exceeded/);
  }
});

it('Gate accounts verify the exact role and clean up after work, setup and restore failures', async () => {
  for (const role of ['ROLE_ADMIN', 'ROLE_CONTACT']) {
    const events = [];
    let storedRole;
    const store = {
      create: email => {
        events.push(['create', email]);
        return 'Created\nSynthetic-password';
      },
      assign: (email, value) => {
        events.push(['assign', email]);
        storedRole = value;
      },
      read: () => [{ status: 'active', profiles: JSON.stringify([storedRole]) }],
      remove: email => {
        events.push(['remove', email]);
      },
    };
    await assert.rejects(
      withGateAccount(role, store, async account => {
        assert.match(account.email, /^gate-[\da-f-]+@example\.org$/);
        assert.equal(account.password, 'Synthetic-password');
        assert.equal(storedRole, role);
        events.push(['work', account.email]);
        let value = 1;
        await assert.rejects(
          withTermsRestore(
            {
              read: () => value,
              write: next => {
                value = next;
              },
            },
            async () => {
              value = 0;
              throw new Error('failed UI save');
            },
          ),
          /failed UI save/,
        );
        assert.equal(value, 1);
        throw new Error('failed journey');
      }),
      /failed journey/,
    );
    assert.deepEqual(
      events.map(([event]) => event),
      ['create', 'assign', 'work', 'remove'],
    );
    assert.equal(new Set(events.map(([, email]) => email)).size, 1);

    for (const overrides of [
      { create: () => '' },
      {
        create: () => {
          throw new Error('console failed');
        },
      },
      {
        assign: () => {
          throw new Error('role assignment failed');
        },
      },
      { read: () => [] },
      { read: () => [{ status: 'active', profiles: '["ROLE_ADMIN"]' }] },
      { read: () => [{ status: 'active', profiles: '["ROLE_CONTACT","ROLE_ADMIN"]' }] },
      { read: () => [{ status: 'pending', profiles: '["ROLE_CONTACT"]' }] },
    ]) {
      let removed = false;
      await assert.rejects(
        withGateAccount(
          'ROLE_CONTACT',
          {
            ...store,
            ...overrides,
            remove: () => {
              removed = true;
            },
          },
          async () => {
            assert.fail('Must not run with a missing/default/privileged account');
          },
        ),
      );
      assert.equal(removed, true);
    }
    let removedAfterRestoreFailure = false;
    await assert.rejects(
      withGateAccount(
        role,
        {
          ...store,
          remove: () => {
            removedAfterRestoreFailure = true;
          },
        },
        () =>
          withTermsRestore(
            {
              read: () => 0,
              write: () => {
                throw new Error('restore failed');
              },
            },
            async () => {},
          ),
      ),
      /restore failed/,
    );
    assert.equal(removedAfterRestoreFailure, true);
  }
  for (const initial of [0, 1]) {
    let value = initial;
    await withTermsRestore(
      {
        read: () => value,
        write: next => {
          value = next;
        },
      },
      async () => {
        value = 1 - initial;
      },
    );
    assert.equal(value, initial);
  }
  await assert.rejects(
    withTermsRestore({ read: () => undefined, write: () => assert.fail() }, async () =>
      assert.fail('Must not invent a default setting'),
    ),
    /Missing Gate terms setting/,
  );
});

it('Gate browser audit accepts Playwright browser events and rejects direct API contexts', () => {
  const fixture = mkdtempSync(resolve(root, 'tools/gate-fixture-'));
  try {
    const file = resolve(fixture, 'audit-types.ts');
    writeFileSync(
      file,
      `
      /// <reference types="node" />
      import type { APIRequestContext, BrowserContext } from '@playwright/test';
      import { gateBrowserAudit } from '../../e2e/gate/fixtures';
      declare const browser: BrowserContext;
      declare const api: APIRequestContext;
      gateBrowserAudit({}, browser);
      // @ts-expect-error Direct probes must not be accepted as browser event sources.
      gateBrowserAudit({}, api);
    `,
    );
    const config = ts.readConfigFile(resolve(root, 'e2e/tsconfig.json'), ts.sys.readFile);
    assert.equal(config.error, undefined);
    const parsed = ts.parseJsonConfigFileContent(
      config.config,
      ts.sys,
      resolve(root, 'e2e'),
      undefined,
      resolve(root, 'e2e/tsconfig.json'),
    );
    assert.deepEqual(parsed.errors, []);
    const program = ts.createProgram(
      [
        file,
        ...['test.ts', 'admin.spec.ts', 'pages.spec.ts', 'media-publication.spec.ts'].map(name =>
          resolve(root, 'e2e/gate', name),
        ),
      ],
      parsed.options,
    );
    assert.deepEqual(
      ts
        .getPreEmitDiagnostics(program)
        .map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
      [],
    );
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

it('Gate browser audit keeps requests distinct from direct probes and rejects unexpected refusals', () => {
  const allowed = { '/api/me': 401, '/en/terms': 404 };
  const resourceError = status =>
    `Failed to load resource: the server responded with a status of ${status} (Error)`;
  const context = new EventEmitter();
  const directApi = new EventEmitter();
  const browser = gateBrowserAudit(allowed, context);
  browser.forbidRequests('/api/admin/settings/');
  context.emit('request', { url: () => 'http://site/en' });
  browser.response('http://site/api/me', 401);
  browser.console(resourceError(401), 'http://site/api/me');
  browser.response('http://site/en/terms', 404);
  browser.console(resourceError(404), 'http://site/en/terms');
  // A direct probe has no browser event; it cannot satisfy or contaminate the no-request observation.
  directApi.emit('request', { url: () => 'http://site/api/admin/settings/security' });
  directApi.emit('response', { status: () => 403 });
  context.emit('requestfailed', {
    url: () => 'http://site/cancelled?private=secret',
    failure: () => ({ errorText: 'net::ERR_ABORTED' }),
  });
  browser.verify();
  const failedContext = new EventEmitter();
  const failedAudit = gateBrowserAudit({}, failedContext);
  failedContext.emit('requestfailed', {
    url: () => 'http://site/broken?private=secret',
    failure: () => ({ errorText: 'net::ERR_CONNECTION_RESET' }),
  });
  assert.throws(
    () => failedAudit.verify(),
    error => {
      assert.match(error.message, /Failed browser request \/broken/);
      assert.doesNotMatch(error.message, /private|secret/);
      return true;
    },
  );
  assert.deepEqual(browser.requests, ['/en']);
  context.emit('request', { url: () => 'http://site/api/admin/settings/security' });
  assert.deepEqual(browser.requests, ['/en', '/api/admin/settings/security']);
  assert.throws(() => browser.verify(), /Forbidden browser request/);
  for (const emit of [
    audit => audit.response('http://site/api/admin/settings/security', 403),
    audit => audit.response('http://site/api/me', 500),
    audit => audit.console(resourceError(403), 'http://site/api/admin/settings/security'),
    audit => audit.console(resourceError(404), 'http://site/en/privacy'),
    audit => audit.console('NG0500 hydration mismatch', 'http://site/en'),
    audit => audit.problem('CSP violation'),
    audit => audit.problem('Failed browser request'),
  ]) {
    const audit = gateBrowserAudit(allowed, new EventEmitter());
    emit(audit);
    assert.throws(() => audit.verify(), /Gate browser failures/);
  }
});

it('Gate entry cleanup removes only owned nested entries after success or partial failure with fresh revisions', async () => {
  const entry = (id, label, parentId = null) => ({ id, labels: { en: label }, parentId });
  const shared = entry('seed', 'Shared content');
  const group = entry('group', 'Owned Group');
  const child = entry('child', 'Owned page', group.id);
  for (const result of [
    'success',
    'navigation failure',
    'group failure',
    'publication failure',
    'foreign placement',
  ]) {
    let state = { revision: 1, items: [shared], pages: [] };
    const removed = [];
    const run = () =>
      withGateEntries(
        ['Owned Group', 'Owned page'],
        {
          read: async () => structuredClone(state),
          remove: async (id, snapshot) => {
            assert.deepEqual(snapshot, state);
            assert.equal(
              state.items.some(item => item.parentId === id),
              false,
            );
            removed.push(id);
            state = {
              ...state,
              revision: state.revision + 1,
              items: state.items.filter(item => item.id !== id),
              pages: state.pages.filter(page => page.ownerId !== id),
            };
          },
          removeContent: async id => {
            assert.equal(id, 'owned-content');
            assert.equal(
              state.pages.some(page => page.contentId === id),
              false,
            );
            removed.push('content');
          },
        },
        async () => {
          if (result === 'navigation failure') throw new Error(result);
          state.items.push(group);
          if (result === 'group failure') throw new Error(result);
          state.items.push(child);
          state.pages.push({
            id: 'owned-placement',
            ownerId: child.id,
            contentId: 'owned-content',
            members: [],
          });
          if (result === 'foreign placement')
            state.pages.push({
              id: 'foreign-placement',
              ownerId: shared.id,
              contentId: 'owned-content',
              members: [],
            });
          if (result === 'publication failure') throw new Error(result);
        },
      );
    if (result === 'success') await run();
    else
      await assert.rejects(
        run(),
        result === 'foreign placement' ? /still has placements/ : new RegExp(result),
      );
    assert.deepEqual(
      removed,
      result === 'navigation failure'
        ? []
        : result === 'group failure'
          ? ['group']
          : result === 'foreign placement'
            ? ['child', 'group']
            : ['child', 'group', 'content'],
    );
    assert.deepEqual(state.items, [shared]);
  }
});

it('Gate media cleanup recovers a lost upload response by exact unique filename across search pages', async () => {
  for (const mode of ['found', 'absent', 'ambiguous']) {
    const deleted = [];
    let trashed = false;
    const filename = 'unique-gate-image.png';
    const response = (body, status = 200) => ({ status: () => status, json: async () => body });
    const client = {
      get: async (url, options) => {
        if (url.endsWith('/pages')) return response({ revision: 1, items: [], pages: [] });
        if (url.endsWith('/media')) {
          assert.equal(options.params.q, filename);
          assert.equal(options.params.scope, 'all');
          assert.ok(options.timeout > 0 && options.timeout <= 5000);
          return response({
            pages: 2,
            items:
              options.params.page === '1'
                ? [{ id: 'foreign', filename: 'prefix-' + filename }]
                : mode === 'absent'
                  ? []
                  : mode === 'ambiguous'
                    ? [
                        { id: 'owned', filename },
                        { id: 'duplicate', filename },
                      ]
                    : [{ id: 'owned', filename }],
          });
        }
        if (url.endsWith('/usages')) return response({ revision: 'fresh', items: [] });
        assert.ok(url.endsWith('/media/owned'));
        return response({ id: 'owned', status: 'ready', version: trashed ? 2 : 1, trashed });
      },
      post: async (url, options) => {
        assert.equal(url, 'http://admin/api/admin/media/owned/trash');
        assert.deepEqual(options.data, { version: 1 });
        trashed = true;
        return response({});
      },
      delete: async (url, options) => {
        assert.equal(trashed, true);
        assert.deepEqual(options.params, { version: '2' });
        deleted.push(url);
        return response({}, 204);
      },
    };
    const ledger = gateCleanupLedger();
    await assert.rejects(
      withGateMediaPublication(
        client,
        'http://admin',
        'http://site',
        'Owned',
        async owned => {
          owned.filename = filename;
          throw new Error('Upload response lost');
        },
        undefined,
        ledger.defer,
      ),
      /Upload response lost/,
    );
    if (mode === 'ambiguous')
      await assert.rejects(ledger.run(), error =>
        /Ambiguous Gate media filename ownership/.test(error.errors[0].message),
      );
    else await ledger.run();
    assert.deepEqual(deleted, mode === 'found' ? ['http://admin/api/admin/media/owned'] : []);
  }
});

it('Gate entry cleanup refuses existing labels, invalid state and foreign dependencies without deleting them', async () => {
  const owned = { id: 'owned', labels: { en: 'Owned' }, parentId: null };
  const empty = { revision: 1, items: [], pages: [] };
  const removed = [];
  let workRan = false;
  const store = {
    read: async () => empty,
    remove: async id => {
      removed.push(id);
    },
  };
  const work = async () => {
    workRan = true;
  };
  for (const labels of [[], [''], ['Owned', 'Owned']]) {
    await assert.rejects(withGateEntries(labels, store, work), /Invalid/);
  }
  for (const state of [undefined, {}, { items: [owned] }, { ...empty, items: [owned] }]) {
    await assert.rejects(withGateEntries(['Owned'], { ...store, read: async () => state }, work));
  }
  assert.equal(workRan, false);
  for (const state of [
    undefined,
    {},
    { items: [owned] },
    { ...empty, items: [owned, { ...owned, id: 'duplicate' }] },
    { ...empty, items: [owned, { id: 'foreign', labels: { en: 'Foreign' }, parentId: owned.id }] },
    {
      ...empty,
      items: [owned],
      pages: [
        { id: 'placed', ownerId: owned.id, members: [] },
        { id: 'foreign', members: ['placed'] },
      ],
    },
  ]) {
    let current = empty;
    await assert.rejects(
      withGateEntries(
        ['Owned'],
        {
          ...store,
          read: async () => current,
        },
        async () => {
          current = state;
        },
      ),
    );
  }
  assert.deepEqual(removed, []);
});

it('Gate finalization preserves the original error alongside cleanup or audit errors', async () => {
  const original = new Error('publication failed');
  const secondary = new Error('cleanup refused');
  await assert.rejects(
    withGateFinalizer(
      async () => {
        throw original;
      },
      () => {
        throw secondary;
      },
    ),
    error => {
      assert.equal(error.cause, original);
      assert.deepEqual(error.errors, [original, secondary]);
      return true;
    },
  );
  await assert.rejects(
    withGateFinalizer(
      async () => {
        throw original;
      },
      () => {},
    ),
    error => error === original,
  );
  const audit = gateBrowserAudit({}, new EventEmitter());
  audit.problem('CSP violation');
  await assert.rejects(
    withGateFinalizer(
      async () => {
        throw original;
      },
      () => audit.verify(),
    ),
    error => {
      assert.equal(error.cause, original);
      assert.match(error.errors[1].message, /CSP violation/);
      return true;
    },
  );
  const ledger = gateCleanupLedger();
  const events = [];
  ledger.defer(() => {
    events.push('account');
  });
  await assert.rejects(
    withGateFinalizer(
      async () => {
        throw original;
      },
      () => {
        events.push('entries');
        throw secondary;
      },
      ledger.defer,
    ),
    error => error === original,
  );
  assert.deepEqual(events, []);
  await assert.rejects(ledger.run(), error => {
    assert.deepEqual(error.errors, [secondary]);
    return true;
  });
  assert.deepEqual(events, ['entries', 'account']);
});

it('Gate media cleanup waits for conversion, refreshes conflicts once and refuses endless processing', async () => {
  for (const mode of [
    'ready',
    'processing forever',
    'conflict',
    'repeated conflict',
    'foreign usage',
  ]) {
    let elapsed = 0;
    let reads = 0;
    let deletes = 0;
    let trashed = false;
    let trashCalls = 0;
    const response = (body, status = 200) => ({ status: () => status, json: async () => body });
    const client = {
      get: async url => {
        if (url.endsWith('/pages')) return response({ items: [], pages: [] });
        if (url.endsWith('/usages'))
          return response({ revision: 'usage', items: mode === 'foreign usage' ? [{}] : [] });
        reads++;
        return response({
          id: 'owned',
          version: reads,
          trashed,
          status: reads === 1 || mode === 'processing forever' ? 'processing' : 'ready',
        });
      },
      post: async (url, options) => {
        assert.equal(url, 'http://admin/api/admin/media/owned/trash');
        assert.deepEqual(options.data, { version: reads });
        assert.equal(trashed, false);
        trashCalls++;
        trashed = true;
        return response({});
      },
      delete: async (_url, options) => {
        assert.equal(trashed, true);
        assert.equal(options.params.version, String(reads));
        deletes++;
        return response(
          {},
          mode === 'repeated conflict' || (mode === 'conflict' && deletes === 1) ? 409 : 204,
        );
      },
    };
    const run = () =>
      withGateMediaPublication(
        client,
        'http://admin',
        'http://site',
        'Owned',
        async owned => {
          owned.assetId = 'owned';
        },
        {
          now: () => elapsed,
          pause: async milliseconds => {
            elapsed += milliseconds;
          },
        },
      );
    if (mode === 'processing forever') await assert.rejects(run(), /processing deadline/);
    else if (mode === 'repeated conflict') await assert.rejects(run(), /HTTP 409/);
    else if (mode === 'foreign usage') await assert.rejects(run(), /still has references/);
    else await run();
    assert.equal(
      deletes,
      ['processing forever', 'foreign usage'].includes(mode) ? 0 : mode === 'ready' ? 1 : 2,
    );
    assert.equal(trashCalls, ['processing forever', 'foreign usage'].includes(mode) ? 0 : 1);
    assert.ok(elapsed > 0);
  }
});
