import assert from 'node:assert/strict';
import { it } from 'node:test';
import { URL, fileURLToPath } from 'node:url';

it('layout isolates shared-state checks and evidence disables identity-bearing artifacts', async () => {
  const names = [
    'UX_EVIDENCE_DIR',
    'PLAYWRIGHT_NO_COPY_PROMPT',
    'E2E_NATIVE_MAIL',
    'E2E_LAYOUT',
    'CI',
  ];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  const directory = Object.getOwnPropertyDescriptor(globalThis, '__dirname');
  // Playwright loads this config as CommonJS; the direct Node ESM import supplies that loader's directory.
  Object.defineProperty(globalThis, '__dirname', {
    configurable: true,
    value: fileURLToPath(new URL('../e2e/', import.meta.url)),
  });
  try {
    delete process.env['CI'];
    delete process.env['E2E_NATIVE_MAIL'];
    delete process.env['E2E_LAYOUT'];
    delete process.env['UX_EVIDENCE_DIR'];
    delete process.env['PLAYWRIGHT_NO_COPY_PROMPT'];
    // Import configuration only; never start Playwright, a browser or a web server.
    const { default: normal } = await import('../e2e/playwright.config.ts?normal');
    assert.equal(normal.use.trace, 'retain-on-failure');
    assert.equal(normal.use.video, 'retain-on-failure');
    assert.equal(process.env['PLAYWRIGHT_NO_COPY_PROMPT'], undefined);

    process.env['E2E_LAYOUT'] = '1';
    const { default: layout } = await import('../e2e/playwright.config.ts?layout');
    const publicLayout = layout.projects.find(project => project.name === 'layout');
    const layoutShift = layout.projects.find(project => project.name === 'layout-shift');
    assert.equal(publicLayout.testMatch, 'public/layout.spec.ts');
    assert.equal(layoutShift.testMatch, 'public/layout-shift.spec.ts');
    assert.equal(layoutShift.fullyParallel, false);
    assert.equal(layoutShift.workers, 1);
    assert.deepEqual(layoutShift.dependencies, ['layout', 'layout-terms']);
    assert.deepEqual(publicLayout.dependencies, ['layout-terms']);
    // Playwright runs teardown after every dependent project: terms stay enabled for both measurements.
    assert.equal(
      layout.projects.find(project => project.name === 'layout-terms').teardown,
      'layout-terms-off',
    );
    assert.deepEqual(layoutShift.use, publicLayout.use);
    assert.equal(publicLayout.use.trace.mode, 'retain-on-failure');
    assert.equal(publicLayout.use.trace.snapshots, false);
    assert.equal(publicLayout.use.trace.screenshots, true);
    assert.equal(publicLayout.use.trace.sources, true);
    assert.equal(layout.use.trace, 'retain-on-failure');

    process.env['E2E_NATIVE_MAIL'] = '1';
    const { default: native } = await import('../e2e/playwright.config.ts?native-layout');
    assert.deepEqual(
      native.projects.find(project => project.name === 'layout-terms').dependencies,
      ['admin'],
    );
    assert.deepEqual(
      native.projects.find(project => project.name === 'layout-shift').dependencies,
      ['layout', 'layout-terms'],
    );
    assert.deepEqual(native.projects.find(project => project.name === 'admin').dependencies, [
      'contact',
    ]);
    assert.deepEqual(native.projects.find(project => project.name === 'contact').dependencies, [
      'website',
    ]);
    delete process.env['E2E_NATIVE_MAIL'];

    process.env['UX_EVIDENCE_DIR'] = 'tmp/e2e/fixture';
    const { default: evidence } = await import('../e2e/playwright.config.ts?evidence');
    assert.equal(process.env['PLAYWRIGHT_NO_COPY_PROMPT'], '1');
    assert.equal(evidence.use.trace, 'off');
    assert.equal(evidence.use.video, 'off');
    assert.equal(evidence.use.screenshot, 'off');
    assert.equal(evidence.projects.find(project => project.name === 'layout').use.trace, 'off');
    assert.deepEqual(
      evidence.projects.find(project => project.name === 'layout-shift').use,
      evidence.projects.find(project => project.name === 'layout').use,
    );
    assert.ok(evidence.webServer);
    // Evidence alone still starts no servers; explicit layout mode above is the only reason they are configured.
    delete process.env['E2E_LAYOUT'];
    const { default: evidenceOnly } = await import('../e2e/playwright.config.ts?evidence-only');
    assert.equal(evidenceOnly.webServer, undefined);
  } finally {
    if (directory) Object.defineProperty(globalThis, '__dirname', directory);
    else delete globalThis.__dirname;
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});
