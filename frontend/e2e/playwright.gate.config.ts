/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { defineConfig } from '@playwright/test';
export const GATE_TIMEOUT_MS = 30_000;
export const GATE_EXPECT_TIMEOUT_MS = 5_000;
export const GATE_WALL_CLOCK_MS = 300_000;
// Startup remains an estimate until the live run of slice 9, issue #1659, supplies the measurement.
export const gateStartup = { estimateMs: 140_000, startupMeasured: false };
export const GATE_STARTUP_ESTIMATE_MS = gateStartup.estimateMs;

export interface GateEntry {
  ids: string[];
  status: 'planned' | 'implemented';
  contract: string;
  budgetMs: number;
  measured: boolean;
  file?: string;
  title?: string;
  module?: 'contact' | 'newsletter';
}

export interface GateCase {
  file: string;
  title: string;
  expectedStatus: string;
  annotations: { type: string }[];
  timeout: number;
}

interface GateSelector extends GateEntry {
  file: string;
  title: string;
}

// Estimates reserve SMTP/token time for contact, editor round trips for Pages, and 30 s conversion
// plus upload/publication for the tiny 320×180 media fixture (the area's larger inputs allow 90 s).
// Include all nine journeys in the serial sum; slice 9 must replace estimates with loaded-run measurements.
export const totalBudgetMs = (entries: GateEntry[]): number =>
  entries.reduce((sum, entry) => sum + entry.budgetMs, 0);

// Keep this independent of the normal config and its account/mail/build dependency chain.
export function validateManifest(entries: GateEntry[]): GateSelector[] {
  if (
    entries.some(
      entry =>
        !Number.isSafeInteger(entry.budgetMs) ||
        entry.budgetMs <= 0 ||
        typeof entry.measured !== 'boolean',
    )
  )
    throw new Error('Gate needs explicit budgets and measurement state');
  const ids = new Set<string>();
  const selectors = new Set<string>();
  const implemented: GateSelector[] = [];
  for (const entry of entries) {
    if (entry.module !== undefined && !['contact', 'newsletter'].includes(entry.module)) {
      throw new Error('Invalid Gate module requirement');
    }
    if (
      !entry.ids.length ||
      (entry.ids.length > 1 && entry.ids.join(',') !== 'G7,G8') ||
      !entry.contract?.trim()
    ) {
      throw new Error('Gate entries need a contract and one ID (only G7/G8 may share a case)');
    }
    for (const id of entry.ids) {
      if (!/^G(?:[1-9]|10)$/.test(id) || ids.has(id)) {
        throw new Error(`Invalid or duplicate Gate ID: ${id}`);
      }
      ids.add(id);
    }
    if (entry.status === 'implemented') {
      if (!entry.file || !/^[a-z][a-z0-9-]*\.spec\.ts$/.test(entry.file) || !entry.title?.trim()) {
        throw new Error('Implemented Gate entry needs a file/title selector');
      }
      const selector = `${entry.file}:${entry.title}`;
      if (selectors.has(selector)) throw new Error('Gate selector is owned more than once');
      selectors.add(selector);
      implemented.push({ ...entry, file: entry.file, title: entry.title });
    } else if (
      entry.status !== 'planned' ||
      entry.file !== undefined ||
      entry.title !== undefined
    ) {
      throw new Error('Planned Gate entries must have no selectors');
    }
  }
  if (ids.size !== 10) throw new Error('Gate manifest must record G1 through G10');
  if (entries.some(entry => entry.status !== 'implemented')) {
    throw new Error('Cannot activate incomplete Gate manifest');
  }
  if (implemented.length !== 9) throw new Error('Complete Gate requires nine physical tests');
  if (totalBudgetMs(entries) > GATE_WALL_CLOCK_MS - GATE_STARTUP_ESTIMATE_MS)
    throw new Error('Gate budgets exceed wall-clock remainder');
  return implemented;
}

// Compare an unfiltered --list against the manifest, including unexpected cases in selected files.
export function validateGateCases(entries: GateEntry[], cases: GateCase[]): void {
  const expected = validateManifest(entries)
    .map(entry => `${entry.file}:${entry.title}`)
    .sort();
  const actual = cases.map(testCase => `${testCase.file}:${testCase.title}`).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error('Gate cases differ from implemented manifest selectors');
  }
  for (const testCase of cases) {
    const entry = entries.find(
      entry => entry.file === testCase.file && entry.title === testCase.title,
    );
    if (
      testCase.expectedStatus !== 'passed' ||
      testCase.annotations.some(annotation =>
        ['skip', 'fixme', 'fail', 'slow'].includes(annotation.type),
      )
    )
      throw new Error('Gate case must pass without weakening annotations');
    if (testCase.timeout !== entry?.budgetMs)
      throw new Error('Gate case timeout differs from manifest budget');
  }
}

if (
  // Playwright applies CLI overrides after project settings, so reject them before loading tests.
  process.argv.some(
    (argument, index) =>
      (argument.startsWith('--trace=') && argument !== '--trace=off') ||
      (argument === '--trace' && process.argv[index + 1] !== 'off'),
  ) ||
  Object.entries(process.env).some(
    ([key, value]) =>
      Boolean(value) && (key.includes('EVIDENCE') || key === 'PWDEBUG' || key === 'PW_TEST_TRACE'),
  )
) {
  throw new Error('Gate refuses evidence/debug overrides to protect credentials and tokens');
}
// Playwright otherwise writes account-bearing ARIA snapshots to error-context.md on failure.
process.env['PLAYWRIGHT_NO_COPY_PROMPT'] = '1';

export const manifest = JSON.parse(
  readFileSync(join(__dirname, 'gate/manifest.json'), 'utf8'),
) as GateEntry[];
const implemented = validateManifest(manifest);
const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default defineConfig({
  testDir: './gate',
  metadata: { buildOut: existsSync(join(__dirname, '../../.starter.lock')) },
  // Our reports do not use it, and in CI Playwright asks Git, fetches from origin and prints when Git is slow.
  captureGitInfo: { commit: false, diff: false },
  timeout: GATE_TIMEOUT_MS,
  expect: { timeout: GATE_EXPECT_TIMEOUT_MS },
  outputDir: '../tmp/e2e-gate/test-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: 'list',
  updateSnapshots: 'none',
  projects: [
    {
      name: 'gate',
      dependencies: [],
      testMatch: [...new Set(implemented.map(entry => entry.file))],
      // Playwright prepends project and file to the full title used by grep.
      grep: new RegExp(`(?:^| )(?:${implemented.map(entry => escape(entry.title)).join('|')})$`),
      use: {
        browserName: 'chromium',
        baseURL: process.env['E2E_BASE_URL'],
        locale: 'en',
        colorScheme: 'light',
        viewport: { width: 1440, height: 900 },
        trace: 'off',
        video: 'off',
        screenshot: 'off',
      },
    },
  ],
});
