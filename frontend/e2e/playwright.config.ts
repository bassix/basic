/// <reference types="node" />
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { defineConfig, devices } from '@playwright/test';

import { cpuWorkers } from '../tools/cpu-count.mjs';
import { blobFileName, E2E_GROUPS } from '../tools/e2e-groups.mjs';
import { enabledLocales } from '../tools/e2e-locales.mjs';
import { buildThenServe } from '../tools/e2e-web-server.mjs';

// Public Chromium only, against an already running frontend AND backend.
// WebKit and the viewport matrix follow later. Reports stay under ignored frontend/tmp/e2e.
const baseURL = process.env['E2E_BASE_URL'] ?? 'http://localhost:10252';
const CUSTOMER_AREA = process.env['E2E_CUSTOMER_AREA'] === '1';
const VISUAL = process.env['E2E_VISUAL'] === '1';
const NATIVE_MAIL = process.env['E2E_NATIVE_MAIL'] === '1';
const EVIDENCE = Boolean(process.env['UX_EVIDENCE_DIR']);
// Playwright captures error-context.md's account-bearing ARIA snapshot even with tracing off.
if (EVIDENCE) process.env['PLAYWRIGHT_NO_COPY_PROMPT'] = '1';
const SMOKE = process.env['E2E_SMOKE'] === '1';
const BUILD_OUT = existsSync(join(__dirname, '../../.starter.lock'));
const STARTER_DEMO_TAG = '@starter-demo';
// Only the notice's browser-free inventory may include the excluded journeys again.
const DEMO_INVENTORY =
  process.env['E2E_LIST_STARTER_DEMO'] === '1' && process.argv.includes('--list');
// CI_E2E_SMOKE_SCOPE=project (issue 1171): a build-out runs only its own project specs, so neither the admin production
// build nor the layout servers are started (the starter journeys that need them are not selected).
const PROJECT_ONLY = SMOKE && process.env['E2E_SMOKE_SCOPE'] === 'project';
const ADMIN_E2E_PORT = process.env['ADMIN_E2E_PORT'] ?? '10244';
// The layout measurement (#400) runs against public and admin production builds. The public SSR server uses
// LAYOUT_PORT and requests the native backend. Always in the native e2e job; locally with E2E_LAYOUT=1.
const LAYOUT = !PROJECT_ONLY && (NATIVE_MAIL || process.env['E2E_LAYOUT'] === '1');
const LAYOUT_PORT = process.env['E2E_LAYOUT_PORT'] ?? '10245';
const LAYOUT_URL = `http://localhost:${LAYOUT_PORT}`;
// The first enabled language (issue 2156): `/en` is a 404 where English is not enabled.
const FIRST_LOCALE = enabledLocales(join(__dirname, '..')).first;
const LAYOUT_PROBE = `${LAYOUT_URL}/${FIRST_LOCALE}`;
// One job of the full run (tools/e2e-groups.mjs): only the projects of that group, with the dependencies inside it.
const GROUP = process.env['E2E_GROUP'] === '' ? undefined : process.env['E2E_GROUP'];
if (GROUP !== undefined && !(GROUP in E2E_GROUPS)) {
  throw new Error(
    `E2E_GROUP=${GROUP} is not a group of tools/e2e-groups.mjs (${Object.keys(E2E_GROUPS).join(', ')})`,
  );
}
const GROUP_PROJECTS = GROUP === undefined ? undefined : E2E_GROUPS[GROUP];
const inGroup = (name: string): boolean =>
  GROUP_PROJECTS === undefined || GROUP_PROJECTS.includes(name);
// The projects of the group; a dependency on a project of another group is dropped, that project runs in its own job.
function inGroupOnly<T extends { name: string; dependencies?: string[] }>(list: T[]): T[] {
  return list
    .filter(project => inGroup(project.name))
    .map(project =>
      project.dependencies
        ? { ...project, dependencies: project.dependencies.filter(inGroup) }
        : project,
    );
}
// The PR smoke run (issue 1057, docs/ci.md): `E2E_SMOKE=1` with `--grep @smoke`. The projects `contact` and `admin`
// drop their dependency chain (Playwright runs dependencies in full, 85 website tests first), and the public SSR build
// of the layout projects is not started. The tagged journeys do not rely on the other projects;
// the job runs with one worker so that they do not overlap.

export default defineConfig({
  testDir: '.',
  metadata: { buildOut: BUILD_OUT },
  // Our reports do not use it, and in CI Playwright asks Git, fetches from origin and prints when Git is slow.
  captureGitInfo: { commit: false, diff: false },
  ...(BUILD_OUT && !DEMO_INVENTORY ? { grepInvert: new RegExp(STARTER_DEMO_TAG) } : {}),
  outputDir: '../tmp/e2e/test-results',
  fullyParallel: true,
  // Preserve the CI cap and native default; a container quota is the upper bound.
  workers: cpuWorkers(join(__dirname, '..'), process.env['CI'] ? 2 : undefined),
  retries: process.env['CI'] ? 1 : 0,
  // References of the `visual` project (#391): one file per component section and theme, taken only in the container
  // of bin/e2e-visual.sh, so the path has no platform or project suffix.
  // A build-out keeps its own references (issue 1311): bin/e2e-visual.sh sets the folder, relative to this directory.
  snapshotPathTemplate: `{testDir}/${process.env['E2E_VISUAL_SNAPSHOT_DIR'] ?? 'visual/__screenshots__'}/{arg}{ext}`,
  // CI never writes a missing reference (a retry would pass without a comparison): only --update-snapshots may.
  updateSnapshots: process.env['CI'] ? 'none' : 'missing',
  expect: { toHaveScreenshot: { animations: 'disabled', caret: 'hide' } },
  reporter: [
    ...(CUSTOMER_AREA ? [['../tools/e2e-customer-reporter.mjs'] as const] : []),
    ...(BUILD_OUT
      ? [['../tools/e2e-build-out-reporter.mjs', { tag: STARTER_DEMO_TAG }] as const]
      : []),
    ...(process.env['CI']
      ? ([
          ['list'],
          [
            'blob',
            { outputDir: join(__dirname, '../tmp/e2e/blob-report'), fileName: blobFileName(GROUP) },
          ],
        ] as const)
      : [['list'] as const]),
  ],
  use: {
    baseURL,
    // The admin follows the browser until a language is chosen, and the journeys expect the first one of the site
    // (issue 3051). It holds for browser.newContext() too; a journey about another language sets its own locale.
    locale: FIRST_LOCALE,
    // Local loopback stacks only: curl still verifies the exported Caddy CA.
    ignoreHTTPSErrors: process.env['E2E_IGNORE_HTTPS_ERRORS'] === '1',
    trace: EVIDENCE ? 'off' : 'retain-on-failure',
    video: EVIDENCE ? 'off' : 'retain-on-failure',
    screenshot: 'off', // Evidence stills are explicitly masked in media.spec.ts.
  },
  // The native e2e job serves the admin production build through server/admin-static.ts on port 10244.
  // A build that fails prints its last lines to the job log (tools/e2e-web-server.mjs).
  // The project `admin` meets the real backend.
  ...(LAYOUT
    ? {
        webServer: [
          {
            command: buildThenServe(
              'admin',
              'corepack yarn build:admin',
              'node e2e/server/admin-static.ts',
            ),
            cwd: join(__dirname, '..'),
            url: `http://127.0.0.1:${ADMIN_E2E_PORT}/admin/`,
            reuseExistingServer: !process.env['CI'],
            timeout: 600_000,
          },
          ...(SMOKE || !inGroup('layout')
            ? []
            : [
                {
                  command: buildThenServe(
                    'public',
                    'corepack yarn build:public',
                    'corepack yarn serve:ssr:public',
                  ),
                  cwd: join(__dirname, '..'),
                  url: LAYOUT_PROBE,
                  env: {
                    SSR_PORT: LAYOUT_PORT,
                    SSR_API_BASE_URL: process.env['E2E_API_URL'] ?? 'http://127.0.0.1:10201',
                    NG_ALLOWED_HOSTS: 'localhost,127.0.0.1',
                  },
                  reuseExistingServer: !process.env['CI'],
                  timeout: 600_000,
                },
              ]),
        ],
      }
    : {}),
  // The user journeys of issues #390 and #409: W1 to W4, W8 to W10 (website), W5 to W7 (contact), A1 to A12
  // (admin). `website` needs no mail; `contact` and `admin` need the native SQLite stack with a
  // reachable smtp4dev and reset shared limits and budgets, so they exist only with E2E_NATIVE_MAIL=1
  // (the CI e2e job), after the others and one test after the other (docs/ci.md#mail-in-the-e2e-job).
  // --shard filters primary tests; Playwright runs their dependency projects in full on the same shard.
  // Keep this chain and the admin serial suite intact: no journey relies on the other shard's database or mail sink.
  projects: inGroupOnly([
    ...(process.env['E2E_CONTENT_MODEL'] === 'v4'
      ? [
          {
            name: 'content-v4',
            testMatch: [
              'native/content-v4*.spec.ts',
              // The unavailable-by-default module needs the isolated demo's explicit activation.
              ...(process.env['E2E_COMMENTS'] === '1' ? ['native/comments.spec.ts'] : []),
            ],
            // These journeys share module switches and reset publication budgets on the same stack.
            fullyParallel: false,
            workers: 1,
            use: { ...devices['Desktop Chrome'] },
          },
        ]
      : []),
    {
      name: 'website',
      testMatch: [
        'public/website.spec.ts',
        'public/locale-controls.spec.ts',
        'public/newsletter-unsubscribe.spec.ts',
        'public/header-menu.spec.ts',
        'public/footer-options.spec.ts',
        'public/contact-layout.spec.ts',
        'public/contact-presentation.spec.ts',
        'public/styleguide.spec.ts',
        'public/styleguide-build-outs.spec.ts',
        'public/styleguide-interaction.spec.ts',
        'public/deferred-click.spec.ts',
        'public/styleguide-motion.spec.ts',
        'public/styleguide-email.spec.ts',
        'public/styleguide-toc.spec.ts',
        'public/styleguide-access.spec.ts',
      ],
      use: { ...devices['Desktop Chrome'] },
    },
    // Build-out specs (#1023): every *.spec.ts under frontend/libs/project/e2e/ (a build-out path, R-41-01) runs
    // here, so a build-out adds journeys without editing this file or the CI workflow. The starter projects stay
    // untouched. See docs/extension-points.md "Adding build-out E2E specs".
    {
      name: 'project',
      testDir: '../libs/project/e2e',
      testMatch: '**/*.spec.ts',
      use: { ...devices['Desktop Chrome'] },
    },
    // Component screenshots of the style guide in light and dark (#391): only with E2E_VISUAL=1, which
    // bin/e2e-visual.sh sets in the pinned Playwright image. `yarn e2e` never takes them with a local browser.
    ...(VISUAL
      ? [
          {
            name: 'visual',
            testMatch: 'visual/**/*.spec.ts',
            use: {
              ...devices['Desktop Chrome'],
              viewport: { width: 1024, height: 800 },
              // The capture helpers inject styles (addStyleTag) that un-stick the header and index. The content
              // security policy (R-95-33) is asserted by ssr:smoke and the website journey W12, which do not bypass it.
              bypassCSP: true,
            },
          },
        ]
      : []),
    // Layout of every public page over the viewport matrix (#400), against the production build.
    ...(LAYOUT
      ? [
          // Switch terms on once for the whole measurement and restore them afterwards (#510).
          // In the native job this follows `admin`, whose A11 journey switches them itself.
          {
            name: 'layout-terms',
            testMatch: 'public/layout-terms.setup.ts',
            teardown: 'layout-terms-off',
            // In a group job `admin` runs in another job on another database (tools/e2e-groups.mjs).
            ...(NATIVE_MAIL && !GROUP ? { dependencies: ['admin'] } : {}),
          },
          { name: 'layout-terms-off', testMatch: 'public/layout-terms.teardown.ts' },
          {
            name: 'layout',
            testMatch: 'public/layout.spec.ts',
            dependencies: ['layout-terms'],
            use: {
              ...devices['Desktop Chrome'],
              baseURL: LAYOUT_URL,
              // DOM snapshots inject a script into every frame. The real mail preview deliberately blocks it.
              // Retain diagnostic actions/screenshots/sources without changing the sandbox or console assertions.
              trace: EVIDENCE
                ? ('off' as const)
                : ({
                    mode: 'retain-on-failure',
                    snapshots: false,
                    screenshots: true,
                    sources: true,
                  } as const),
            },
          },
          // The published fixture and long operator values must not overlap the public layout crawl.
          {
            name: 'layout-shift',
            testMatch: 'public/layout-shift.spec.ts',
            fullyParallel: false,
            workers: 1,
            // Both projects depend on layout-terms, so its teardown waits for layout-shift too.
            dependencies: ['layout', 'layout-terms'],
            use: {
              ...devices['Desktop Chrome'],
              baseURL: LAYOUT_URL,
              trace: EVIDENCE
                ? ('off' as const)
                : ({
                    mode: 'retain-on-failure',
                    snapshots: false,
                    screenshots: true,
                    sources: true,
                  } as const),
            },
          },
          // Playwright runs a teardown after all dependents finish, even on failure. In the site
          // job this keeps both layout workers out of contact's shared mailbox and limit windows.
          ...(NATIVE_MAIL && !SMOKE
            ? [
                {
                  name: 'layout-admin-setup',
                  testMatch: 'native/layout-admin.setup.ts',
                  ...(GROUP === 'site'
                    ? { dependencies: ['website'], teardown: 'layout-admin' }
                    : { dependencies: ['admin'] }),
                },
              ]
            : []),
          {
            name: 'layout-admin',
            testMatch: 'native/layout-admin.spec.ts',
            ...(NATIVE_MAIL && !GROUP
              ? { dependencies: [SMOKE ? 'admin' : 'layout-admin-setup'] }
              : {}),
            use: { ...devices['Desktop Chrome'] },
          },
        ]
      : []),
    // The web-agency demo set journeys (#985): only against a stack that holds the set (E2E_DEMO_SET=1).
    ...(process.env['E2E_DEMO_SET'] === '1'
      ? [
          {
            name: 'demo',
            testMatch: 'native/demo-web-agency.spec.ts',
            fullyParallel: false,
            workers: 1,
            use: { ...devices['Desktop Chrome'] },
          },
        ]
      : []),
    ...(!NATIVE_MAIL && process.env['UX_EVIDENCE_DIR']
      ? [
          {
            name: 'admin',
            testMatch: [
              'native/media.spec.ts',
              'native/media-release.spec.ts',
              'native/media-coherence.spec.ts',
              'native/publish-with-references.spec.ts',
            ],
            fullyParallel: false,
            workers: 1,
            use: { ...devices['Desktop Chrome'], trace: 'off' as const, video: 'off' as const },
          },
        ]
      : []),
    ...(NATIVE_MAIL
      ? [
          {
            name: 'contact',
            testMatch: 'public/contact.spec.ts',
            ...(SMOKE
              ? {}
              : { dependencies: [GROUP === 'site' ? 'layout-admin-setup' : 'website'] }),
            use: { ...devices['Desktop Chrome'] },
          },
          // Changes the stored operator and settings through the real admin API and restores them: last
          // (in the smoke run the single worker keeps it apart from `contact`).
          {
            name: 'admin',
            testMatch: [
              'native/admin.spec.ts',
              'native/palette.spec.ts',
              'native/help.spec.ts',
              'native/newsletter.spec.ts',
              'native/site-timezone.spec.ts',
              'native/cookie-consent.spec.ts',
              'native/blog.spec.ts',
              'native/media.spec.ts',
              'native/navigation.spec.ts',
              'native/pages.spec.ts',
              'native/pages-structure.spec.ts',
              'native/header-listing.spec.ts',
              'native/header-overflow.spec.ts',
              'native/media-release.spec.ts',
              'native/media-quality.spec.ts',
              'native/media-viewer.spec.ts',
              'native/media-bulk.spec.ts',
              'native/media-coherence.spec.ts',
              'native/publish-with-references.spec.ts',
              'native/dashboard-kpis.spec.ts',
              'native/usage-statistics.spec.ts',
              'native/module-gating.spec.ts',
              'native/customer-*.spec.ts',
            ],
            // For issue 2899, keep the legacy account journey on the ordinary stack.
            ...(CUSTOMER_AREA
              ? {
                  testMatch: ['native/customer-*.spec.ts'],
                  testIgnore: 'native/customer-account.spec.ts',
                }
              : {}),
            fullyParallel: false,
            workers: 1,
            ...(SMOKE ? {} : { dependencies: ['contact'] }),
            use: { ...devices['Desktop Chrome'] },
          },
        ]
      : []),
  ]),
});
